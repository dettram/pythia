import { getDb } from '../../db.js'
import {
  clamp01,
  cachedInsights,
  finalizeInsights,
  formatDay,
  formatDayTime,
  formatRu,
  formatSignedPct,
  type InsightBase,
} from '../insight.js'

const DAY_MS = 86_400_000

export interface HnStoryRef {
  id: number
  title: string
  comments: number | null
  points: number | null
  createdAt: string | null
}

export interface HnDayCount {
  day: string
  count: number
}

/** Русское склонение «очко/очка/очков». */
export function pluralPoints(count: number): string {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) {
    return 'очко'
  }
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return 'очка'
  }
  return 'очков'
}

/** Русское склонение «комментарий/комментария/комментариев». */
export function pluralComments(count: number): string {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) {
    return 'комментарий'
  }
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return 'комментария'
  }
  return 'комментариев'
}

/** Правило: самая обсуждаемая история за сутки. */
export function mostDiscussedInsight(story: HnStoryRef | null): InsightBase | null {
  if (!story || story.title.length === 0) {
    return null
  }
  const comments = story.comments ?? 0
  const points = story.points ?? 0
  return {
    id: `hn:discussed:${story.id}`,
    kind: 'record',
    title: `Самая обсуждаемая за сутки: «${story.title}»`,
    detail: `${formatRu(comments)} ${pluralComments(comments)} и ${formatRu(points)} ${pluralPoints(points)}${
      story.createdAt ? `, опубликована ${formatDayTime(story.createdAt)} UTC` : ''
    }`,
    significance: clamp01(comments / 300),
    observedAt: story.createdAt,
    refId: String(story.id),
    refLabel: story.title,
  }
}

/**
 * Правило: изменение числа новых историй к предыдущему дню.
 * Неполный сегодняшний день (todayUtc) исключается: сравниваются два последних
 * полных дня из ленты.
 */
export function newStoriesChangeInsight(byDay: HnDayCount[], todayUtc: string): InsightBase | null {
  const fullDays = byDay
    .filter((entry) => entry.day !== todayUtc)
    .sort((a, b) => (a.day < b.day ? 1 : -1))
  const latest = fullDays[0]
  const previous = fullDays[1]
  if (!latest || !previous || previous.count === 0) {
    return null
  }
  const changePct = ((latest.count - previous.count) / previous.count) * 100
  return {
    id: `hn:new-stories:${latest.day}`,
    kind: 'change',
    title: `Новых историй за ${formatDay(latest.day)} — ${formatRu(latest.count)}`,
    detail: `${formatRu(latest.count)} против ${formatRu(previous.count)} днём ранее (${formatSignedPct(
      changePct,
    )})`,
    significance: clamp01(Math.abs(changePct) / 25),
    observedAt: latest.day,
    refId: null,
    refLabel: null,
  }
}

/** Правило: рекорд ленты по очкам за неделю. */
export function weekPointsRecordInsight(story: HnStoryRef | null): InsightBase | null {
  if (!story || story.title.length === 0 || (story.points ?? 0) <= 0) {
    return null
  }
  return {
    id: `hn:record:${story.id}`,
    kind: 'record',
    title: `Рекорд недели по очкам: «${story.title}»`,
    detail: `${formatRu(story.points ?? 0)} ${pluralPoints(story.points ?? 0)} и ${formatRu(story.comments ?? 0)} ${pluralComments(story.comments ?? 0)}; за последние 7 дней${
      story.createdAt ? `, опубликована ${formatDay(story.createdAt)}` : ''
    }`,
    significance: clamp01((story.points ?? 0) / 500),
    observedAt: story.createdAt,
    refId: String(story.id),
    refLabel: story.title,
  }
}

/** Наблюдения ленты: три правила над собранными историями. */
export function computeHnInsights(): InsightBase[] {
  return cachedInsights('hn', () => {
    const db = getDb()
    const dayAgo = new Date(Date.now() - DAY_MS).toISOString()
    const weekAgo = new Date(Date.now() - 7 * DAY_MS).toISOString()
    const threeDaysAgo = new Date(Date.now() - 3 * DAY_MS).toISOString()
    const discussed = db
      .prepare(
        `SELECT id, title, comments, points, created_at AS createdAt
         FROM hn_stories
         WHERE created_at >= ? AND comments IS NOT NULL
         ORDER BY comments DESC, points DESC, id DESC
         LIMIT 1`,
      )
      .get(dayAgo) as HnStoryRef | undefined
    const byDay = db
      .prepare(
        `SELECT substr(created_at, 1, 10) AS day, count(*) AS count
         FROM hn_stories
         WHERE created_at >= ?
         GROUP BY day
         ORDER BY day DESC
         LIMIT 3`,
      )
      .all(threeDaysAgo) as HnDayCount[]
    const record = db
      .prepare(
        `SELECT id, title, comments, points, created_at AS createdAt
         FROM hn_stories
         WHERE created_at >= ? AND points IS NOT NULL
         ORDER BY points DESC, id DESC
         LIMIT 1`,
      )
      .get(weekAgo) as HnStoryRef | undefined
    const todayUtc = new Date().toISOString().slice(0, 10)
    return finalizeInsights([
      mostDiscussedInsight(discussed ?? null),
      newStoriesChangeInsight(byDay, todayUtc),
      weekPointsRecordInsight(record ?? null),
    ])
  })
}
