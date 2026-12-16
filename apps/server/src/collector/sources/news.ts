/**
 * Новости (`src-news`, RSS-лента lenta.ru): элементы с заголовком,
 * категорией и датой публикации. RSS — маленький XML: разбор детерминированным
 * извлечением тегов, без библиотеки-парсера (зависимости проекта не растут).
 * Повторы по guid гасятся upsert'ом — счётчик вставок считается по таблице.
 */

import { getDb } from '../../db.js'
import { NEWS } from '../config.js'

/** Элемент RSS: заголовок, ссылка, категория, дата, guid. */
export interface NewsItem {
  guid: string
  title: string
  link: string
  category: string | null
  publishedAt: string
}

/** Сырой текст тега: CDATA снимается, сущности XML разворачиваются. */
export function tagText(itemXml: string, tag: string): string | null {
  const match = itemXml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'u'))
  if (match == null) {
    return null
  }
  const text = match[1] ?? ''
  const cdata = text.match(/^<!\[CDATA\[([\s\S]*)\]\]>$/u)
  const raw = (cdata != null ? (cdata[1] ?? text) : text).trim()
  return raw
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&')
}

/** RFC-822 дата («Wed, 16 Dec 2026 11:10:31 +0300») → ISO UTC; null — не дата. */
export function rssDateToIso(value: string | null): string | null {
  if (value == null) {
    return null
  }
  const time = Date.parse(value)
  return Number.isNaN(time) ? null : new Date(time).toISOString()
}

/** Элементы RSS-канала: разбор `<item>…</item>` без XML-библиотеки. */
export function parseRssItems(xml: string): NewsItem[] {
  const items: NewsItem[] = []
  const itemBlocks = xml.matchAll(/<item[\s\S]*?>([\s\S]*?)<\/item>/gu)
  for (const block of itemBlocks) {
    const body = block[1] ?? ''
    const title = tagText(body, 'title')
    const guid = tagText(body, 'guid') ?? tagText(body, 'link')
    const publishedAt = rssDateToIso(tagText(body, 'pubDate'))
    if (title == null || title.length === 0 || guid == null || publishedAt == null) {
      continue
    }
    items.push({
      guid,
      title,
      link: tagText(body, 'link') ?? '',
      category: tagText(body, 'category'),
      publishedAt,
    })
  }
  return items
}

const UPSERT = `
  INSERT INTO news_stories (guid, feed, title, link, category, published_at, upserted_at)
  VALUES (@guid, 'lenta', @title, @link, @category, @publishedAt, @upsertedAt)
  ON CONFLICT (guid) DO UPDATE SET
    title = excluded.title,
    category = excluded.category,
    published_at = excluded.published_at,
    upserted_at = excluded.upserted_at
`

/** RSS недоступен через fetchJson (тот ждёт JSON) — загрузка текстом. */
async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: { 'user-agent': 'Pythia/0.1 (lab: client-server GraphQL app)' },
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${url}`)
  }
  return response.text()
}

export interface NewsCollectResult {
  inserted: number
  updated: number
}

/** Прогон сбора: свежая лента целиком, повторы — обновлением. */
export async function collectNews(): Promise<NewsCollectResult> {
  const xml = await fetchText(NEWS.url)
  const items = parseRssItems(xml)
  const db = getDb()
  const countOf = (): number =>
    (db.prepare('SELECT count(*) AS c FROM news_stories').get() as { c: number }).c
  const before = countOf()
  const upsertedAt = new Date().toISOString()
  const upsert = db.prepare(UPSERT)
  const writeAll = db.transaction(() => {
    for (const item of items) {
      upsert.run({
        guid: item.guid,
        title: item.title,
        link: item.link,
        category: item.category,
        publishedAt: item.publishedAt,
        upsertedAt,
      })
    }
  })
  writeAll()
  const inserted = countOf() - before
  return { inserted, updated: items.length - inserted }
}
