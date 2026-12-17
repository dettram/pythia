import DataLoader from 'dataloader'
import { getDb } from './db.js'
import type { SourceOverview } from './db.js'
import { getSourceOverviewsByIds } from './db.js'
import { UNKNOWN_AUTHOR } from './domains/hn/resolvers.js'
import type { AuthorRow } from './domains/hn/resolvers.js'
import type { StatsRow } from './domains/weather/resolvers.js'

/** Ключ статистики «по всем локациям». */
export const WEATHER_ALL = '__ALL__'

const WEATHER_STATS_TTL_MS = 30_000

interface WeatherStatsCache {
  at: number
  generation: string
  rows: Map<string, StatsRow & { location: string | null }>
}

// Кэш в процессе подграфы: погода меняется только при сборе, который идёт
// в другом процессе (core). Поколение читаем из source_runs — запись о запуске.
let weatherStatsCache: WeatherStatsCache | null = null

/**
 * Поколение данных погоды: (id, статус, время финала) последнего запуска коллектора
 * src-weather. Дешёвый запрос по индексу idx_source_runs_source; изменение поколения
 * (старт или финал сбора) сбрасывает кэш агрегатов.
 */
function weatherGeneration(): string {
  const row = getDb()
    .prepare(
      `SELECT id, status, finished_at FROM source_runs
       WHERE source_id = 'src-weather'
       ORDER BY id DESC LIMIT 1`,
    )
    .get() as { id: number; status: string; finished_at: string | null } | undefined
  return row ? `${row.id}:${row.status}:${row.finished_at ?? ''}` : 'none'
}

export interface AppContext {
  loaders: {
    weatherStats: DataLoader<string, StatsRow & { location: string | null }>
    authorTotals: DataLoader<string, AuthorRow>
    articleAggregates: DataLoader<string, ArticleAggregateRow>
    sourceById: DataLoader<string, SourceOverview | null>
  }
  /** Токен BI-сессии из Authorization: Bearer … или X-BI-Token (B2). */
  biToken: string | null
}

export interface ArticleAggregateRow {
  id: string
  project: string
  title: string
  viewsTotal: number
  daysTracked: number
}

const EMPTY_STATS = {
  observations: 0,
  avgTemperature: null,
  minTemperature: null,
  maxTemperature: null,
  maxWindSpeed: null,
  totalPrecipitation: null,
}

/**
 * Статистика локаций одним GROUP BY вместо построчных агрегатов.
 * Ключ WEATHER_ALL — статистика по всем локациям сразу.
 * Результаты батча кладутся в общий кэш (TTL 30 с, сброс по завершении сбора).
 */
function createWeatherStatsLoader(): DataLoader<string, StatsRow & { location: string | null }> {
  return new DataLoader(async (keys: readonly string[]) => {
    const generation = weatherGeneration()
    const now = Date.now()
    const fresh =
      weatherStatsCache !== null &&
      weatherStatsCache.generation === generation &&
      now - weatherStatsCache.at < WEATHER_STATS_TTL_MS
    const state =
      fresh && weatherStatsCache !== null
        ? weatherStatsCache
        : { at: now, generation, rows: new Map<string, StatsRow & { location: string | null }>() }
    weatherStatsCache = state
    const cached = state.rows
    const missing = keys.filter((key) => !cached.has(key))
    if (missing.length > 0) {
      for (const [key, row] of computeWeatherStatsRows(missing)) {
        cached.set(key, row)
      }
    }
    return keys.map((key) => cached.get(key) ?? { ...EMPTY_STATS, location: null })
  })
}

/** Сам агрегат по запрошенным ключам (прежняя логика одним GROUP BY). */
function computeWeatherStatsRows(
  keys: readonly string[],
): Map<string, StatsRow & { location: string | null }> {
  const db = getDb()
  const locations = [...new Set(keys.filter((key) => key !== WEATHER_ALL))]
  const rows = locations.length
    ? (db
        .prepare(
          `SELECT location,
                  count(*) AS observations,
                  avg(temperature) AS avgTemperature,
                  min(temperature) AS minTemperature,
                  max(temperature) AS maxTemperature,
                  max(wind_speed) AS maxWindSpeed,
                  sum(precipitation) AS totalPrecipitation
           FROM weather_observations
           WHERE location IN (${locations.map(() => '?').join(', ')})
           GROUP BY location`,
        )
        .all(...locations) as Array<StatsRow & { location: string }>)
    : []
  const byLocation = new Map(rows.map((row) => [row.location, row]))
  const allRow = keys.includes(WEATHER_ALL)
    ? (db
        .prepare(
          `SELECT count(*) AS observations,
                  avg(temperature) AS avgTemperature,
                  min(temperature) AS minTemperature,
                  max(temperature) AS maxTemperature,
                  max(wind_speed) AS maxWindSpeed,
                  sum(precipitation) AS totalPrecipitation
           FROM weather_observations`,
        )
        .get() as StatsRow)
    : null
  const result = new Map<string, StatsRow & { location: string | null }>()
  for (const key of keys) {
    if (key === WEATHER_ALL) {
      result.set(key, { ...(allRow ?? EMPTY_STATS), location: null })
      continue
    }
    const row = byLocation.get(key)
    result.set(key, row ? { ...row, location: key } : { ...EMPTY_STATS, location: key })
  }
  return result
}

