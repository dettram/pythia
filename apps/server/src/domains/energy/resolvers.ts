import { getDb } from '../../db.js'
import { buildPage, clampPage, dateFromBound, dateToBound, type Page } from '../../query-utils.js'
import { dayWindowStart } from '../common/day-window.js'
import { computeEnergyInsights } from './insights.js'

export interface CarbonDayPointRow {
  day: string
  avgActual: number | null
  avgForecast: number | null
  windShare: number | null
}

/**
 * Дневной ряд углеродоёмкости: средние факт и прогноз по интервалам и средняя
 * доля ветра из состава генерации. Оба прохода идут по префиксу первичного
 * ключа (interval_from), день — первые десять символов UTC-времени.
 */
export function carbonDays(nowMs: number, days?: number | null): CarbonDayPointRow[] {
  const depth = Math.min(
    Math.max(Number.isFinite(days ?? NaN) ? Math.trunc(days ?? 30) : 30, 1),
    30,
  )
  // Окно — с полуночи UTC старшего дня (общий помощник, тесты в common/day-window.test.ts).
  const start = dayWindowStart(nowMs, depth)
  const intensity = getDb()
    .prepare(
      `SELECT substr(interval_from, 1, 10) AS day,
              avg(actual) AS avgActual,
              avg(forecast) AS avgForecast
       FROM carbon_intervals
       WHERE interval_from >= ?
       GROUP BY day`,
    )
    .all(start) as Array<{ day: string; avgActual: number | null; avgForecast: number | null }>
  const wind = getDb()
    .prepare(
      `SELECT substr(interval_from, 1, 10) AS day, avg(perc) AS windShare
       FROM carbon_generation
       WHERE interval_from >= ? AND fuel = 'wind'
       GROUP BY day`,
    )
    .all(start) as Array<{ day: string; windShare: number | null }>
  const windByDay = new Map(wind.map((row) => [row.day, row.windShare]))
  return intensity.map((row) => ({ ...row, windShare: windByDay.get(row.day) ?? null }))
}

export interface CarbonIntervalFilter {
  from?: string | null
  to?: string | null
  index?: string | null
  forecastGte?: number | null
  forecastLte?: number | null
  actualGte?: number | null
  actualLte?: number | null
  /** Вид записи: 'FORECAST' — только прогнозные интервалы, 'ACTUAL' — только с фактом. */
  kind?: string | null
}

export interface CarbonIntervalArgs {
  filter?: CarbonIntervalFilter | null
  order?: string | null
  limit?: number | null
  offset?: number | null
}

export interface CarbonIntervalRow {
  intervalFrom: string
  intervalTo: string
  forecast: number | null
  actual: number | null
  indexName: string | null
}

export type CarbonInterval = Omit<CarbonIntervalRow, 'indexName'> & {
  id: string
  index: string | null
}

export interface CarbonGenerationRow {
  intervalFrom: string
  fuel: string
  perc: number | null
}

export interface CarbonStats {
  periodDays: number | null
  intervals: number
  avgForecast: number | null
  avgActual: number | null
  minActual: number | null
  maxActual: number | null
  fuelMix: Array<{ fuel: string; avgPerc: number | null; maxPerc: number | null }>
}

const ORDER_SQL: Record<string, string> = {
  INTERVAL_ASC: 'interval_from ASC',
  INTERVAL_DESC: 'interval_from DESC',
  FORECAST_DESC: 'forecast DESC, interval_from DESC',
  ACTUAL_DESC: 'actual DESC, interval_from DESC',
}

const SELECT_SQL = `
  SELECT interval_from AS intervalFrom,
         interval_to AS intervalTo,
         forecast,
         actual,
         index_name AS indexName
  FROM carbon_intervals
`

const DAY_MS = 86_400_000

function toInterval(row: CarbonIntervalRow): CarbonInterval {
  return { ...row, index: row.indexName, id: row.intervalFrom }
}

