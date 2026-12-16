import { getDb } from '../../db.js'
import { fetchJson } from '../http.js'
import { collectSunspots } from './sunspots.js'

/**
 * Космическая погода NOAA SWPC (public domain). Ряды поставщика:
 *  - Kp трёхчасовой — продукт noaa-planetary-k-index (раньше ряд жил в
 *    json/planetary_k_index_3h.json, адрес выведен из эксплуатации);
 *  - Kp минутный — json/planetary_k_index_1m.json (свежие ~6 часов);
 *  - скорость солнечного ветра — json/rtsw/rtsw_wind_1m.json (сутки,
 *    строки нескольких спутников, рабочая помечена active: true).
 * Метки времени SWPC отдаёт по UTC без суффикса зоны — храним ISO 8601 UTC.
 */

const KP_3H_URL = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json'
const KP_1M_URL = 'https://services.swpc.noaa.gov/json/planetary_k_index_1m.json'
const SOLAR_WIND_URL = 'https://services.swpc.noaa.gov/json/rtsw/rtsw_wind_1m.json'

/** Серия Kp: трёхчасовой ряд истории и минутный свежий. */
export type KpSeries = '3h' | '1m'

interface Kp3hEntry {
  time_tag: string
  Kp: number | null
  a_running: number | null
  station_count: number | null
}

interface Kp1mEntry {
  time_tag: string
  estimated_kp: number | null
}

interface SolarWindEntry {
  time_tag: string
  active: boolean
  source: string
  proton_speed: number | null
}

export interface KpRow {
  series: KpSeries
  observedAt: string
  kp: number | null
  aRunning: number | null
  stationCount: number | null
}

export interface SolarWindRow {
  observedAt: string
  speed: number | null
}

/** '2026-12-08T13:57:00' (UTC без зоны) → '2026-12-08T13:57:00.000Z'; битая метка — null. */
export function parseUtcIso(timeTag: string): string | null {
  const suffix = timeTag.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(timeTag) ? '' : 'Z'
  const parsed = new Date(`${timeTag}${suffix}`)
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

function kpRow(
  series: KpSeries,
  timeTag: string,
  kp: number | null,
  aRunning: number | null,
  stationCount: number | null,
): KpRow | null {
  const observedAt = parseUtcIso(timeTag)
  if (observedAt === null || kp === null) {
    return null
  }
  return { series, observedAt, kp, aRunning, stationCount }
}

/** Трёхчасовой Kp: значение, бегущий индекс A и число станций. */
export function buildKp3hRows(entries: Kp3hEntry[]): KpRow[] {
  const rows: KpRow[] = []
  for (const entry of entries) {
    const row = kpRow(
      '3h',
      entry.time_tag,
      entry.Kp ?? null,
      entry.a_running ?? null,
      entry.station_count ?? null,
    )
    if (row) {
      rows.push(row)
    }
  }
  return rows
}

/** Минутный Kp: оценка estimated_kp; у минутного ряда нет A и числа станций. */
export function buildKp1mRows(entries: Kp1mEntry[]): KpRow[] {
  const rows: KpRow[] = []
  for (const entry of entries) {
    const row = kpRow('1m', entry.time_tag, entry.estimated_kp ?? null, null, null)
    if (row) {
      rows.push(row)
    }
  }
  return rows
}

/**
 * Скорость солнечного ветра: в файле по каждой метке идут строки нескольких
 * спутников, храним только рабочую (active: true) — одна метка = одна запись.
 * Замеры без скорости (пропуски телеметрии) — норма, строки не хранятся.
 */
export function buildSolarWindRows(entries: SolarWindEntry[]): SolarWindRow[] {
  const rows: SolarWindRow[] = []
  for (const entry of entries) {
    if (!entry.active) {
      continue
    }
    const observedAt = parseUtcIso(entry.time_tag)
    if (observedAt === null || entry.proton_speed === null) {
      continue
    }
    rows.push({ observedAt, speed: entry.proton_speed })
  }
  return rows
}

/**
 * Космическая погода: три небольших файла целиком за прогон, поэтому свежего
 * окна не нужно (см. SPACE_WEATHER). Пересчитанные значения заменяют прежние
 * через upsert по ключу ряда, как у землетрясений. Туда же — суточный ряд
 * солнечных пятен SILSO (76 тыс. строк одним файлом; файл запрашивается не
 * чаще раза в сутки — см. SUNSPOTS).
 */
export async function collectSpaceWeather(): Promise<{ inserted: number; updated: number }> {
  const db = getDb()
  const countSql =
    'SELECT (SELECT count(*) FROM kp_index) + (SELECT count(*) FROM solar_wind) + (SELECT count(*) FROM sunspot_number) AS c'
  const countBefore = (db.prepare(countSql).get() as { c: number }).c
  const upsertKp = db.prepare(`
    INSERT INTO kp_index (series, observed_at, kp, a_running, station_count)
    VALUES (@series, @observedAt, @kp, @aRunning, @stationCount)
    ON CONFLICT (series, observed_at) DO UPDATE SET
      kp = excluded.kp,
      a_running = excluded.a_running,
      station_count = excluded.station_count
  `)
  const upsertSpeed = db.prepare(`
    INSERT INTO solar_wind (observed_at, speed)
    VALUES (@observedAt, @speed)
    ON CONFLICT (observed_at) DO UPDATE SET
      speed = excluded.speed
  `)
  const writeChunk = db.transaction((kp: KpRow[], wind: SolarWindRow[]) => {
    for (const row of kp) {
      upsertKp.run(row)
    }
    for (const row of wind) {
      upsertSpeed.run(row)
    }
  })

  const [kp3h, kp1m, wind] = await Promise.all([
    fetchJson<Kp3hEntry[]>(KP_3H_URL),
    fetchJson<Kp1mEntry[]>(KP_1M_URL),
    fetchJson<SolarWindEntry[]>(SOLAR_WIND_URL),
  ])
  const kpRows = [...buildKp3hRows(kp3h), ...buildKp1mRows(kp1m)]
  const windRows = buildSolarWindRows(wind)
  writeChunk(kpRows, windRows)
  const sunspots = await collectSunspots()
  const processed = kpRows.length + windRows.length + sunspots.inserted + sunspots.updated

  const countAfter = (db.prepare(countSql).get() as { c: number }).c
  const inserted = countAfter - countBefore
  return { inserted, updated: processed - inserted }
}
