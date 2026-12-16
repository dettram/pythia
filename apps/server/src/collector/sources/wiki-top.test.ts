import { describe, expect, it } from 'vitest'

import { buildWikiTopRows, wikiTopDay } from './wiki-top.js'

describe('топ-статьи Википедии за сутки', () => {
  it('wikiTopDay — UTC-день в формате YYYY-MM-DD', () => {
    expect(wikiTopDay(new Date('2026-03-05T23:30:00Z'))).toBe('2026-03-05')
    expect(wikiTopDay(new Date('2026-01-01T00:05:00Z'))).toBe('2026-01-01')
  })

  it('buildWikiTopRows маппит день, проект, место и просмотры', () => {
    const rows = buildWikiTopRows('2026-03-05', 'en.wikipedia', {
      items: [
        {
          articles: [
            { article: 'Main_Page', views: 8_000_000, rank: 1 },
            { article: 'Earthquake', views: 240_000, rank: 2 },
          ],
        },
      ],
    })
    expect(rows).toEqual([
      {
        date: '2026-03-05',
        project: 'en.wikipedia',
        article: 'Main_Page',
        rank: 1,
        views: 8_000_000,
      },
      {
        date: '2026-03-05',
        project: 'en.wikipedia',
        article: 'Earthquake',
        rank: 2,
        views: 240_000,
      },
    ])
  })

  it('день без статей даёт пустой список', () => {
    expect(buildWikiTopRows('2026-03-05', 'en.wikipedia', { items: [] })).toEqual([])
  })
})
