import { type AppContext } from '../../context.js'
import { getDb } from '../../db.js'
import { buildPage, clampPage, escapeLike, type Page } from '../../query-utils.js'
import { computeWikiInsights } from './insights.js'

const DAY_MS = 86_400_000

export interface WikiDayViewsRow {
  day: string
  views: number
}

/** Просмотры по дням: диапазон по idx_wiki_date, сумма по проекту или по всем. */
export function wikiViewsByDay(
  nowMs: number,
  project?: string | null,
  days?: number | null,
): WikiDayViewsRow[] {
  const depth = Math.min(
    Math.max(Number.isFinite(days ?? NaN) ? Math.trunc(days ?? 30) : 30, 1),
    30,
  )
  const start = new Date(nowMs - (depth - 1) * DAY_MS).toISOString().slice(0, 10)
  const conditions = ['date >= ?']
  const params: Array<string | number> = [start]
  if (project != null) {
    conditions.push('project = ?')
    params.push(project)
  }
  return getDb()
    .prepare(
      `SELECT date AS day, sum(views) AS views
       FROM wiki_pageviews
       WHERE ${conditions.join(' AND ')}
       GROUP BY day
       ORDER BY day ASC`,
    )
    .all(...params) as WikiDayViewsRow[]
}

export interface WikiArticleFilter {
  project?: string | null
  search?: string | null
  viewsTotalGte?: number | null
}

export interface WikiArticleArgs {
  filter?: WikiArticleFilter | null
  order?: string | null
  limit?: number | null
  offset?: number | null
}

export interface ArticleBase {
  id: string
  project: string
  title: string
}

export interface ArticleRow extends ArticleBase {
  viewsTotal: number
  daysTracked: number
}

export interface ProjectRow {
  name: string
  totalPageviews: number
  daysTracked: number
}

export interface PageviewRow {
  article: ArticleBase
  date: string
  views: number
}

const ARTICLE_ORDER_SQL: Record<string, string> = {
  VIEWS_TOTAL_DESC: 'viewsTotal DESC, article ASC',
  VIEWS_TOTAL_ASC: 'viewsTotal ASC, article ASC',
  TITLE_ASC: 'article ASC',
}

function articleId(project: string, title: string): string {
  return `${project}::${title}`
}

function articleFilterSql(
  filter?: WikiArticleFilter | null,
  fixedProject?: string,
): {
  where: string
  whereParams: Array<string | number>
  having: string
  havingParams: Array<string | number>
} {
  const conditions: string[] = []
  const whereParams: Array<string | number> = []
  if (fixedProject !== undefined) {
    conditions.push('project = ?')
    whereParams.push(fixedProject)
  }
  if (filter?.project != null) {
    conditions.push('project = ?')
    whereParams.push(filter.project)
  }
  if (filter?.search != null && filter.search.length > 0) {
    conditions.push(`article LIKE ? ESCAPE '\\'`)
    whereParams.push(`%${escapeLike(filter.search)}%`)
  }
  const having = filter?.viewsTotalGte != null ? 'HAVING sum(views) >= ?' : ''
  const havingParams = filter?.viewsTotalGte != null ? [filter.viewsTotalGte] : []
  return {
    where: conditions.length > 0 ? conditions.join(' AND ') : '1=1',
    whereParams,
    having,
    havingParams,
  }
}

function queryArticles(args: WikiArticleArgs, fixedProject?: string): Page<ArticleRow> {
  const db = getDb()
  const { limit, offset } = clampPage(args.limit, args.offset)
  const { where, whereParams, having, havingParams } = articleFilterSql(args.filter, fixedProject)
  const order = ARTICLE_ORDER_SQL[args.order ?? ''] ?? ARTICLE_ORDER_SQL.VIEWS_TOTAL_DESC
  // Один GROUP BY вместо двух: total — окном count(*) OVER () по сгруппированному множеству.
  const rows = db
    .prepare(
      `SELECT project, article AS title, sum(views) AS viewsTotal, count(*) AS daysTracked,
              count(*) OVER () AS totalGroups
       FROM wiki_pageviews
       WHERE ${where}
       GROUP BY project, article
       ${having}
       ORDER BY ${order}
       LIMIT ? OFFSET ?`,
    )
    .all(...whereParams, ...havingParams, limit, offset) as Array<
    Omit<ArticleRow, 'id'> & { totalGroups: number }
  >
  const firstRow = rows[0]
  let total: number
  if (firstRow) {
    total = firstRow.totalGroups
  } else {
    // Пустая страница (offset за концом или limit: 0): окну нечего считать — старый count-запрос.
    total = (
      db
        .prepare(
          `SELECT count(*) AS c FROM (
             SELECT project, article FROM wiki_pageviews WHERE ${where}
             GROUP BY project, article ${having}
           )`,
        )
        .get(...whereParams, ...havingParams) as { c: number }
    ).c
  }
  const items = rows.map((row) => ({
    id: articleId(row.project, row.title),
    project: row.project,
    title: row.title,
    viewsTotal: row.viewsTotal,
    daysTracked: row.daysTracked,
  }))
  return buildPage(items, total, offset)
}

const PROJECTS_TTL_MS = 60_000
let projectsCache: { at: number; value: ProjectRow[] } | null = null