/** Счётчики авторов одним GROUP BY вместо запроса на каждую строку. */
function createAuthorTotalsLoader(): DataLoader<string, AuthorRow> {
  return new DataLoader(async (names: readonly string[]) => {
    const db = getDb()
    const unique = [...new Set(names)]
    // Сентинелл «(неизвестный автор)» не совпадёт с author IN (…): у безавторных
    // историй author IS NULL — считаем их отдельным запросом.
    const named = unique.filter((name) => name !== UNKNOWN_AUTHOR)
    const rows = named.length
      ? (db
          .prepare(
            `SELECT author AS name, count(*) AS totalStories, avg(points) AS avgPoints
          FROM hn_stories
          WHERE author IN (${named.map(() => '?').join(', ')})
          GROUP BY author`,
          )
          .all(...named) as AuthorRow[])
      : []
    const byName = new Map(rows.map((row) => [row.name, row]))
    if (unique.includes(UNKNOWN_AUTHOR)) {
      const row = db
        .prepare(
          `SELECT count(*) AS totalStories, avg(points) AS avgPoints
           FROM hn_stories
           WHERE author IS NULL`,
        )
        .get() as { totalStories: number; avgPoints: number | null }
      byName.set(UNKNOWN_AUTHOR, { name: UNKNOWN_AUTHOR, ...row })
    }
    return names.map((name) => byName.get(name) ?? { name, totalStories: 0, avgPoints: null })
  })
}

/** Агрегаты статей одним запросом через VALUES-join вместо построчных SUM. */
function createArticleAggregatesLoader(): DataLoader<string, ArticleAggregateRow> {
  return new DataLoader(async (ids: readonly string[]) => {
    const db = getDb()
    const unique = [...new Set(ids)]
    const pairs = unique.map((id) => {
      const separator = id.indexOf('::')
      return [id.slice(0, separator), id.slice(separator + 2)] as const
    })
    const rows = pairs.length
      ? (db
          .prepare(
            // Имена колонок для VALUES в SQLite даёт только WITH: «AS t (a, b)» не поддерживается.
            `WITH requested (project, article) AS (VALUES ${pairs.map(() => '(?, ?)').join(', ')})
             SELECT v.project, v.article AS title,
                    sum(v.views) AS viewsTotal, count(*) AS daysTracked
             FROM wiki_pageviews v
             JOIN requested
               ON v.project = requested.project AND v.article = requested.article
             GROUP BY v.project, v.article`,
          )
          .all(...pairs.flat()) as Array<Omit<ArticleAggregateRow, 'id'>>)
      : []
    const byId = new Map(rows.map((row) => [`${row.project}::${row.title}`, row]))
    return unique.map((id) => {
      const row = byId.get(id)
      const separator = id.indexOf('::')
      return {
        id,
        project: id.slice(0, separator),
        title: id.slice(separator + 2),
        viewsTotal: row?.viewsTotal ?? 0,
        daysTracked: row?.daysTracked ?? 0,
      }
    })
  })
}

/**
 * Источники для журнала сборов: страница SourceRun ссылается на Source,
 * лоадер собирает все встреченные source_id в один запрос (без N+1).
 */
function createSourceByIdLoader(): DataLoader<string, SourceOverview | null> {
  return new DataLoader(async (ids: readonly string[]) => {
    const rows = getSourceOverviewsByIds(ids)
    const byId = new Map(rows.map((row) => [row.id, row]))
    return ids.map((id) => byId.get(id) ?? null)
  })
}

/** Контекст запроса: свежие DataLoader — батчинг и дедупликация в пределах запроса. */
/** Токен BI из заголовков запроса: Authorization: Bearer … или X-BI-Token. */
function biTokenFromHeaders(headers?: {
  authorization?: string | string[]
  'x-bi-token'?: string | string[]
}): string | null {
  const rawAuth = headers?.authorization
  const auth = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth
  if (typeof auth === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim())
    if (match?.[1] != null && match[1].trim().length > 0) {
      return match[1].trim()
    }
  }
  const rawToken = headers?.['x-bi-token']
  const token = Array.isArray(rawToken) ? rawToken[0] : rawToken
  return typeof token === 'string' && token.trim().length > 0 ? token.trim() : null
}

export function createContext(request?: {
  headers?: { authorization?: string | string[]; 'x-bi-token'?: string | string[] }
}): AppContext {
  return {
    loaders: {
      weatherStats: createWeatherStatsLoader(),
      authorTotals: createAuthorTotalsLoader(),
      articleAggregates: createArticleAggregatesLoader(),
      sourceById: createSourceByIdLoader(),
    },
    biToken: biTokenFromHeaders(request?.headers),
  }
}
