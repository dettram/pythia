import { describe, expect, it } from 'vitest'

import { historyWindowMs, hnWindowFilter } from './hacker-news.js'

describe('окно поиска Hacker News', () => {
  it('фильтр окна — created_at_i в секундах: [start, end)', () => {
    const startMs = Date.parse('2026-12-07T00:00:00Z')
    const endMs = Date.parse('2026-12-08T00:00:00Z')
    expect(hnWindowFilter(startMs, endMs)).toBe('created_at_i>1796601600,created_at_i<1796688000')
  })

  it('доли секунды уходят вниз: окно не теряет пограничную историю', () => {
    const startMs = Date.parse('2026-12-07T00:00:00.500Z')
    const endMs = Date.parse('2026-12-08T12:30:59.750Z')
    expect(hnWindowFilter(startMs, endMs)).toBe('created_at_i>1796601600,created_at_i<1796733059')
  })
})

describe('окно куска дозагрузки (historyWindowMs)', () => {
  it('конец куска — день минимума включительно: сутки после даты end', () => {
    const { startMs, endMs } = historyWindowMs({ start: '2025-06-01', end: '2025-06-04' })
    expect(startMs).toBe(Date.parse('2025-06-01T00:00:00Z'))
    expect(endMs).toBe(Date.parse('2025-06-05T00:00:00Z'))
  })

  it('дата-время в конце куска срезается до дня (минимум hn_stories)', () => {
    const { endMs } = historyWindowMs({ start: '2025-06-01', end: '2025-06-04T09:30:00Z' })
    expect(endMs).toBe(Date.parse('2025-06-05T00:00:00Z'))
  })
})
