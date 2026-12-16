/**
 * Окно дневного ряда HN (16.12.2026): верхняя граница — конец сегодняшнего
 * дня UTC, как у окна oracle (`lastDays`). Будущая метка (сид, битые часы
 * источника) в тренд не идёт — сумма по дням совпадает со счётом окна.
 * База — временный файл: db.ts читает PYTHIA_DB_PATH при первом импорте.
 */

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

process.env.PYTHIA_DB_PATH = join(mkdtempSync(join(tmpdir(), 'pythia-hn-')), 'test.db')

const { getDb } = await import('../../db.js')
const { dayWindowEnd, dayWindowStart, hnStoriesByDay } = await import('./resolvers.js')

const NOW = Date.parse('2026-12-16T14:38:00.000Z')

describe('hnStoriesByDay: окно по дням UTC', () => {
  it('будущая метка не попадает в тренд — границы окна как у движка', () => {
    const db = getDb()
    const insert = db.prepare(
      'INSERT INTO hn_stories (id, title, author, url, points, comments, created_at, upserted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    const at = '2026-12-16T14:38:00.000Z'
    insert.run(1, 'сегодня', 'a', null, 10, 2, '2026-12-16T10:00:00.000Z', at)
    insert.run(2, 'на границе окна', 'a', null, 10, 2, '2026-12-10T00:00:00Z', at)
    insert.run(3, 'до окна', 'a', null, 10, 2, '2026-12-09T23:59:59Z', at)
    insert.run(4, 'завтра', 'a', null, 10, 2, '2026-12-17T00:38:00.000Z', at)
    expect(hnStoriesByDay(NOW, 7)).toEqual([
      { day: '2026-12-10', stories: 1 },
      { day: '2026-12-16', stories: 1 },
    ])
    expect(dayWindowStart(NOW, 7)).toBe('2026-12-10T00:00:00Z')
    expect(dayWindowEnd(NOW)).toBe('2026-12-16~')
  })
})