function intervalFilterSql(filter?: CarbonIntervalFilter | null): {
  sql: string
  params: Array<string | number>
} {
  const conditions: string[] = []
  const params: Array<string | number> = []
  if (filter?.from != null) {
    conditions.push('interval_from >= ?')
    params.push(dateFromBound(filter.from))
  }
  if (filter?.to != null) {
    conditions.push('interval_from <= ?')
    params.push(dateToBound(filter.to))
  }
  if (filter?.index != null) {
    conditions.push('index_name = ?')
    params.push(filter.index)
  }
  if (filter?.forecastGte != null) {
    conditions.push('forecast >= ?')
    params.push(filter.forecastGte)
  }
  if (filter?.forecastLte != null) {
    conditions.push('forecast <= ?')
    params.push(filter.forecastLte)
  }
  if (filter?.actualGte != null) {
    conditions.push('actual >= ?')
    params.push(filter.actualGte)
  }
  if (filter?.actualLte != null) {
    conditions.push('actual <= ?')
    params.push(filter.actualLte)
  }
  if (filter?.kind === 'FORECAST') {
    conditions.push('forecast IS NOT NULL')
  }
  if (filter?.kind === 'ACTUAL') {
    conditions.push('actual IS NOT NULL')
  }
  return { sql: conditions.length > 0 ? conditions.join(' AND ') : '1=1', params }
}

function queryIntervals(args: CarbonIntervalArgs): Page<CarbonInterval> {
  const db = getDb()
  const { limit, offset } = clampPage(args.limit, args.offset)
  const { sql, params } = intervalFilterSql(args.filter)
  const order = ORDER_SQL[args.order ?? ''] ?? ORDER_SQL.INTERVAL_DESC
  const rows = db
    .prepare(`${SELECT_SQL} WHERE ${sql} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as CarbonIntervalRow[]
  const total = (
    db.prepare(`SELECT count(*) AS c FROM carbon_intervals WHERE ${sql}`).get(...params) as {
      c: number
    }
  ).c
  return buildPage(rows.map(toInterval), total, offset)
}

function intervalById(id: string): CarbonInterval | null {
  const row = getDb().prepare(`${SELECT_SQL} WHERE interval_from = ?`).get(id) as
    CarbonIntervalRow | undefined
  return row ? toInterval(row) : null
}

function generationOf(intervalFrom: string): CarbonGenerationRow[] {
  return getDb()
    .prepare(
      `SELECT interval_from AS intervalFrom, fuel, perc
       FROM carbon_generation
       WHERE interval_from = ?
       ORDER BY perc DESC, fuel ASC`,
    )
    .all(intervalFrom) as CarbonGenerationRow[]
}

/** Итоги интенсивности и средняя доля топлива одним проходом. */
function computeCarbonStats(periodDays?: number | null): CarbonStats {
  const db = getDb()
  const period =
    periodDays != null && Number.isFinite(periodDays) ? Math.max(Math.trunc(periodDays), 1) : null
  const bound = period != null ? new Date(Date.now() - period * DAY_MS).toISOString() : null
  const where = bound != null ? 'WHERE interval_from >= ?' : ''
  const params: Array<string | number> = bound != null ? [bound] : []
  const totals = db
    .prepare(
      `SELECT count(*) AS intervals,
              avg(forecast) AS avgForecast,
              avg(actual) AS avgActual,
              min(actual) AS minActual,
              max(actual) AS maxActual
       FROM carbon_intervals ${where}`,
    )
    .get(...params) as {
    intervals: number
    avgForecast: number | null
    avgActual: number | null
    minActual: number | null
    maxActual: number | null
  }
  const fuelMix = db
    .prepare(
      `SELECT fuel, avg(perc) AS avgPerc, max(perc) AS maxPerc
       FROM carbon_generation ${where}
       GROUP BY fuel ORDER BY avgPerc DESC, fuel ASC`,
    )
    .all(...params) as Array<{ fuel: string; avgPerc: number | null; maxPerc: number | null }>
  return {
    periodDays: period,
    intervals: Number(totals.intervals ?? 0),
    avgForecast: totals.avgForecast,
    avgActual: totals.avgActual,
    minActual: totals.minActual,
    maxActual: totals.maxActual,
    fuelMix,
  }
}

export const energyResolvers = {
  Query: {
    carbonIntervals: (_parent: unknown, args: CarbonIntervalArgs) => queryIntervals(args),
    carbonInterval: (_parent: unknown, args: { id: string }) => intervalById(args.id),
    carbonStats: (_parent: unknown, args: { periodDays?: number | null }) =>
      computeCarbonStats(args.periodDays),
    energyInsights: () => computeEnergyInsights(),
    carbonDays: (_parent: unknown, args: { days?: number | null }) =>
      carbonDays(Date.now(), args.days),
  },
  CarbonInterval: {
    generation: (parent: { intervalFrom: string }) => generationOf(parent.intervalFrom),
    __resolveReference: (reference: { id: string }) => intervalById(reference.id),
  },
}
