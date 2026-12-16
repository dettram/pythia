import { WEATHER } from '../../collector/config.js'
import { getDb } from '../../db.js'
import { buildPage, clampPage, dateFromBound, dateToBound, type Page } from '../../query-utils.js'

const DAY_MS = 86_400_000

export interface AirDayPointRow {
  day: string
  avgAqi: number | null
}

/** Дневной ряд воздуха: средний индекс за день, диапазон по idx_air_observed_at. */
export function airDays(
  nowMs: number,
  location?: string | null,
  days?: number | null,
): AirDayPointRow[] {
  const depth = Math.min(
    Math.max(Number.isFinite(days ?? NaN) ? Math.trunc(days ?? 30) : 30, 1),
    30,
  )
  const start = new Date(nowMs - (depth - 1) * DAY_MS).toISOString().slice(0, 10)
  const conditions = ['observed_at >= ?']
  const params: Array<string | number> = [start]
  if (location != null) {
    conditions.push('location = ?')
    params.push(location)
  }
  return getDb()
    .prepare(
      `SELECT substr(observed_at, 1, 10) AS day, avg(european_aqi) AS avgAqi
       FROM air_observations
       WHERE ${conditions.join(' AND ')}
       GROUP BY day
       ORDER BY day ASC`,
    )
    .all(...params) as AirDayPointRow[]
}

export interface AirObservationFilter {
  location?: string | null
  pm10Gte?: number | null
  pm25Gte?: number | null
  europeanAqiGte?: number | null
  observedFrom?: string | null
  observedTo?: string | null
}

export interface AirObservationArgs {
  filter?: AirObservationFilter | null
  order?: string | null
  limit?: number | null
  offset?: number | null
}

export interface AirRow {
  location: string
  observedAt: string
  pm10: number | null
  pm25: number | null
  europeanAqi: number | null
}

export interface AirStatsRow {
  observations: number
  avgPm10: number | null
  avgPm25: number | null
  maxPm25: number | null
  avgEuropeanAqi: number | null
  maxEuropeanAqi: number | null
  hoursAbovePm25Who: number | null
}

/** Порог ВОЗ по pm2.5 (мкг/м³), выше которого час считается «грязным». */
export const WHO_PM25_LIMIT = 15

const ORDER_SQL: Record<string, string> = {
  OBSERVED_AT_ASC: 'observed_at ASC, location ASC',
  OBSERVED_AT_DESC: 'observed_at DESC, location ASC',
  EUROPEAN_AQI_DESC: 'european_aqi DESC, observed_at DESC',
  PM25_DESC: 'pm2_5 DESC, observed_at DESC',
  PM10_DESC: 'pm10 DESC, observed_at DESC',
}

const SELECT_SQL = `
  SELECT location,
         observed_at AS observedAt,
         pm10,
         pm2_5 AS pm25,
         european_aqi AS europeanAqi
  FROM air_observations
`

function toLocation(name: string): {
  name: string
  latitude: number
  longitude: number
  timezone: string
} {
  const found = WEATHER.locations.find((entry) => entry.name === name)
  return found ?? { name, latitude: 0, longitude: 0, timezone: 'UTC' }
}

function airFilterSql(
  filter?: AirObservationFilter | null,
  fixedLocation?: string,
): { sql: string; params: Array<string | number> } {
  const conditions: string[] = []
  const params: Array<string | number> = []
  if (fixedLocation !== undefined) {
    conditions.push('location = ?')
    params.push(fixedLocation)
  }
  if (filter?.location != null) {
    conditions.push('location = ?')
    params.push(filter.location)
  }
  if (filter?.pm10Gte != null) {
    conditions.push('pm10 >= ?')
    params.push(filter.pm10Gte)
  }
  if (filter?.pm25Gte != null) {
    conditions.push('pm2_5 >= ?')
    params.push(filter.pm25Gte)
  }
  if (filter?.europeanAqiGte != null) {
    conditions.push('european_aqi >= ?')
    params.push(filter.europeanAqiGte)
  }
  if (filter?.observedFrom != null) {
    conditions.push('observed_at >= ?')
    params.push(dateFromBound(filter.observedFrom))
  }
  if (filter?.observedTo != null) {
    conditions.push('observed_at <= ?')
    params.push(dateToBound(filter.observedTo))
  }
  return { sql: conditions.length > 0 ? conditions.join(' AND ') : '1=1', params }
}

function queryAir(args: AirObservationArgs, fixedLocation?: string): Page<AirRow & { id: string }> {
  const db = getDb()
  const { limit, offset } = clampPage(args.limit, args.offset)
  const { sql, params } = airFilterSql(args.filter, fixedLocation)
  const order = ORDER_SQL[args.order ?? ''] ?? ORDER_SQL.OBSERVED_AT_DESC
  const rows = db
    .prepare(`${SELECT_SQL} WHERE ${sql} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as AirRow[]
  const total = (
    db.prepare(`SELECT count(*) AS c FROM air_observations WHERE ${sql}`).get(...params) as {
      c: number
    }
  ).c
  return buildPage(
    rows.map((row) => ({ ...row, id: `${row.location}:${row.observedAt}` })),
    total,
    offset,
  )
}

/** Агрегаты одним GROUP BY: средние и максимумы, часы выше порога ВОЗ. */
export function airStatsRow(location?: string | null): AirStatsRow & { location: string | null } {
  const db = getDb()
  const where = location != null ? 'WHERE location = ?' : ''
  const params: Array<string | number> = location != null ? [location] : []
  const row = db
    .prepare(
      `SELECT count(*) AS observations,
              avg(pm10) AS avgPm10,
              avg(pm2_5) AS avgPm25,
              max(pm2_5) AS maxPm25,
              avg(european_aqi) AS avgEuropeanAqi,
              max(european_aqi) AS maxEuropeanAqi,
              sum(CASE WHEN pm2_5 > ? THEN 1 ELSE 0 END) AS hoursAbovePm25Who
       FROM air_observations ${where}`,
    )
    .get(WHO_PM25_LIMIT, ...params) as AirStatsRow
  return {
    ...row,
    hoursAbovePm25Who: Number(row.hoursAbovePm25Who ?? 0),
    location: location ?? null,
  }
}

export const airResolvers = {
  Query: {
    airObservations: (_parent: unknown, args: AirObservationArgs) => queryAir(args),
    airStats: (_parent: unknown, args: { location?: string | null }) => airStatsRow(args.location),
    airDays: (_parent: unknown, args: { location?: string | null; days?: number | null }) =>
      airDays(Date.now(), args.location, args.days),
  },
  AirObservation: {
    location: (parent: AirRow) => toLocation(parent.location),
    __resolveReference: (reference: { id: string }) => {
      const separator = reference.id.indexOf(':')
      if (separator <= 0) {
        return null
      }
      const location = reference.id.slice(0, separator)
      const observedAt = reference.id.slice(separator + 1)
      const row = getDb()
        .prepare(`${SELECT_SQL} WHERE location = ? AND observed_at = ?`)
        .get(location, observedAt) as AirRow | undefined
      return row ? { ...row, id: reference.id } : null
    },
  },
}
