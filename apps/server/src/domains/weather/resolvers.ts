import { WEATHER } from '../../collector/config.js'
import { WEATHER_ALL, type AppContext } from '../../context.js'
import { getDb } from '../../db.js'
import { buildPage, clampPage, dateFromBound, dateToBound, type Page } from '../../query-utils.js'
import { computeWeatherInsights } from './insights.js'

const DAY_MS = 86_400_000

export interface WeatherDayPointRow {
  day: string
  avgTemperature: number | null
  maxWindSpeed: number | null
  precipitation: number | null
}

/**
 * Дневной ряд погоды. observed_at хранит наивное местное время локации
 * (сборщик просит Open-Meteo отдать часы в её поясе), поэтому группировка
 * по substr(observed_at, 1, 10) — это и есть день по местному времени.
 * Диапазон идёт по idx_weather_observed_at.
 */
export function weatherDays(
  nowMs: number,
  location?: string | null,
  days?: number | null,
): WeatherDayPointRow[] {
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
      `SELECT substr(observed_at, 1, 10) AS day,
              avg(temperature) AS avgTemperature,
              max(wind_speed) AS maxWindSpeed,
              sum(precipitation) AS precipitation
       FROM weather_observations
       WHERE ${conditions.join(' AND ')}
       GROUP BY day
       ORDER BY day ASC`,
    )
    .all(...params) as WeatherDayPointRow[]
}

export interface WeatherObservationFilter {
  location?: string | null
  temperatureGte?: number | null
  temperatureLte?: number | null
  humidityGte?: number | null
  precipitationGte?: number | null
  windSpeedGte?: number | null
  weatherCode?: number | null
  observedFrom?: string | null
  observedTo?: string | null
}

export interface ObservationArgs {
  filter?: WeatherObservationFilter | null
  order?: string | null
  limit?: number | null
  offset?: number | null
}

export interface ObservationRow {
  location: string
  observedAt: string
  temperature: number | null
  humidity: number | null
  precipitation: number | null
  windSpeed: number | null
  weatherCode: number | null
}

export interface StatsRow {
  observations: number
  avgTemperature: number | null
  minTemperature: number | null
  maxTemperature: number | null
  maxWindSpeed: number | null
  totalPrecipitation: number | null
}

export interface LocationInfo {
  name: string
  latitude: number
  longitude: number
  timezone: string
}

const ORDER_SQL: Record<string, string> = {
  OBSERVED_AT_ASC: 'observed_at ASC, location ASC',
  OBSERVED_AT_DESC: 'observed_at DESC, location ASC',
  TEMPERATURE_ASC: 'temperature ASC, observed_at DESC',
  TEMPERATURE_DESC: 'temperature DESC, observed_at DESC',
  WIND_SPEED_DESC: 'wind_speed DESC, observed_at DESC',
  PRECIPITATION_DESC: 'precipitation DESC, observed_at DESC',
}

const SELECT_SQL = `
  SELECT location,
         observed_at AS observedAt,
         temperature,
         humidity,
         precipitation,
         wind_speed AS windSpeed,
         weather_code AS weatherCode
  FROM weather_observations
`

function toLocation(name: string): LocationInfo {
  const found = WEATHER.locations.find((entry) => entry.name === name)
  return found ?? { name, latitude: 0, longitude: 0, timezone: 'UTC' }
}

function observationFilterSql(
  filter?: WeatherObservationFilter | null,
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
  if (filter?.temperatureGte != null) {
    conditions.push('temperature >= ?')
    params.push(filter.temperatureGte)
  }
  if (filter?.temperatureLte != null) {
    conditions.push('temperature <= ?')
    params.push(filter.temperatureLte)
  }
  if (filter?.humidityGte != null) {
    conditions.push('humidity >= ?')
    params.push(filter.humidityGte)
  }
  if (filter?.precipitationGte != null) {
    conditions.push('precipitation >= ?')
    params.push(filter.precipitationGte)
  }
  if (filter?.windSpeedGte != null) {
    conditions.push('wind_speed >= ?')
    params.push(filter.windSpeedGte)
  }
  if (filter?.weatherCode != null) {
    conditions.push('weather_code = ?')
    params.push(filter.weatherCode)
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

function queryObservations(
  args: ObservationArgs,
  fixedLocation?: string,
): Page<ObservationRow & { id: string }> {
  const db = getDb()
  const { limit, offset } = clampPage(args.limit, args.offset)
  const { sql, params } = observationFilterSql(args.filter, fixedLocation)
  const order = ORDER_SQL[args.order ?? ''] ?? ORDER_SQL.OBSERVED_AT_DESC
  const rows = db
    .prepare(`${SELECT_SQL} WHERE ${sql} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as ObservationRow[]
  const total = (
    db.prepare(`SELECT count(*) AS c FROM weather_observations WHERE ${sql}`).get(...params) as {
      c: number
    }
  ).c
  return buildPage(
    rows.map((row) => ({ ...row, id: `${row.location}:${row.observedAt}` })),
    total,
    offset,
  )
}

export const weatherResolvers = {
  Query: {
    weatherLocations: () => WEATHER.locations.map((entry) => ({ ...entry })),
    weatherObservations: (_parent: unknown, args: ObservationArgs) => queryObservations(args),
    weatherStats: (_parent: unknown, args: { location?: string | null }, context: AppContext) =>
      context.loaders.weatherStats.load(args.location ?? WEATHER_ALL),
    weatherInsights: () => computeWeatherInsights(),
    weatherDays: (_parent: unknown, args: { location?: string | null; days?: number | null }) =>
      weatherDays(Date.now(), args.location, args.days),
  },
  WeatherLocation: {
    observations: (parent: LocationInfo, args: ObservationArgs) =>
      queryObservations(args, parent.name),
    stats: (parent: LocationInfo, _args: unknown, context: AppContext) =>
      context.loaders.weatherStats.load(parent.name),
    __resolveReference: (reference: { name: string }) => toLocation(reference.name),
  },
  WeatherObservation: {
    location: (parent: ObservationRow) => toLocation(parent.location),
    __resolveReference: (reference: { id: string }) => {
      const separator = reference.id.indexOf(':')
      if (separator <= 0) {
        return null
      }
      const location = reference.id.slice(0, separator)
      const observedAt = reference.id.slice(separator + 1)
      const row = getDb()
        .prepare(`${SELECT_SQL} WHERE location = ? AND observed_at = ?`)
        .get(location, observedAt) as ObservationRow | undefined
      return row ? { ...row, id: reference.id } : null
    },
  },
}
