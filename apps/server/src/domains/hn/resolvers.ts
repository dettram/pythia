import { type AppContext } from '../../context.js'
import { getDb } from '../../db.js'
import {
  buildPage,
  clampPage,
  dateFromBound,
  dateToBound,
  escapeLike,
  type Page,
} from '../../query-utils.js'
import { computeHnInsights } from './insights.js'

const DAY_MS = 86_400_000

/** Глубина дневного ряда: не меньше дня и не больше месяца. */
export function clampTrendDays(days?: number | null, maxDays = 30): number {
  if (days == null || !Number.isFinite(days)) {
    return maxDays
  }
  return Math.min(Math.max(Math.trunc(days), 1), maxDays)
}

export interface HnDayCountRow {
  day: string
  stories: number
}

/** Граница окна по календарному дню UTC: '2026-12-08T00:00:00Z'. */
export function dayWindowStart(nowMs: number, days: number): string {
  return `${new Date(nowMs - (days - 1) * DAY_MS).toISOString().slice(0, 10)}T00:00:00Z`
}

/** Верхняя граница окна — конец сегодняшнего дня UTC: '2026-12-16~'. */
export function dayWindowEnd(nowMs: number): string {
  return `${new Date(nowMs).toISOString().slice(0, 10)}~`
}

/**
 * Новые истории по дням UTC: диапазон по idx_hn_created_at, группировка за
 * один проход. Верхняя граница — сегодняшний день UTC, как у движка
 * (`lastDays`): будущая метка (битые часы источника, сид) в тренд не идёт,
 * и сумма по дням совпадает со счётом окна oracle (гонка смоука, 16.12).
 */
export function hnStoriesByDay(nowMs: number, days?: number | null): HnDayCountRow[] {
  const depth = clampTrendDays(days)
  return getDb()
    .prepare(
      `SELECT substr(created_at, 1, 10) AS day, count(*) AS stories
       FROM hn_stories
       WHERE created_at >= ? AND created_at <= ?
       GROUP BY day
       ORDER BY day ASC`,
    )
    .all(dayWindowStart(nowMs, depth), dayWindowEnd(nowMs)) as HnDayCountRow[]
}

export interface HnStoryFilter {
  search?: string | null
  author?: string | null
  pointsGte?: number | null
  pointsLte?: number | null
  commentsGte?: number | null
  createdFrom?: string | null
  createdTo?: string | null
}

export interface HnStoryArgs {
  filter?: HnStoryFilter | null
  order?: string | null
  limit?: number | null
  offset?: number | null
}

export interface StoryRow {
  id: number
  title: string
  author: string | null
  url: string | null
  points: number | null
  comments: number | null
  createdAt: string | null
}

export interface AuthorRow {
  name: string
  totalStories: number
  avgPoints: number | null
}

const ORDER_SQL: Record<string, string> = {
  POINTS_DESC: 'points DESC, id DESC',
  POINTS_ASC: 'points ASC, id DESC',
  COMMENTS_DESC: 'comments DESC, id DESC',
  CREATED_AT_DESC: 'created_at DESC, id DESC',
  CREATED_AT_ASC: 'created_at ASC, id DESC',
}

const SELECT_SQL = `
  SELECT id, title, author, url, points, comments, created_at AS createdAt
  FROM hn_stories
`

/** Сентинелл-имя для историй без автора; в БД у них author IS NULL. */
export const UNKNOWN_AUTHOR = '(неизвестный автор)'

/** Строит безопасный FTS5-запрос: каждое слово — префиксный терм в кавычках. */
function ftsTerm(raw: string): string {
  return raw
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => `"${word.replaceAll('"', '')}"*`)
    .join(' ')
}

