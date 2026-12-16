import { getDb } from '../db.js'
import type { InsightBase } from './insight.js'
import { computeFinanceInsights } from './finance/insights.js'
import { computeGeoInsights } from './geo/insights.js'
import { computeHnInsights } from './hn/insights.js'
import { computeEnergyInsights } from './energy/insights.js'
import { computeWikiInsights } from './wiki/insights.js'
import { computeWeatherInsights } from './weather/insights.js'

const DAY_MS = 86_400_000

/**
 * Архив наблюдений «Что заметил оракул». Коллектор после успешного запуска
 * источника пересчитывает его наблюдения и заменяет строки за сегодняшний
 * день; прошлое не восстанавливается — архив начинается с сегодняшнего дня.
 * Чтение — запрос insightLog в core: наблюдения N дней назад по источнику
 * или по всем.
 */

/** Строка архива — форма для GraphQL-типа InsightLogEntry. */
export interface InsightLogRow {
  day: string
  sourceId: string
  insightId: string
  kind: string
  title: string
  detail: string
  significance: number
  observedAt: string | null
  refId: string | null
  refLabel: string | null
}

/** Домены, считающие наблюдения, — по одному на источник-подграфу. */
const DOMAIN_COMPUTERS: Record<string, () => InsightBase[]> = {
  'src-hn': computeHnInsights,
  'src-wiki': computeWikiInsights,
  'src-earthquakes': computeGeoInsights,
  'src-carbon': computeEnergyInsights,
  'src-fx': computeFinanceInsights,
}

/** Префиксы идентификаторов: погода и воздух считаются в одной подграфе. */
const WEATHER_PREFIXES = ['weather:temp-history:', 'weather:wind:'] as const
const AIR_PREFIXES = ['weather:air:'] as const

function matchesPrefixes(insight: InsightBase, prefixes: ReadonlyArray<string>): boolean {
  return prefixes.some((prefix) => insight.id.startsWith(prefix))
}

/**
 * Наблюдения конкретного источника из готового списка: доменам без соседей
 * достаётся всё, погодный домен делит свои наблюдения с воздухом по префиксу
 * идентификатора. Чистая функция — покрывается тестом.
 */
export function filterInsightsBySource(list: InsightBase[], sourceId: string): InsightBase[] {
  if (sourceId === 'src-weather') {
    return list.filter((insight) => matchesPrefixes(insight, WEATHER_PREFIXES))
  }
  if (sourceId === 'src-air') {
    return list.filter((insight) => matchesPrefixes(insight, AIR_PREFIXES))
  }
  const computer = DOMAIN_COMPUTERS[sourceId]
  return computer ? list : []
}

/** День архива в UTC: YYYY-MM-DD, N дней назад от момента nowMs. */
export function archiveDay(nowMs: number, daysAgo: number): string {
  const clamped = Number.isFinite(daysAgo) && daysAgo > 0 ? Math.trunc(daysAgo) : 0
  return new Date(nowMs - clamped * DAY_MS).toISOString().slice(0, 10)
}

/**
 * Пересчитать наблюдения источника и записать их за указанный день:
 * строки источника за день заменяются целиком, чтобы исчезнувшие
 * наблюдения не оставались в архиве. Возвращает число записанных строк.
 */
export function logInsightsForSource(sourceId: string, nowMs: number): number {
  const day = archiveDay(nowMs, 0)
  const insights = filterInsightsBySource(computeWeatherInsightsDeep(sourceId), sourceId)
  const db = getDb()
  const remove = db.prepare('DELETE FROM insight_log WHERE day = ? AND source_id = ?')
  const insert = db.prepare(
    `INSERT INTO insight_log
       (day, source_id, insight_id, kind, title, detail, significance, observed_at, ref_id, ref_label)
     VALUES
       (@day, @sourceId, @insightId, @kind, @title, @detail, @significance, @observedAt, @refId, @refLabel)`,
  )
  const write = db.transaction(() => {
    remove.run(day, sourceId)
    for (const insight of insights) {
      insert.run({
        day,
        sourceId,
        insightId: insight.id,
        kind: insight.kind,
        title: insight.title,
        detail: insight.detail,
        significance: insight.significance,
        observedAt: insight.observedAt,
        refId: insight.refId,
        refLabel: insight.refLabel,
      })
    }
  })
  write()
  return insights.length
}

/** Наблюдения домена источника: погода и воздух берутся из общего расчёта. */
function computeWeatherInsightsDeep(sourceId: string): InsightBase[] {
  if (sourceId === 'src-weather' || sourceId === 'src-air') {
    return computeWeatherInsights()
  }
  const computer = DOMAIN_COMPUTERS[sourceId]
  return computer ? computer() : []
}

/** Наблюдения за день N дней назад: по источнику или по всем, по убыванию важности. */
export function insightLogEntries(daysAgo: number, sourceId?: string | null): InsightLogRow[] {
  const day = archiveDay(Date.now(), daysAgo)
  const conditions = ['day = ?']
  const params: Array<string | number> = [day]
  if (sourceId != null) {
    conditions.push('source_id = ?')
    params.push(sourceId)
  }
  const rows = getDb()
    .prepare(
      `SELECT day, source_id AS sourceId, insight_id AS insightId, kind, title, detail,
              significance, observed_at AS observedAt, ref_id AS refId, ref_label AS refLabel
       FROM insight_log
       WHERE ${conditions.join(' AND ')}
       ORDER BY significance DESC, source_id ASC, insight_id ASC`,
    )
    .all(...params) as InsightLogRow[]
  return rows
}

/** Составной идентификатор строки архива: 'день:источник:наблюдение'. */
export function insightLogRowId(
  row: Pick<InsightLogRow, 'day' | 'sourceId' | 'insightId'>,
): string {
  return `${row.day}:${row.sourceId}:${row.insightId}`
}
