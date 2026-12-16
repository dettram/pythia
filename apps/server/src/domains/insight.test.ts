import { describe, expect, it } from 'vitest'

import {
  clamp01,
  finalizeInsights,
  formatDay,
  formatDayTime,
  formatRate,
  formatRu,
  formatSignedPct,
  seasonDates,
  type InsightBase,
} from './insight.js'

function insight(significance: number, id: string): InsightBase {
  return {
    id,
    kind: 'fact',
    title: id,
    detail: 'detail',
    significance,
    observedAt: null,
    refId: null,
    refLabel: null,
  }
}

describe('форматирование чисел по-русски', () => {
  it('formatRu: тысячи через пробел, дробь через запятую', () => {
    expect(formatRu(3708599)).toBe('3 708 599')
    expect(formatRu(42.6, 1)).toBe('42,6')
    expect(formatRu(-1.85, 1)).toBe('−1,9')
    expect(formatRu(0)).toBe('0')
  })

  it('formatRate: Intl ru-RU — до 4 знаков без лишних нулей, разряды больших чисел', () => {
    const NBSP = ' '
    expect(formatRate(1.0865)).toBe('1,0865')
    expect(formatRate(1.09)).toBe('1,09')
    expect(formatRate(20.8343)).toBe('20,8343')
    expect(formatRate(1507.46)).toBe(`1${NBSP}507,46`)
    expect(formatRate(1425.84)).toBe(`1${NBSP}425,84`)
    expect(formatRate(0.5)).toBe('0,5')
  })

  it('formatSignedPct: знак и процент', () => {
    expect(formatSignedPct(13.24)).toBe('+13,2 %')
    expect(formatSignedPct(-0.81)).toBe('−0,8 %')
    expect(formatSignedPct(0)).toBe('0,0 %')
  })

  it('formatDay/formatDayTime: русская дата без ведущего нуля', () => {
    expect(formatDay('2026-12-07')).toBe('7 декабря')
    expect(formatDayTime('2026-12-02T23:00')).toBe('2 декабря, 23:00')
    expect(formatDayTime('2026-12-02')).toBe('2 декабря')
  })

  it('clamp01: обрезает и глушит NaN', () => {
    expect(clamp01(5)).toBe(1)
    expect(clamp01(-2)).toBe(0)
    expect(clamp01(0.5)).toBe(0.5)
    expect(clamp01(Number.NaN)).toBe(0)
  })
})

describe('окно сезона для прошлых лет', () => {
  it('seasonDates: ±3 дня вокруг даты', () => {
    expect(seasonDates('2026-12-07T23:00')).toEqual([
      '12-04',
      '12-05',
      '12-06',
      '12-07',
      '12-08',
      '12-09',
      '12-10',
    ])
  })

  it('seasonDates: переход через Новый год не рвётся', () => {
    expect(seasonDates('2026-01-02', 2)).toEqual(['12-31', '01-01', '01-02', '01-03', '01-04'])
  })
})

describe('итоговый список наблюдений', () => {
  it('finalizeInsights: пустые отброшены, сортировка по важности, максимум три', () => {
    const result = finalizeInsights([
      insight(0.1, 'a'),
      null,
      insight(0.9, 'b'),
      insight(0.5, 'c'),
      insight(0.7, 'd'),
    ])
    expect(result.map((item) => item.id)).toEqual(['b', 'd', 'c'])
  })
})
