import { getDb } from '../../db.js'
import { airEndDate, AIR_QUALITY } from '../config.js'
import { fetchJson } from '../http.js'
import type { CollectOptions } from '../cadence.js'
import { chunkRanges } from './open-meteo.js'
import { loadHistoryChunks, pause } from './history.js'

interface AirQualityResponse {
  hourly: {
    time: string[]
    pm10: Array<number | null>
    pm2_5: Array<number | null>
    european_aqi: Array<number | null>
  }
}

export interface AirRow {
  location: string
  observedAt: string
  pm10: number | null
  pm25: number | null
  europeanAqi: number | null
}

interface AirLocation {
  name: string
  latitude: number
  longitude: number
  timezone: string
}

function buildUrl(location: AirLocation, startDate: string, endDate: string): string {
  const url = new URL('https://air-quality-api.open-meteo.com/v1/air-quality')
  url.searchParams.set('latitude', String(location.latitude))
  url.searchParams.set('longitude', String(location.longitude))
  url.searchParams.set('start_date', startDate)
  url.searchParams.set('end_date', endDate)
  url.searchParams.set('hourly', AIR_QUALITY.hourly.join(','))
  url.searchParams.set('timezone', location.timezone)
  return url.toString()
}

/** Часовые ряды ответа Open-Meteo AQ → строки; пропуски в значениях — null. */
export function buildAirRows(location: string, payload: AirQualityResponse): AirRow[] {
  const hourly = payload.hourly
  return hourly.time.map((observedAt, index) => ({
    location,
    observedAt,
    pm10: hourly.pm10[index] ?? null,
    pm25: hourly.pm2_5[index] ?? null,
    europeanAqi: hourly.european_aqi[index] ?? null,
  }))
}

/**
 * Качество воздуха шести городов с 2025-01-01: тот же вендор, тот же формат
 * часовых рядов, что у погоды. Один хост отдаёт и историю, и свежие дни,
 * поэтому окно собирается одним циклом; часы стыкуются с погодой
 * по (location, observed_at). Плановый прогон передаёт startDate — свежий
 * хвост вместо всей истории.
 *
 * Дозагрузка глубины — после окна: 90-суточные куски назад от минимальной
 * даты каждого города до 2025-01-01, не больше historyChunksPerRun кусков
 * за прогон (бюджет общий). Минимум у старых городов уже глубже цели —
 * они пропускаются; перезапущенный процесс продолжает с фактического
 * минимума. Конец куска — день минимума включительно: перекрытие безвредно,
 * часы заменяются upsert-ом. Между запросами пауза не меньше секунды.
 */
export async function collectAirQuality(
  options: CollectOptions = {},
): Promise<{ inserted: number; updated: number }> {
  const db = getDb()
  const countBefore = (
    db.prepare('SELECT count(*) AS c FROM air_observations').get() as { c: number }
  ).c
  const upsert = db.prepare(`
    INSERT INTO air_observations (location, observed_at, pm10, pm2_5, european_aqi)
    VALUES (@location, @observedAt, @pm10, @pm25, @europeanAqi)
    ON CONFLICT (location, observed_at) DO UPDATE SET
      pm10 = excluded.pm10,
      pm2_5 = excluded.pm2_5,
      european_aqi = excluded.european_aqi
  `)
  const writeChunk = db.transaction((rows: AirRow[]) => {
    for (const row of rows) {
      upsert.run(row)
    }
  })

  const loadRange = async (location: AirLocation, startDate: string, endDate: string) => {
    const payload = await fetchJson<AirQualityResponse>(buildUrl(location, startDate, endDate))
    const rows = buildAirRows(location.name, payload)
    writeChunk(rows)
    return rows.length
  }

  const minObservedAt = (location: string): string | null =>
    (
      db
        .prepare('SELECT min(observed_at) AS v FROM air_observations WHERE location = ?')
        .get(location) as { v: string | null }
    ).v

  let processed = 0
  let requests = 0
  const startDate = options.startDate ?? AIR_QUALITY.startDate
  for (const location of AIR_QUALITY.locations) {
    for (const [chunkStart, endDate] of chunkRanges(
      startDate,
      airEndDate(),
      AIR_QUALITY.chunkDays,
    )) {
      if (requests > 0) {
        await pause(AIR_QUALITY.historyPauseMs)
      }
      processed += await loadRange(location, chunkStart, endDate)
      requests += 1
    }
  }

  // Строки кусков уже учтены в processed внутри loadChunk; возвращённое число
  // кусков к счётчику строк не прибавляется. Бюджет кусков общий на прогон.
  let budget = AIR_QUALITY.historyChunksPerRun
  for (const location of AIR_QUALITY.locations) {
    if (budget <= 0) {
      break
    }
    const loaded = await loadHistoryChunks({
      chunksPerRun: budget,
      pauseMs: AIR_QUALITY.historyPauseMs,
      targetDate: AIR_QUALITY.startDate,
      chunkDays: AIR_QUALITY.historyChunkDays,
      minDate: () => minObservedAt(location.name),
      loadChunk: async (chunk) => {
        processed += await loadRange(location, chunk.start, chunk.end)
      },
    })
    budget -= loaded
  }

  const countAfter = (
    db.prepare('SELECT count(*) AS c FROM air_observations').get() as { c: number }
  ).c
  const inserted = countAfter - countBefore
  return { inserted, updated: processed - inserted }
}