function storyFilterSql(
  filter?: HnStoryFilter | null,
  fixedAuthor?: string | null,
): { sql: string; params: Array<string | number> } {
  const conditions: string[] = []
  const params: Array<string | number> = []
  if (fixedAuthor !== undefined) {
    if (fixedAuthor === null) {
      // Неизвестный автор: только истории без автора, а не все истории.
      conditions.push('author IS NULL')
    } else {
      conditions.push('author = ?')
      params.push(fixedAuthor)
    }
  }
  if (filter?.search != null) {
    const term = ftsTerm(filter.search)
    if (term.length > 0) {
      conditions.push('id IN (SELECT rowid FROM hn_stories_fts WHERE hn_stories_fts MATCH ?)')
      params.push(term)
    }
  }
  if (filter?.author != null) {
    conditions.push('author = ?')
    params.push(filter.author)
  }
  if (filter?.pointsGte != null) {
    conditions.push('points >= ?')
    params.push(filter.pointsGte)
  }
  if (filter?.pointsLte != null) {
    conditions.push('points <= ?')
    params.push(filter.pointsLte)
  }
  if (filter?.commentsGte != null) {
    conditions.push('comments >= ?')
    params.push(filter.commentsGte)
  }
  if (filter?.createdFrom != null) {
    conditions.push('created_at >= ?')
    params.push(dateFromBound(filter.createdFrom))
  }
  if (filter?.createdTo != null) {
    conditions.push('created_at <= ?')
    params.push(dateToBound(filter.createdTo))
  }
  return { sql: conditions.length > 0 ? conditions.join(' AND ') : '1=1', params }
}

function queryStories(args: HnStoryArgs, fixedAuthor?: string | null): Page<StoryRow> {
  const db = getDb()
  const { limit, offset } = clampPage(args.limit, args.offset)
  const { sql, params } = storyFilterSql(args.filter, fixedAuthor)
  const order = ORDER_SQL[args.order ?? ''] ?? ORDER_SQL.POINTS_DESC
  const items = db
    .prepare(`${SELECT_SQL} WHERE ${sql} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as StoryRow[]
  const total = (
    db.prepare(`SELECT count(*) AS c FROM hn_stories WHERE ${sql}`).get(...params) as {
      c: number
    }
  ).c
  return buildPage(items, total, offset)
}

function storyById(id: string): StoryRow | null {
  const row = getDb().prepare(`${SELECT_SQL} WHERE id = ?`).get(Number(id)) as StoryRow | undefined
  return row ?? null
}

function queryAuthors(
  search?: string | null,
  limit?: number | null,
  offset?: number | null,
): Page<AuthorRow> {
  const db = getDb()
  const { limit: safeLimit, offset: safeOffset } = clampPage(limit, offset)
  const conditions = ['author IS NOT NULL']
  const params: Array<string | number> = []
  if (search != null && search.length > 0) {
    conditions.push(`author LIKE ? ESCAPE '\\'`)
    params.push(`%${escapeLike(search)}%`)
  }
  const where = conditions.join(' AND ')
  const items = db
    .prepare(
      `SELECT author AS name, count(*) AS totalStories, avg(points) AS avgPoints
       FROM hn_stories
       WHERE ${where}
       GROUP BY author
       ORDER BY totalStories DESC, name ASC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, safeLimit, safeOffset) as AuthorRow[]
  const total = (
    db
      .prepare(`SELECT count(DISTINCT author) AS c FROM hn_stories WHERE ${where}`)
      .get(...params) as { c: number }
  ).c
  return buildPage(items, total, safeOffset)
}

export const hnResolvers = {
  Query: {
    hnStories: (_parent: unknown, args: HnStoryArgs) => queryStories(args),
    hnStory: (_parent: unknown, args: { id: string }) => storyById(args.id),
    hnAuthors: (
      _parent: unknown,
      args: { search?: string | null; limit?: number | null; offset?: number | null },
    ) => queryAuthors(args.search, args.limit, args.offset),
    hnInsights: () => computeHnInsights(),
    hnStoriesByDay: (_parent: unknown, args: { days?: number | null }) =>
      hnStoriesByDay(Date.now(), args.days),
  },
  HnStory: {
    author: (parent: StoryRow) => ({ name: parent.author ?? UNKNOWN_AUTHOR }),
    __resolveReference: (reference: { id: string }) => storyById(reference.id),
  },
  HnAuthor: {
    stories: (parent: { name: string }, args: HnStoryArgs) =>
      queryStories(args, parent.name === UNKNOWN_AUTHOR ? null : parent.name),
    totalStories: (parent: { name: string }, _args: unknown, context: AppContext) =>
      context.loaders.authorTotals.load(parent.name).then((row) => row.totalStories),
    avgPoints: (parent: { name: string }, _args: unknown, context: AppContext) =>
      context.loaders.authorTotals.load(parent.name).then((row) => row.avgPoints),
    __resolveReference: (reference: { name: string }) => ({ name: reference.name }),
  },
}
