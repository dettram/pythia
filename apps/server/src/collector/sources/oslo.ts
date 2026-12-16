/**
 * Велопрокат Осло (`src-oslo`, GBFS Bysykkel, NLOD 2.0): снимок статусов
 * станций раз в 5 минут, истории у источника нет — хранится только свежий
 * срез. За прогон два запроса: метаданные ленты (`gbfs.json` — список
 * файлов) и статусы (`station_status.json`); GBFS требует заголовок
 * Client-Identifier — у fetchJson его нет, поэтому локальный fetch c
 * повторами (та же семантика, что у http.ts).
 *
 * Велосипеды без зарядки и прочие типы транспорта не делятся: суммарные
 * числа даёт представление `oslo_status_minutes` (minute → сумма велосипедов
 * и свободных парковок по всем станциям), его читают ряды оракула.
 */

import { getDb } from '../../db.js'
import { OSLO } from '../config.js'

interface GbfsEnvelope {
  last_updated?: number
  ttl?: number
  version?: string
  data?: { stations?: GbfsStationStatus[] }
}

/** Файл метаданных GBFS: name → url. */
interface GbfsFeed {
  name: string
  url: string
}

interface GbfsFeeds {
  data?: Record<string, unknown>
}

/** Станция ответа station_status.json (GBFS 2.3). */
export interface GbfsStationStatus {
  station_id: string
  is_installed?: boolean
  is_renting?: boolean
  is_returning?: boolean
  num_bikes_available?: number | null
  num_docks_available?: number | null
}

export interface OsloRow {
  stationId: string
  observedAt: string
  minute: string
  bikes: number | null
  docksFree: number | null
  isRenting: number | null
  isReturning: number | null
}

/**
 * Ответ station_status.json → строки снимка. Момент снимка — время сбора
 * (станции отдают собственные last_reported, снимок фиксируется единым
 * срезом); minute — срез до минут для представления. Станции без идентификатора
 * пропускаются; нули — честные значения, не пропускаются.
 */
export function buildOsloRows(payload: GbfsEnvelope, observedAtIso: string): OsloRow[] {
  const minute = observedAtIso.slice(0, 16)
  const stations = Array.isArray(payload.data?.stations) ? payload.data.stations : []
  const rows: OsloRow[] = []
  for (const station of stations) {
    if (typeof station.station_id !== 'string' || station.station_id.length === 0) {
      continue
    }
    const bikes = station.num_bikes_available
    const docksFree = station.num_docks_available
    rows.push({
      stationId: station.station_id,
      observedAt: observedAtIso,
      minute,
      bikes: typeof bikes === 'number' && Number.isFinite(bikes) ? Math.round(bikes) : null,
      docksFree:
        typeof docksFree === 'number' && Number.isFinite(docksFree) ? Math.round(docksFree) : null,
      isRenting: station.is_renting === true ? 1 : station.is_renting === false ? 0 : null,
      isReturning: station.is_returning === true ? 1 : station.is_returning === false ? 0 : null,
    })
  }
  return rows
}

/**
 * fetch c повторами и заголовком Client-Identifier — семантика http.ts
 * (сетевые ошибки, таймауты, 5xx и 429 — повторяем; 404 и остальные 4xx —
 * сразу наружу). Отдельная копия нужна из-за заголовка: fetchJson его
 * не передаёт, а GBFS без идентификатора клиента отвечает отказом.
 */
async function fetchGbfsJson<T>(url: string, attempts = 3): Promise<T> {
  let lastError: unknown
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, {
        headers: {
          'user-agent': 'Pythia/0.1 (lab: client-server GraphQL app)',
          'client-identifier': OSLO.clientIdentifier,
        },
        signal: AbortSignal.timeout(30_000),
      })
      if (!response.ok) {
        if (response.status >= 500 || response.status === 429) {
          throw new Error(`HTTP ${response.status}: ${url}`)
        }
        const error = new Error(`HTTP ${response.status}: ${url}`)
        error.name = 'PermanentHttpError'
        throw error
      }
      return (await response.json()) as T
    } catch (error) {
      if (error instanceof Error && error.name === 'PermanentHttpError') {
        throw error
      }
      lastError = error
      if (attempt < attempts) {
        await new Promise((resolvePause) => setTimeout(resolvePause, 500 * 2 ** (attempt - 1)))
      }
    }
  }
  throw lastError
}

/**
 * Список файлов ленты: feeds лежат и прямо в data (GBFS ≤ 2.2), и под
 * ключами языков (2.3+: data.nb.feeds) — собираем оба варианта.
 */
function feedsOf(meta: GbfsFeeds): GbfsFeed[] {
  const feeds: GbfsFeed[] = []
  for (const value of Object.values(meta.data ?? {})) {
    if (Array.isArray(value)) {
      feeds.push(...(value as GbfsFeed[]))
      continue
    }
    const group = value as { feeds?: unknown }
    if (Array.isArray(group.feeds)) {
      feeds.push(...(group.feeds as GbfsFeed[]))
    }
  }
  return feeds
}

/** В ленте метаданных есть файл статусов станций? */
export function hasStationStatusFeed(meta: GbfsFeeds): boolean {
  return feedsOf(meta).some((feed) => feed.name === 'station_status')
}

/**
 * Свежий снимок Осло: метаданные (адреса файлов) и статусы станций.
 * Только свежий срез — истории у источника нет; повторный прогон пишет
 * новую метку снимка через upsert по (station_id, observed_at).
 */
export async function collectOslo(): Promise<{ inserted: number; updated: number }> {
  const db = getDb()
  const countBefore = (
    db.prepare('SELECT count(*) AS c FROM oslo_station_status').get() as { c: number }
  ).c

  const meta = await fetchGbfsJson<GbfsFeeds>(OSLO.gbfsUrl)
  if (!hasStationStatusFeed(meta)) {
    throw new Error(`в ленте GBFS нет файла station_status: ${OSLO.gbfsUrl}`)
  }
  const observedAt = new Date().toISOString().slice(0, 19) + 'Z'
  const payload = await fetchGbfsJson<GbfsEnvelope>(OSLO.statusUrl)
  const rows = buildOsloRows(payload, observedAt)

  const upsert = db.prepare(`
    INSERT INTO oslo_station_status (station_id, observed_at, minute, bikes, docks_free, is_renting, is_returning)
    VALUES (@stationId, @observedAt, @minute, @bikes, @docksFree, @isRenting, @isReturning)
    ON CONFLICT (station_id, observed_at) DO UPDATE SET
      minute = excluded.minute,
      bikes = excluded.bikes,
      docks_free = excluded.docks_free,
      is_renting = excluded.is_renting,
      is_returning = excluded.is_returning
  `)
  const writeChunk = db.transaction((chunk: OsloRow[]) => {
    for (const row of chunk) {
      upsert.run(row)
    }
  })
  writeChunk(rows)

  const countAfter = (
    db.prepare('SELECT count(*) AS c FROM oslo_station_status').get() as { c: number }
  ).c
  const inserted = countAfter - countBefore
  return { inserted, updated: rows.length - inserted }
}
