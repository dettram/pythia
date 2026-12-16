import { getDb } from '../../db.js'
import {
  clamp01,
  cachedInsights,
  finalizeInsights,
  formatDay,
  formatRu,
  formatSignedPct,
  type InsightBase,
} from '../insight.js'

/** Порог просмотров предыдущего дня: гасит шум коротких статей. */
export const GROWTH_MIN_PREV_VIEWS = 100

export interface WikiTopRef {
  project: string
  article: string
  views: number
  date: string
}

export function wikiArticleId(project: string, article: string): string {
  return `${project}::${article}`
}

/** Словарь проектов: раздел Википедии по-русски; неизвестный проект — как в данных. */
const PROJECT_LABELS: Record<string, string> = {
  'en.wikipedia': 'английский раздел Википедии',
  'ru.wikipedia': 'русский раздел Википедии',
}

/** Название проекта для текстов наблюдений. */
export function projectLabel(project: string): string {
  return PROJECT_LABELS[project] ?? project
}

/** Название статьи для текстов: подчёркивания — пробелами, Main Page — по-русски. */
export function articleLabel(article: string): string {
  const spaced = article.replaceAll('_', ' ')
  return spaced === 'Main Page' ? 'Главная страница' : spaced
}

/** Правило: самая читаемая статья последнего собранного дня. */
export function mostReadInsight(row: WikiTopRef | null): InsightBase | null {
  if (!row) {
    return null
  }
  return {
    id: `wiki:most-read:${row.date}`,
    kind: 'record',
    title: `Самая читаемая ${formatDay(row.date)}: «${articleLabel(row.article)}»`,
    detail: `${formatRu(row.views)} просмотров, ${projectLabel(row.project)}; по собранному топу статей дня`,
    significance: clamp01(row.views / 5_000_000),
    observedAt: row.date,
    refId: wikiArticleId(row.project, row.article),
    refLabel: articleLabel(row.article),
  }
}

export interface WikiGrowthRef {
  project: string
  article: string
  prev: number
  curr: number
  date: string
  prevDate: string
}

/** Правило: сильнейший рост просмотров к предыдущему дню. */
export function strongestGrowthInsight(row: WikiGrowthRef | null): InsightBase | null {
  if (!row || row.prev <= 0) {
    return null
  }
  const changePct = ((row.curr - row.prev) / row.prev) * 100
  if (changePct <= 0) {
    return null
  }
  return {
    id: `wiki:growth:${row.project}:${row.article}:${row.date}`,
    kind: 'change',
    title: `Рост просмотров: «${articleLabel(row.article)}» ${formatSignedPct(changePct)}`,
    detail: `${formatDay(row.date)} — ${formatRu(row.curr)} просмотров против ${formatRu(row.prev)} ${formatDay(
      row.prevDate,
    )} (${projectLabel(row.project)})`,
    significance: clamp01(changePct / 100),
    observedAt: row.date,
    refId: wikiArticleId(row.project, row.article),
    refLabel: articleLabel(row.article),
  }
}

export interface WikiTracked {
  days: number
  firstDate: string | null
  lastDate: string | null
}

/** Правило: сколько дней отслеживаются просмотры. */
export function trackedDaysInsight(row: WikiTracked): InsightBase | null {
  if (row.days <= 0) {
    return null
  }
  const range =
    row.firstDate && row.lastDate
      ? ` с ${formatDay(row.firstDate)} по ${formatDay(row.lastDate)}`
      : ''
  return {
    id: 'wiki:tracked-days',
    kind: 'fact',
    title: `Просмотры отслеживаются ${formatRu(row.days)} ${pluralDays(row.days)}`,
    detail: `Сбор просмотров ведётся${range}`,
    significance: 0.15,
    observedAt: row.lastDate,
    refId: null,
    refLabel: null,
  }
}

/** Русское склонение «день/дня/дней». */
export function pluralDays(days: number): string {
  const mod10 = days % 10
  const mod100 = days % 100
  if (mod10 === 1 && mod100 !== 11) {
    return 'день'
  }
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return 'дня'
  }
  return 'дней'
}

/** Наблюдения вики: три правила над собранными просмотрами. */
export function computeWikiInsights(): InsightBase[] {
  return cachedInsights('wiki', () => {
    const db = getDb()
    const latest = db
      .prepare(
        `SELECT project, article, views, date
         FROM wiki_pageviews
         WHERE date = (SELECT max(date) FROM wiki_pageviews)
         ORDER BY views DESC, article ASC
         LIMIT 1`,
      )
      .get() as WikiTopRef | undefined
    const lastDates = db
      .prepare(`SELECT DISTINCT date FROM wiki_pageviews ORDER BY date DESC LIMIT 2`)
      .all() as Array<{ date: string }>
    const newest = lastDates[0]?.date
    const previous = lastDates[1]?.date
    let growth: WikiGrowthRef | undefined
    if (newest && previous) {
      growth = db
        .prepare(
          `SELECT c.project AS project, c.article AS article,
                  p.views AS prev, c.views AS curr, c.date AS date, p.date AS prevDate
           FROM wiki_pageviews c
           JOIN wiki_pageviews p
             ON p.project = c.project AND p.article = c.article AND p.date = ?
           WHERE c.date = ? AND p.views >= ?
           ORDER BY c.views * 1.0 / p.views DESC, c.article ASC
           LIMIT 1`,
        )
        .get(previous, newest, GROWTH_MIN_PREV_VIEWS) as WikiGrowthRef | undefined
    }
    const tracked = db
      .prepare(
        `SELECT count(DISTINCT date) AS days, min(date) AS firstDate, max(date) AS lastDate
         FROM wiki_pageviews`,
      )
      .get() as WikiTracked
    return finalizeInsights([
      mostReadInsight(latest ?? null),
      strongestGrowthInsight(growth ?? null),
      trackedDaysInsight(tracked),
    ])
  })
}
