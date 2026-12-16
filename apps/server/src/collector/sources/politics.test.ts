import { describe, expect, it } from 'vitest'

import { pageToRows, pageUrl, type PetitionPage } from './politics.js'

const PAGE: PetitionPage = {
  data: [
    {
      id: 700143,
      attributes: {
        action: 'Call a General Election',
        state: 'closed',
        signature_count: 3084710,
        created_at: '2024-10-31T09:43:44.666Z',
        updated_at: '2026-11-23T17:45:58.343Z',
      },
    },
    {
      id: 700500,
      attributes: { action: 'Без даты создания', created_at: null },
    },
  ],
}

describe('коллектор политики: страница петиций', () => {
  it('петиции с датой создания становятся строками, другие пропускаются', () => {
    const rows = pageToRows(PAGE)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      id: '700143',
      title: 'Call a General Election',
      signatures: 3084710,
      state: 'closed',
      createdAt: '2024-10-31T09:43:44.666Z',
    })
  })

  it('адрес страницы собирается из списка, номера и размера', () => {
    expect(pageUrl('https://petition.parliament.uk/petitions.json', 3, 50)).toBe(
      'https://petition.parliament.uk/petitions.json?page=3&pageSize=50',
    )
  })
})
