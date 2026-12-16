import { getDb } from '../../db.js'
import { PAGEVIEWS } from '../config.js'
import { fetchJson, HttpNotFoundError } from '../http.js'

interface PageviewsResponse {
  items: Array<{
    articles: Array<{
      article: string
      views: number
    }>
  }>
}

const API = 'https://wikimedia.org/api/rest_v1/metrics/pageviews/top'

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export async function collectPageviews(): Promise<{ inserted: number; updated: number }> {
  const db = getDb()
  const countBefore = (
    db.prepare('SELECT count(*) AS c FROM wiki_pageviews').get() as { c: number }
  ).c
  const upsert = db.prepare(`
    INSERT INTO wiki_pageviews (project, article, date, views)
    VALUES (@project, @article, @date, @views)
    ON CONFLICT (project, article, date) DO UPDATE SET
      views = excluded.views
  `)

  let processed = 0
  for (const project of PAGEVIEWS.projects) {
    for (let daysAgo = 1; daysAgo <= PAGEVIEWS.days; daysAgo++) {
      const day = new Date(Date.now() - daysAgo * 86_400_000)
      const year = String(day.getUTCFullYear())
      const month = pad2(day.getUTCMonth() + 1)
      const date = pad2(day.getUTCDate())
      const isoDate = `${year}-${month}-${date}`
      const url = `${API}/${project}/all-access/${year}/${month}/${date}`
      let payload: PageviewsResponse
      try {
        payload = await fetchJson<PageviewsResponse>(url)
      } catch (error) {
        if (error instanceof HttpNotFoundError) {
          continue // день ещё не посчитан — норма
        }
        throw error
      }
      const articles = payload.items[0]?.articles ?? []
      const writeDay = db.transaction(() => {
        for (const entry of articles) {
          upsert.run({ project, article: entry.article, date: isoDate, views: entry.views })
        }
      })
      writeDay()
      processed += articles.length
    }
  }

  const countAfter = (db.prepare('SELECT count(*) AS c FROM wiki_pageviews').get() as { c: number })
    .c
  const inserted = countAfter - countBefore
  return { inserted, updated: processed - inserted }
}
