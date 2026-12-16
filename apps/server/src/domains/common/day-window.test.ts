import { describe, expect, it } from 'vitest'

import { clampDepth, dayList, dayWindowStart } from './day-window.js'

describe('окно дневного ряда', () => {
  // 8 декабря 2026, 13:25 UTC.
  const now = Date.parse('2026-12-08T13:25:00.000Z')

  it('окно начинается с полуночи UTC старшего дня, а не с текущего времени', () => {
    expect(dayWindowStart(now, 3)).toBe('2026-12-06T00:00:00.000Z')
  })

  it('список дней — от старшего к сегодняшнему, сегодня последний', () => {
    expect(dayList(now, 3)).toEqual(['2026-12-06', '2026-12-07', '2026-12-08'])
  })

  it('окно одного дня — только сегодня с полуночи', () => {
    expect(dayWindowStart(now, 1)).toBe('2026-12-08T00:00:00.000Z')
  })

  it('граница сравнима с метками данных: записи старшего дня с полуночи — в окне', () => {
    const start = dayWindowStart(now, 3)
    expect('2026-12-06T00:15:06.476Z' >= start).toBe(true)
    expect('2026-12-06T12:14:00.000Z' >= start).toBe(true)
    expect('2026-12-05T23:59:59.999Z' >= start).toBe(false)
  })

  it('глубина: целая, не меньше 1, не больше 30; не задана — 30', () => {
    expect(clampDepth(2.7)).toBe(2)
    expect(clampDepth(0)).toBe(1)
    expect(clampDepth(-5)).toBe(1)
    expect(clampDepth(500)).toBe(30)
    expect(clampDepth(null)).toBe(30)
    expect(clampDepth(undefined)).toBe(30)
  })
})
