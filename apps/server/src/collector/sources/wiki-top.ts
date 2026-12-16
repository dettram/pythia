import { getDb } from '../../db.js'
import { WIKI_TOP } from '../config.js'
import { fetchJson, HttpNotFoundError } from '../http.js'
import type { CollectOptions } from '../cadence.js'
import { loadHistoryChunks, pause } from './history.js'

interface TopPageviewsResponse {
  items: Array<{
    articles: Array<{
      article: string
      views: number
      rank: number
    }>
  }>
}

export interface WikiTopRow {
  date: string
  project: string
  article: string
  rank: number
  views: number
}

const API = 'https://wikimedia.org/api/rest_v1/metrics/pageviews/top'

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/** Сутки в формате YYYY-MM-DD — как ключ дня в адресе «top per day». */
export function wikiTopDay(date: Date): string {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
}

/** Статьи одного дня → строки с местом в топе; проект и день — как в таблице. */
export function buildWikiTopRows(
  date: string,
  project: string,
  payload: TopPageviewsResponse,
): WikiTopRow[] {
  const articles = payload.items[0]?.articles ?? []
  return articles.map((entry) => ({
    date,
    project,
    article: entry.article,
    rank: entry.rank,
    views: entry.views,
  }))
}

/**
 * Топ-статьи Википедии за сутки («top per day», en.wikipedia): один запрос
 * закрывает один день, до 1000 статей с местом в топе. Прогон лёгкий:
 * свежее окно — последние freshDays суток, дальше дозагрузка истории
 * месячными кусками (по запросу на день) назад от минимальной даты
 * в таблице до 2026-01-01, не больше historyChunksPerRun кусков за прогон.
 * Минимум перечитывается из базы после каждого куска: перезапущенный процесс
 * продолжает с фактического минимума. День минимума перекрывается — строки
 * дня заменяются upsert-ом по (project, article, date). 404 на отдельный день
 * — день ещё не посчитан: норма, а не отказ.
 */
export async function collectWikiTop(
  options: CollectOptions = {},
): Promise<{ inserted: number; updated: number }> {
  const db = getDb()
  const countBefore = (
    db.prepare('SELECT count(*) AS c FROM wiki_top_articles').get() as { c: number }
  ).c
  const upsert = db.prepare(`
    INSERT INTO wiki_top_articles (date, project, article, rank, views)
    VALUES (@date, @project, @article, @rank, @views)
    ON CONFLICT (project, article, date) DO UPDATE SET
      rank = excluded.rank,
      views = excluded.views
  `)
  const writeDay = db.transaction((rows: WikiTopRow[]) => {
    for (const row of rows) {
      upsert.run(row)
    }
  })

  const loadDay = async (isoDate: string): Promise<number> => {
    const [year, month, day] = isoDate.split('-')
    const url = `${API}/${WIKI_TOP.project}/all-access/${year}/${month}/${day}`
    let payload: TopPageviewsResponse
    try {
      payload = await fetchJson<TopPageviewsResponse>(url)
    } catch (error) {
      if (error instanceof HttpNotFoundError) {
        return 0 // день ещё не посчитан — норма
      }
      throw error
    }
    const rows = buildWikiTopRows(isoDate, WIKI_TOP.project, payload)
    writeDay(rows)
    return rows.length
  }

  const loadDayRange = async (start: string, end: string): Promise<number> => {
    const startMs = Date.parse(`${start}T00:00:00Z`)
    const endMs = Date.parse(`${end}T00:00:00Z`)
    let processed = 0
    for (let ms = endMs; ms >= startMs; ms -= 86_400_000) {
      processed += await loadDay(new Date(ms).toISOString().slice(0, 10))
      if (ms - 86_400_000 >= startMs) {
        await pause(WIKI_TOP.requestPauseMs)
      }
    }
    return processed
  }

  let processed = 0
  const freshDays = options.days ?? WIKI_TOP.freshDays
  for (let daysAgo = 1; daysAgo <= freshDays; daysAgo++) {
    processed += await loadDay(wikiTopDay(new Date(Date.now() - daysAgo * 86_400_000)))
    if (daysAgo < freshDays) {
      await pause(WIKI_TOP.requestPauseMs)
    }
  }

  // Строки кусков уже учтены в processed внутри loadDayRange; возвращённое
  // число кусков к счётчику строк не прибавляется.
  await loadHistoryChunks({
    chunksPerRun: WIKI_TOP.historyChunksPerRun,
    pauseMs: WIKI_TOP.requestPauseMs,
    targetDate: WIKI_TOP.startDate,
    chunkDays: WIKI_TOP.chunkDays,
    minDate: () =>
      (db.prepare('SELECT min(date) AS v FROM wiki_top_articles').get() as { v: string | null }).v,
    loadChunk: async (chunk) => {
      processed += await loadDayRange(chunk.start, chunk.end)
    },
  })

  const countAfter = (
    db.prepare('SELECT count(*) AS c FROM wiki_top_articles').get() as { c: number }
  ).c
  const inserted = countAfter - countBefore
  return { inserted, updated: processed - inserted }
}
