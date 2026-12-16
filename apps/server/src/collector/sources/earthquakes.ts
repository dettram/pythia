import { getDb } from '../../db.js'
import { EARTHQUAKES } from '../config.js'
import { fetchJson } from '../http.js'
import type { CollectOptions } from '../cadence.js'
import { loadHistoryChunks, pause } from './history.js'

const DAY_MS = 86_400_000

interface QuakeResponse {
  features: Array<{
    id: string
    properties: {
      mag: number | null
      place: string | null
      time: number | null
      updated: number | null
      tsunami: number | null
      sig: number | null
      url: string | null
    }
    /** GeoJSON-геометрия: coordinates = [долгота, широта, глубина в км]. */
    geometry: {
      coordinates: Array<number | null> | null
    } | null
  }>
}

export interface QuakeRow {
  id: string
  mag: number | null
  place: string | null
  time: string | null
  updated: string | null
  tsunami: boolean
  sig: number | null
  url: string | null
  depth: number | null
  latitude: number | null
  longitude: number | null
}

function toIso(ms: number | null): string | null {
  return typeof ms === 'number' ? new Date(ms).toISOString() : null
}

/** GeoJSON coordinates: [longitude, latitude, depth] — каждое значение может отсутствовать. */
function coordinate(
  coordinates: Array<number | null> | null | undefined,
  index: number,
): number | null {
  const value = coordinates?.[index]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** GeoJSON-ответ USGS → строки: время из миллисекунд в ISO 8601, tsunami — флаг. */
export function buildQuakeRows(payload: QuakeResponse): QuakeRow[] {
  return payload.features.map((feature) => ({
    id: feature.id,
    mag: feature.properties.mag ?? null,
    place: feature.properties.place ?? null,
    time: toIso(feature.properties.time),
    updated: toIso(feature.properties.updated),
    tsunami: (feature.properties.tsunami ?? 0) !== 0,
    sig: feature.properties.sig ?? null,
    url: feature.properties.url ?? null,
    depth: coordinate(feature.geometry?.coordinates, 2),
    latitude: coordinate(feature.geometry?.coordinates, 1),
    longitude: coordinate(feature.geometry?.coordinates, 0),
  }))
}

/**
 * Окна для fdsnws starttime/endtime: последние days суток кусками по chunkDays,
 * включая текущие. Границы — даты YYYY-MM-DD UTC, и USGS понимает дату окончания
 * как начало этих суток: endtime=2026-12-08 не возвращает ничего после 00:00 8 дек
 * (проверено 08.12). Поэтому конец окна — завтрашняя дата: с сегодняшней в конце
 * текущие сутки не попадали в сбор — «сегодня — 0 землетрясений» при живом сборе.
 * Перекрытие на стыках безвредно, upsert идёт по id события.
 */
export function quakeWindows(now: Date, days: number, chunkDays: number): Array<[string, string]> {
  const toIsoDate = (date: Date): string => date.toISOString().slice(0, 10)
  const windows: Array<[string, string]> = []
  const endMs = now.getTime() + DAY_MS
  let cursor = endMs - days * DAY_MS
  while (cursor < endMs) {
    const chunkEnd = Math.min(cursor + chunkDays * DAY_MS, endMs)
    windows.push([toIsoDate(new Date(cursor)), toIsoDate(new Date(chunkEnd))])
    cursor = chunkEnd
  }
  return windows
}

/**
 * Скользящее окно USGS: события mag≥4.5 за две недели (~сотни строк), дневные
 * порции держат ответы небольшими. Пересмотренные события накрывают старые
 * значения через upsert по id. Плановый прогон передаёт days — свежий хвост.
 *
 * Глубина: каталог с 2000-01-01 (~190 тыс. событий) досыпается годовыми
 * кусками назад от минимального времени в таблице — пик каталога ~10 тыс.
 * событий в год при пределе fdsnws 20 000. За прогон — не больше
 * historyChunksPerRun кусков, продолжение после перезапуска с той же даты.
 * Границы кусков [start, end) совпадают с семантикой fdsnws: дата endtime —
 * начало суток, поэтому куски стыкуются без дыр и без лишних перекрытий.
 */
export async function collectEarthquakes(
  options: CollectOptions = {},
): Promise<{ inserted: number; updated: number }> {
  const db = getDb()
  const countBefore = (db.prepare('SELECT count(*) AS c FROM quake_events').get() as { c: number })
    .c
  const upsert = db.prepare(`
    INSERT INTO quake_events (id, mag, place, time, updated, tsunami, sig, url, depth, latitude, longitude)
    VALUES (@id, @mag, @place, @time, @updated, @tsunami, @sig, @url, @depth, @latitude, @longitude)
    ON CONFLICT (id) DO UPDATE SET
      mag = excluded.mag,
      place = excluded.place,
      time = excluded.time,
      updated = excluded.updated,
      tsunami = excluded.tsunami,
      sig = excluded.sig,
      url = excluded.url,
      depth = excluded.depth,
      latitude = excluded.latitude,
      longitude = excluded.longitude
  `)
  const writeChunk = db.transaction((rows: QuakeRow[]) => {
    for (const row of rows) {
      upsert.run({
        ...row,
        tsunami: row.tsunami ? 1 : 0,
      })
    }
  })
  const loadWindow = async (startTime: string, endTime: string): Promise<number> => {
    const url = new URL('https://earthquake.usgs.gov/fdsnws/event/1/query')
    url.searchParams.set('format', 'geojson')
    url.searchParams.set('starttime', startTime)
    url.searchParams.set('endtime', endTime)
    url.searchParams.set('minmagnitude', String(EARTHQUAKES.minMagnitude))
    const payload = await fetchJson<QuakeResponse>(url.toString())
    const rows = buildQuakeRows(payload)
    writeChunk(rows)
    return rows.length
  }

  let processed = 0
  const days = options.days ?? EARTHQUAKES.days
  const windows = quakeWindows(new Date(), days, EARTHQUAKES.chunkDays)
  for (const [index, [startDate, endDate]] of windows.entries()) {
    if (index > 0) {
      await pause(EARTHQUAKES.requestPauseMs)
    }
    processed += await loadWindow(startDate, endDate)
  }

  // Строки кусков уже учтены в processed внутри loadChunk; возвращённое число
  // кусков к счётчику строк не прибавляется.
  await loadHistoryChunks({
    chunksPerRun: EARTHQUAKES.historyChunksPerRun,
    pauseMs: EARTHQUAKES.requestPauseMs,
    targetDate: EARTHQUAKES.historyStartDate,
    chunkDays: EARTHQUAKES.historyChunkDays,
    minDate: () =>
      (db.prepare('SELECT min(time) AS v FROM quake_events').get() as { v: string | null }).v,
    loadChunk: async (chunk) => {
      processed += await loadWindow(chunk.start, chunk.end)
    },
  })

  const countAfter = (db.prepare('SELECT count(*) AS c FROM quake_events').get() as { c: number }).c
  const inserted = countAfter - countBefore
  return { inserted, updated: processed - inserted }
}
