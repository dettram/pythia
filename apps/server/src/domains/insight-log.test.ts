import { describe, expect, it } from 'vitest'

import {
  archiveDay,
  filterInsightsBySource,
  insightLogRowId,
  type InsightLogRow,
} from './insight-log.js'
import type { InsightBase } from './insight.js'

function insight(id: string): InsightBase {
  return {
    id,
    kind: 'fact',
    title: id,
    detail: '',
    significance: 0.5,
    observedAt: null,
    refId: null,
    refLabel: null,
  }
}

describe('день архива', () => {
  it('сегодня — 0 дней назад', () => {
    expect(archiveDay(Date.UTC(2026, 11, 8, 23, 30), 0)).toBe('2026-12-08')
  })

  it('вчера, семь и четырнадцать дней назад', () => {
    const now = Date.UTC(2026, 11, 8, 12, 0)
    expect(archiveDay(now, 1)).toBe('2026-12-07')
    expect(archiveDay(now, 7)).toBe('2026-12-01')
    expect(archiveDay(now, 14)).toBe('2026-11-24')
  })

  it('отрицательное и дробное зажимаются к целым дням назад', () => {
    const now = Date.UTC(2026, 11, 8, 12, 0)
    expect(archiveDay(now, -5)).toBe('2026-12-08')
    expect(archiveDay(now, 1.6)).toBe('2026-12-07')
  })
})

describe('наблюдения источника', () => {
  const weatherList = [
    insight('weather:temp-history:minsk:2026-12-08T12:00'),
    insight('weather:wind:minsk:2026-12-08T12:00'),
    insight('weather:air:minsk:2026-12-08T12:00'),
  ]

  it('погоде достаются только погодные наблюдения', () => {
    const ids = filterInsightsBySource(weatherList, 'src-weather').map((entry) => entry.id)
    expect(ids).toEqual([
      'weather:temp-history:minsk:2026-12-08T12:00',
      'weather:wind:minsk:2026-12-08T12:00',
    ])
  })

  it('воздуху — только индекс качества', () => {
    expect(filterInsightsBySource(weatherList, 'src-air').map((entry) => entry.id)).toEqual([
      'weather:air:minsk:2026-12-08T12:00',
    ])
  })

  it('незнакомый источник не получает ничего', () => {
    expect(filterInsightsBySource(weatherList, 'src-nope')).toEqual([])
  })
})

describe('идентификатор строки архива', () => {
  it('склеивает день, источник и наблюдение', () => {
    const row: InsightLogRow = {
      day: '2026-12-08',
      sourceId: 'src-hn',
      insightId: 'hn:new-stories:2026-12-07',
      kind: 'change',
      title: 'Новых историй за 7 декабря — 412',
      detail: '',
      significance: 0.4,
      observedAt: '2026-12-07',
      refId: null,
      refLabel: null,
    }
    expect(insightLogRowId(row)).toBe('2026-12-08:src-hn:hn:new-stories:2026-12-07')
  })
})
