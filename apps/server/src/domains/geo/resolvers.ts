import { getDb } from '../../db.js'
import { buildPage, clampPage, dateFromBound, dateToBound, type Page } from '../../query-utils.js'
import { dayList, dayWindowStart } from '../common/day-window.js'
import { computeGeoInsights } from './insights.js'
import { matchesQuakeSearch, placeLabel } from './place.js'

export interface QuakeEventFilter {
  search?: string | null
  magGte?: number | null
  magLte?: number | null
  timeFrom?: string | null
  timeTo?: string | null
  tsunami?: boolean | null
}

export interface QuakeEventArgs {
  filter?: QuakeEventFilter | null
  order?: string | null
  limit?: number | null
  offset?: number | null
}

export interface QuakeRow {
  id: string
  mag: number | null
  place: string | null
  time: string | null
  updated: string | null
  tsunami: number
  sig: number | null
  url: string | null
  depth: number | null
  latitude: number | null
  longitude: number | null
}

export type QuakeEvent = Omit<QuakeRow, 'tsunami'> & {
  tsunami: boolean
  /** Русское название места по словарю сервера; незнакомое — как в данных. */
  placeLabel: string | null
}

export interface QuakeStats {
  periodDays: number | null
  events: number
  avgMag: number | null
  maxMag: number | null
  maxMagPlace: string | null
  maxMagPlaceLabel: string | null
  tsunamiEvents: number
  byDay: Array<{ day: string; events: number; maxMag: number | null }>
}

const DAY_MS = 86_400_000

/**
 * Дневной ряд землетрясений: число событий и максимум магнитуды. Пустой день —
 * честный ноль событий с магнитудой null, поэтому пропуск в данных виден как
 * ноль, а не как дыра. Диапазон идёт по idx_quake_time.
 *
 * Окно начинается с полуночи UTC старшего дня, а не «сейчас минус N суток»:
 * со сдвигом на текущее время старший день обрезался по часам (в 13:25 в него
 * попадали только события после 13:25) и ряд занижал первый день.
 */
export function quakeDays(
  nowMs: number,
  days?: number | null,
): Array<{
  day: string
  events: number
  maxMag: number | null
}> {
  const depth = Math.min(
    Math.max(Number.isFinite(days ?? NaN) ? Math.trunc(days ?? 30) : 30, 1),
    30,
  )
  const start = dayWindowStart(nowMs, depth)
  const rows = getDb()
    .prepare(
      `SELECT substr(time, 1, 10) AS day, count(*) AS events, max(mag) AS maxMag
       FROM quake_events
       WHERE time >= ?
       GROUP BY day`,
    )
    .all(start) as Array<{ day: string; events: number; maxMag: number | null }>
  const byDay = new Map(rows.map((row) => [row.day, row]))
  return dayList(nowMs, depth).map((day) => ({
    day,
    events: byDay.get(day)?.events ?? 0,
    maxMag: byDay.get(day)?.maxMag ?? null,
  }))
}

const ORDER_SQL: Record<string, string> = {
  TIME_DESC: 'time DESC, id DESC',
  TIME_ASC: 'time ASC, id DESC',
  MAG_DESC: 'mag DESC, time DESC',
  MAG_ASC: 'mag ASC, time DESC',
  SIG_DESC: 'sig DESC, time DESC',
}

const SELECT_SQL = `
  SELECT id, mag, place, time, updated, tsunami, sig, url, depth, latitude, longitude
  FROM quake_events
`

/** Окно агрегата: null — без ограничения, иначе дни, зажатые в разумный диапазон. */
export function normalizePeriodDays(value?: number | null): number | null {
  if (value == null || !Number.isFinite(value)) {
    return null
  }
  return Math.min(Math.max(Math.trunc(value), 1), 36500)
}

function toEvent(row: QuakeRow): QuakeEvent {
  return { ...row, tsunami: row.tsunami !== 0, placeLabel: placeLabel(row.place) }
}

function quakeFilterSql(filter?: QuakeEventFilter | null): {
  sql: string
  params: Array<string | number>
} {
  const conditions: string[] = []
  const params: Array<string | number> = []
  if (filter?.magGte != null) {
    conditions.push('mag >= ?')
    params.push(filter.magGte)
  }
  if (filter?.magLte != null) {
    conditions.push('mag <= ?')
    params.push(filter.magLte)
  }
  if (filter?.timeFrom != null) {
    conditions.push('time >= ?')
    params.push(dateFromBound(filter.timeFrom))
  }
  if (filter?.timeTo != null) {
    conditions.push('time <= ?')
    params.push(dateToBound(filter.timeTo))
  }
  if (filter?.tsunami != null) {
    conditions.push('tsunami = ?')
    params.push(filter.tsunami ? 1 : 0)
  }
  return { sql: conditions.length > 0 ? conditions.join(' AND ') : '1=1', params }
}

