import { describe, expect, it } from 'vitest'

import { parseRssItems, rssDateToIso } from './news.js'

const FEED = `<rss><channel>
  <item>
    <title><![CDATA[Сборная выиграла матч с счётом 2:1]]></title>
    <link>https://example.com/news/1</link>
    <guid>https://example.com/news/1</guid>
    <category>Спорт</category>
    <pubDate>Wed, 16 Dec 2026 11:10:31 +0300</pubDate>
  </item>
  <item>
    <title>Курс &amp; рынок: утро</title>
    <link>https://example.com/news/2</link>
    <guid>https://example.com/news/2</guid>
    <category>Экономика</category>
    <pubDate>Wed, 16 Dec 2026 09:05:00 +0300</pubDate>
  </item>
  <item>
    <title>Без даты — не хранится</title>
    <link>https://example.com/news/3</link>
    <guid>https://example.com/news/3</guid>
  </item>
</channel></rss>`

describe('коллектор новостей: разбор RSS', () => {
  it('элементы с заголовком, guid и датой становятся строками', () => {
    const items = parseRssItems(FEED)
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      guid: 'https://example.com/news/1',
      title: 'Сборная выиграла матч с счётом 2:1',
      category: 'Спорт',
      publishedAt: '2026-12-16T08:10:31.000Z',
    })
    // Сущности XML разворачиваются.
    expect(items[1]?.title).toBe('Курс & рынок: утро')
  })

  it('даты RFC-822 переводятся в ISO UTC', () => {
    expect(rssDateToIso('Wed, 16 Dec 2026 11:10:31 +0300')).toBe('2026-12-16T08:10:31.000Z')
    expect(rssDateToIso('не дата')).toBeNull()
    expect(rssDateToIso(null)).toBeNull()
  })
})