/** Проекты почти не меняются между сборами — кэш на 60 с. */
function queryProjects(): ProjectRow[] {
  const now = Date.now()
  if (projectsCache && now - projectsCache.at < PROJECTS_TTL_MS) {
    return projectsCache.value
  }
  const value = getDb()
    .prepare(
      `SELECT project AS name, sum(views) AS totalPageviews, count(DISTINCT date) AS daysTracked
       FROM wiki_pageviews
       GROUP BY project
       ORDER BY project`,
    )
    .all() as ProjectRow[]
  projectsCache = { at: now, value }
  return value
}

function projectTotals(name: string): ProjectRow {
  const row = getDb()
    .prepare(
      `SELECT sum(views) AS totalPageviews, count(DISTINCT date) AS daysTracked
       FROM wiki_pageviews
       WHERE project = ?`,
    )
    .get(name) as { totalPageviews: number | null; daysTracked: number | null }
  return {
    name,
    totalPageviews: row.totalPageviews ?? 0,
    daysTracked: row.daysTracked ?? 0,
  }
}

function queryDailyViews(
  parent: ArticleBase,
  limit?: number | null,
  offset?: number | null,
): Page<PageviewRow> {
  const db = getDb()
  const { limit: safeLimit, offset: safeOffset } = clampPage(limit, offset)
  const items = db
    .prepare(
      `SELECT date, views FROM wiki_pageviews
       WHERE project = ? AND article = ?
       ORDER BY date DESC
       LIMIT ? OFFSET ?`,
    )
    .all(parent.project, parent.title, safeLimit, safeOffset) as Array<{
    date: string
    views: number
  }>
  const total = (
    db
      .prepare(`SELECT count(*) AS c FROM wiki_pageviews WHERE project = ? AND article = ?`)
      .get(parent.project, parent.title) as { c: number }
  ).c
  return buildPage(
    items.map((row) => ({ article: parent, date: row.date, views: row.views })),
    total,
    safeOffset,
  )
}

function parseArticleId(id: string): ArticleBase | null {
  const separator = id.indexOf('::')
  if (separator <= 0) {
    return null
  }
  return { id, project: id.slice(0, separator), title: id.slice(separator + 2) }
}

/**
 * Агрегаты статьи: из родителя (список уже посчитал) или через лоадер.
 * Несуществующая статья (нет отслеженных дней — то есть нет строк в wiki_pageviews)
 * даёт null, как hnStory и wikiArticle без '::'.
 */
function resolveArticleRow(
  parent: ArticleBase & Partial<ArticleRow>,
  context: AppContext,
): Promise<ArticleRow | null> {
  if (parent.viewsTotal != null && parent.daysTracked != null) {
    return Promise.resolve(parent as ArticleRow)
  }
  return context.loaders.articleAggregates
    .load(parent.id)
    .then((row) => (row.daysTracked === 0 ? null : row))
}

export const wikiResolvers = {
  Query: {
    wikiProjects: () => queryProjects(),
    wikiArticles: (_parent: unknown, args: WikiArticleArgs) => queryArticles(args),
    wikiArticle: (_parent: unknown, args: { id: string }, context: AppContext) => {
      const base = parseArticleId(args.id)
      return base ? resolveArticleRow(base, context) : null
    },
    wikiInsights: () => computeWikiInsights(),
    wikiViewsByDay: (_parent: unknown, args: { project?: string | null; days?: number | null }) =>
      wikiViewsByDay(Date.now(), args.project, args.days),
  },
  WikiProject: {
    articles: (parent: { name: string }, args: WikiArticleArgs) => queryArticles(args, parent.name),
    totalPageviews: (parent: { name: string; totalPageviews?: number }) =>
      parent.totalPageviews ?? projectTotals(parent.name).totalPageviews,
    daysTracked: (parent: { name: string; daysTracked?: number }) =>
      parent.daysTracked ?? projectTotals(parent.name).daysTracked,
    __resolveReference: (reference: { name: string }) => ({ name: reference.name }),
  },
  WikiArticle: {
    project: (parent: ArticleBase) => ({ name: parent.project }),
    viewsTotal: (parent: ArticleBase & Partial<ArticleRow>, _a: unknown, context: AppContext) =>
      resolveArticleRow(parent, context).then((row) => row?.viewsTotal ?? 0),
    daysTracked: (parent: ArticleBase & Partial<ArticleRow>, _a: unknown, context: AppContext) =>
      resolveArticleRow(parent, context).then((row) => row?.daysTracked ?? 0),
    bestDay: (parent: ArticleBase) => {
      const row = getDb()
        .prepare(
          `SELECT date, views FROM wiki_pageviews
           WHERE project = ? AND article = ?
           ORDER BY views DESC, date DESC
           LIMIT 1`,
        )
        .get(parent.project, parent.title) as { date: string; views: number } | undefined
      return row ? { article: parent, date: row.date, views: row.views } : null
    },
    dailyViews: (parent: ArticleBase, args: { limit?: number | null; offset?: number | null }) =>
      queryDailyViews(parent, args.limit, args.offset),
    __resolveReference: (reference: { id: string }, _args: unknown, context: AppContext) => {
      const base = parseArticleId(reference.id)
      return base ? resolveArticleRow(base, context) : null
    },
  },
  WikiPageview: {
    article: (parent: PageviewRow) => parent.article,
  },
}