function queryEvents(args: QuakeEventArgs): Page<QuakeEvent> {
  const db = getDb()
  const { limit, offset } = clampPage(args.limit, args.offset)
  const order = ORDER_SQL[args.order ?? ''] ?? ORDER_SQL.TIME_DESC
  // Поиск идёт в памяти: русское название считается функцией placeLabel и в
  // базе не хранится. Скользящее окно USGS — сотни строк, полный проход дешёв.
  const search = args.filter?.search?.trim()
  if (search != null && search.length > 0) {
    const { sql, params } = quakeFilterSql({ ...args.filter, search: null })
    const rows = db
      .prepare(`${SELECT_SQL} WHERE ${sql} ORDER BY ${order}`)
      .all(...params) as QuakeRow[]
    const events = rows
      .map(toEvent)
      .filter((event) => matchesQuakeSearch(search, event.place, event.placeLabel))
    return buildPage(events.slice(offset, offset + limit), events.length, offset)
  }
  const { sql, params } = quakeFilterSql(args.filter)
  const rows = db
    .prepare(`${SELECT_SQL} WHERE ${sql} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as QuakeRow[]
  const total = (
    db.prepare(`SELECT count(*) AS c FROM quake_events WHERE ${sql}`).get(...params) as {
      c: number
    }
  ).c
  return buildPage(rows.map(toEvent), total, offset)
}

function eventById(id: string): QuakeEvent | null {
  const row = getDb().prepare(`${SELECT_SQL} WHERE id = ?`).get(id) as QuakeRow | undefined
  return row ? toEvent(row) : null
}

/** Агрегаты одним проходом: итоги, место максимума, ряд по дням UTC. */
function computeQuakeStats(periodDays?: number | null): QuakeStats {
  const db = getDb()
  const period = normalizePeriodDays(periodDays)
  const conditions: string[] = []
  const params: Array<string | number> = []
  if (period != null) {
    conditions.push('time >= ?')
    params.push(new Date(Date.now() - period * DAY_MS).toISOString())
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  const totals = db
    .prepare(
      `SELECT count(*) AS events,
              avg(mag) AS avgMag,
              max(mag) AS maxMag,
              sum(tsunami) AS tsunamiEvents
       FROM quake_events ${where}`,
    )
    .get(...params) as {
    events: number
    avgMag: number | null
    maxMag: number | null
    tsunamiEvents: number | null
  }
  const maxPlace = db
    .prepare(
      `SELECT place FROM quake_events
       ${where ? `${where} AND` : 'WHERE'} mag IS NOT NULL
       ORDER BY mag DESC, time DESC LIMIT 1`,
    )
    .get(...params) as { place: string | null } | undefined
  const byDay = db
    .prepare(
      `SELECT substr(time, 1, 10) AS day, count(*) AS events, max(mag) AS maxMag
       FROM quake_events ${where}
       GROUP BY day ORDER BY day ASC`,
    )
    .all(...params) as Array<{ day: string; events: number; maxMag: number | null }>
  return {
    periodDays: period,
    events: Number(totals.events ?? 0),
    avgMag: totals.avgMag,
    maxMag: totals.maxMag,
    maxMagPlace: maxPlace?.place ?? null,
    maxMagPlaceLabel: placeLabel(maxPlace?.place ?? null),
    tsunamiEvents: Number(totals.tsunamiEvents ?? 0),
    byDay,
  }
}

export const geoResolvers = {
  Query: {
    quakeEvents: (_parent: unknown, args: QuakeEventArgs) => queryEvents(args),
    quakeEvent: (_parent: unknown, args: { id: string }) => eventById(args.id),
    quakeStats: (_parent: unknown, args: { periodDays?: number | null }) =>
      computeQuakeStats(args.periodDays),
    geoInsights: () => computeGeoInsights(),
    quakeDays: (_parent: unknown, args: { days?: number | null }) =>
      quakeDays(Date.now(), args.days),
  },
  QuakeEvent: {
    __resolveReference: (reference: { id: string }) => eventById(reference.id),
  },
}
