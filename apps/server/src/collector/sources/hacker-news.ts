import { getDb } from '../../db.js'
import { HACKER_NEWS } from '../config.js'
import { fetchJson } from '../http.js'
import type { CollectOptions } from '../cadence.js'
import { loadHistoryChunks, pause } from './history.js'

interface HnSearchResponse {
  hits: Array<{
    objectID: string
    created_at: string | null
    title: string | null
    url: string | null
    author: string | null
    points: number | null
    num_comments: number | null
  }>
  nbPages: number
}

const API = 'https://hn.algolia.com/api/v1/search_by_date'
const DAY_MS = 86_400_000

/** Фильтр окна по времени создания: created_at_i в секундах, [start, end). */
export function hnWindowFilter(startMs: number, endMs: number): string {
  return `created_at_i>${Math.floor(startMs / 1000)},created_at_i<${Math.floor(endMs / 1000)}`
}

/**
 * Окно истории для дозагрузки: [start, end) в миллисекундах, где end — сутки
 * после даты end куска. День минимума перекрывается целиком: истории дня
 * заменяются upsert-ом по id, дыра между кусками не образуется.
 */
export function historyWindowMs(chunk: { start: string; end: string }): {
  startMs: number
  endMs: number
} {
  const startMs = Date.parse(`${chunk.start.slice(0, 10)}T00:00:00Z`)
  const endMs = Date.parse(`${chunk.end.slice(0, 10)}T00:00:00Z`) + DAY_MS
  return { startMs, endMs }
}

/** Минимальное окно деления: мельче часа окно не режется — история не такая плотная. */
const MIN_WINDOW_MS = 60 * 60 * 1000

/**
 * Лента Hacker News через поиск Algolia по дате.
 *
 * Algolia отдаёт максимум 1000 результатов на запрос и не отдаёт страницы
 * глубже первой тысячи (nbPages = 1 при 1000 на страницу), поэтому сбор идёт
 * окнами по датам, а окно, в которое история не влезает целиком, делится
 * пополам до размеров меньше страницы. Плановый прогон — свежий хвост
 * (последние freshDays суток, окна по суткам), дозагрузка — куски
 * по historyChunkDays суток назад от минимальной даты в таблице
 * до 2025-01-01, не больше historyChunksPerRun кусков за прогон. Минимум
 * перечитывается из базы после каждого куска: перезапущенный процесс
 * продолжает с фактического минимума. Между любыми запросами пауза
 * не меньше секунды.
 */
export async function collectHackerNews(
  options: CollectOptions = {},
): Promise<{ inserted: number; updated: number }> {
  const db = getDb()
  const countBefore = (db.prepare('SELECT count(*) AS c FROM hn_stories').get() as { c: number }).c
  const upsert = db.prepare(`
    INSERT INTO hn_stories (id, title, author, url, points, comments, created_at, upserted_at)
    VALUES (@id, @title, @author, @url, @points, @comments, @createdAt, @upsertedAt)
    ON CONFLICT (id) DO UPDATE SET
      title = excluded.title,
      author = excluded.author,
      url = excluded.url,
      points = excluded.points,
      comments = excluded.comments,
      created_at = excluded.created_at,
      upserted_at = excluded.upserted_at
  `)
  const writeHits = db.transaction((hits: HnSearchResponse['hits']) => {
    for (const hit of hits) {
      upsert.run({
        id: Number(hit.objectID),
        title: hit.title ?? '(без заголовка)',
        author: hit.author,
        url: hit.url,
        points: hit.points,
        comments: hit.num_comments,
        createdAt: hit.created_at,
        upsertedAt: new Date().toISOString(),
      })
    }
  })

  const fetchPage = async (startMs: number, endMs: number): Promise<HnSearchResponse> => {
    const url = new URL(API)
    url.searchParams.set('tags', 'story')
    url.searchParams.set('hitsPerPage', String(HACKER_NEWS.historyHitsPerPage))
    url.searchParams.set('page', '0')
    url.searchParams.set('numericFilters', hnWindowFilter(startMs, endMs))
    return fetchJson<HnSearchResponse>(url.toString())
  }

  /**
   * Окно [start, end) → истории. Страница меньше окна — истории все;
   * страница полная — окно делится пополам, половины собираются от новых
   * к старым. Порядок — защита от дыр: после остановки посреди окна всё
   * недописанное всегда старше минимума таблицы, и его накроют следующие
   * куски дозагрузки; новее минимума дыр не остаётся.
   */
  const loadRange = async (startMs: number, endMs: number): Promise<number> => {
    const payload = await fetchPage(startMs, endMs)
    if (payload.hits.length > 0) {
      writeHits(payload.hits)
    }
    let loaded = payload.hits.length
    if (payload.hits.length < HACKER_NEWS.historyHitsPerPage || endMs - startMs <= MIN_WINDOW_MS) {
      return loaded
    }
    const midMs = startMs + Math.floor((endMs - startMs) / 2)
    await pause(HACKER_NEWS.requestPauseMs)
    loaded += await loadRange(midMs, endMs)
    await pause(HACKER_NEWS.requestPauseMs)
    loaded += await loadRange(startMs, midMs)
    return loaded
  }

  let processed = 0
  const now = Date.now()
  const days = options.days ?? HACKER_NEWS.days
  for (let daysAgo = 0; daysAgo < days; daysAgo++) {
    const windowEnd = now - daysAgo * DAY_MS
    const windowStart = windowEnd - DAY_MS
    processed += await loadRange(windowStart, windowEnd)
  }

  // Строки кусков уже учтены в processed внутри loadRange; возвращённое число
  // кусков к счётчику строк не прибавляется.
  await loadHistoryChunks({
    chunksPerRun: HACKER_NEWS.historyChunksPerRun,
    pauseMs: HACKER_NEWS.requestPauseMs,
    targetDate: HACKER_NEWS.startDate,
    chunkDays: HACKER_NEWS.historyChunkDays,
    minDate: () =>
      (db.prepare('SELECT min(created_at) AS v FROM hn_stories').get() as { v: string | null }).v,
    loadChunk: async (chunk) => {
      const { startMs, endMs } = historyWindowMs(chunk)
      processed += await loadRange(startMs, endMs)
    },
  })

  const countAfter = (db.prepare('SELECT count(*) AS c FROM hn_stories').get() as { c: number }).c
  const inserted = countAfter - countBefore
  return { inserted, updated: processed - inserted }
}
