import { getDb } from '../../db.js'
import { CARBON } from '../config.js'
import { fetchJson } from '../http.js'
import type { CollectOptions } from '../cadence.js'
import { loadHistoryChunks, pause } from './history.js'

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000

interface IntensityResponse {
  data: Array<{
    from: string
    to: string
    intensity: {
      forecast: number | null
      actual: number | null
      index: string | null
    }
  }>
}

interface GenerationResponse {
  data: Array<{
    from: string
    to: string
    generationmix: Array<{ fuel: string; perc: number | null }>
  }>
}

export interface CarbonIntervalRow {
  intervalFrom: string
  intervalTo: string
  forecast: number | null
  actual: number | null
  indexName: string | null
}

export interface CarbonGenerationRow {
  intervalFrom: string
  fuel: string
  perc: number | null
}

/** Полосы интенсивности: прогноз и факт, категория — строка ('low', 'moderate'…). */
export function buildIntervalRows(payload: IntensityResponse): CarbonIntervalRow[] {
  return payload.data.map((entry) => ({
    intervalFrom: entry.from,
    intervalTo: entry.to,
    forecast: entry.intensity.forecast ?? null,
    actual: entry.intensity.actual ?? null,
    indexName: entry.intensity.index ?? null,
  }))
}

/** Состав генерации разворачивается в строку на вид топлива интервала. */
export function buildGenerationRows(payload: GenerationResponse): CarbonGenerationRow[] {
  const rows: CarbonGenerationRow[] = []
  for (const entry of payload.data) {
    for (const mix of entry.generationmix) {
      rows.push({ intervalFrom: entry.from, fuel: mix.fuel, perc: mix.perc ?? null })
    }
  }
  return rows
}

/** '2026-12-08T06:30:41Z' → '2026-12-08T06:00Z' — формат пути Carbon API. */
export function toInstant(date: Date): string {
  const floored = new Date(Math.floor(date.getTime() / HOUR_MS) * HOUR_MS)
  const iso = floored.toISOString()
  return `${iso.slice(0, 13)}:${iso.slice(14, 16)}Z`
}

/** Инстанты режутся на куски — ответы Carbon API остаются небольшими. */
export function instantChunks(start: Date, end: Date, chunkDays: number): Array<[string, string]> {
  const chunks: Array<[string, string]> = []
  let cursor = Math.floor(start.getTime() / HOUR_MS) * HOUR_MS
  const finish = Math.floor(end.getTime() / HOUR_MS) * HOUR_MS
  while (cursor < finish) {
    const chunkEnd = Math.min(cursor + chunkDays * DAY_MS, finish)
    chunks.push([toInstant(new Date(cursor)), toInstant(new Date(chunkEnd))])
    cursor = chunkEnd
  }
  return chunks
}

/**
 * Углеродоёмкость Британии: последние сутки-две — факт, дальше — прогноз,
 * вместе с составом генерации по видам топлива. Фактические значения
 * дозаписываются поверх прогноза через upsert по interval_from
 * (событийная честность, как у погоды). Плановый прогон передаёт days —
 * свежий хвост факта, прогноз и так берётся на forecastHours вперёд.
 *
 * Глубина факта: получасовой ряд с 2019-01-01 (~140 тыс. интервалов)
 * досыпается месячными дневными кусками назад от минимального интервала в
 * таблице, не больше historyChunksPerRun за прогон. Состав генерации в
 * глубину не досыпается: счётчик источника считается по цели ~140 тыс.
 * Между запросами пауза — предел NESO пять запросов в секунду.
 */
export async function collectCarbon(
  options: CollectOptions = {},
): Promise<{ inserted: number; updated: number }> {
  const db = getDb()
  const before = (
    db
      .prepare(
        'SELECT (SELECT count(*) FROM carbon_intervals) + (SELECT count(*) FROM carbon_generation) AS c',
      )
      .get() as { c: number }
  ).c
  const upsertInterval = db.prepare(`
    INSERT INTO carbon_intervals (interval_from, interval_to, forecast, actual, index_name)
    VALUES (@intervalFrom, @intervalTo, @forecast, @actual, @indexName)
    ON CONFLICT (interval_from) DO UPDATE SET
      interval_to = excluded.interval_to,
      forecast = excluded.forecast,
      actual = excluded.actual,
      index_name = excluded.index_name
  `)
  const upsertGeneration = db.prepare(`
    INSERT INTO carbon_generation (interval_from, fuel, perc)
    VALUES (@intervalFrom, @fuel, @perc)
    ON CONFLICT (interval_from, fuel) DO UPDATE SET
      perc = excluded.perc
  `)
  const writeIntervals = db.transaction((rows: CarbonIntervalRow[]) => {
    for (const row of rows) {
      upsertInterval.run(row)
    }
  })
  const writeGeneration = db.transaction((rows: CarbonGenerationRow[]) => {
    for (const row of rows) {
      upsertGeneration.run(row)
    }
  })

  const now = Date.now()
  const pastDays = options.days ?? CARBON.pastDays
  const windowStart = new Date(now - pastDays * DAY_MS)
  let processed = 0
  const intensityChunks = instantChunks(
    windowStart,
    new Date(now + CARBON.forecastHours * HOUR_MS),
    CARBON.chunkDays,
  )
  for (const [index, [from, to]] of intensityChunks.entries()) {
    if (index > 0) {
      await pause(CARBON.requestPauseMs)
    }
    const payload = await fetchJson<IntensityResponse>(
      `https://api.carbonintensity.org.uk/intensity/${from}/${to}`,
    )
    const rows = buildIntervalRows(payload)
    writeIntervals(rows)
    processed += rows.length
  }
  const generationChunks = instantChunks(windowStart, new Date(now), CARBON.chunkDays)
  for (const [index, [from, to]] of generationChunks.entries()) {
    if (index > 0) {
      await pause(CARBON.requestPauseMs)
    }
    const payload = await fetchJson<GenerationResponse>(
      `https://api.carbonintensity.org.uk/generation/${from}/${to}`,
    )
    const rows = buildGenerationRows(payload)
    writeGeneration(rows)
    processed += rows.length
  }

  // Глубина факта: месячные куски назад от минимального интервала до 2019-01-01.
  // Строки кусков уже учтены в processed внутри loadChunk; возвращённое число
  // кусков к счётчику строк не прибавляется.
  await loadHistoryChunks({
    chunksPerRun: CARBON.historyChunksPerRun,
    pauseMs: CARBON.requestPauseMs,
    targetDate: CARBON.historyStartDate,
    chunkDays: CARBON.historyChunkDays,
    minDate: () =>
      (
        db.prepare('SELECT min(interval_from) AS v FROM carbon_intervals').get() as {
          v: string | null
        }
      ).v,
    loadChunk: async (chunk) => {
      const payload = await fetchJson<IntensityResponse>(
        `https://api.carbonintensity.org.uk/intensity/${chunk.start}T00:00Z/${chunk.end}T00:00Z`,
      )
      const rows = buildIntervalRows(payload)
      writeIntervals(rows)
      processed += rows.length
    },
  })

  const after = (
    db
      .prepare(
        'SELECT (SELECT count(*) FROM carbon_intervals) + (SELECT count(*) FROM carbon_generation) AS c',
      )
      .get() as { c: number }
  ).c
  const inserted = after - before
  return { inserted, updated: processed - inserted }
}
