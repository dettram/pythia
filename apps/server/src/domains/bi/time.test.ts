import { describe, expect, it } from 'vitest'

import { biPeriodInputFromQuery, fillBiPeriodDefaults, resolveBiPeriod } from './time.js'
import type { BiPeriodInput } from './types.js'

const NOW = Date.parse('2026-12-17T12:00:00.000Z')

describe('resolveBiPeriod', () => {
  it('today и yesterday дают границы дня и предыдущее окно', () => {
    const today = resolveBiPeriod({ kind: 'today' }, NOW)
    expect(today.period).toEqual({ kind: 'today' })
    expect(today.range).toEqual({ from: '2026-12-17', to: '2026-12-17~' })
    expect(today.previous).toEqual({ from: '2026-12-16', to: '2026-12-16~' })
    expect(today.label).toBe('за сегодня')

    const yesterday = resolveBiPeriod({ kind: 'yesterday' }, NOW)
    expect(yesterday.range).toEqual({ from: '2026-12-16', to: '2026-12-16~' })
    expect(yesterday.previous).toEqual({ from: '2026-12-15', to: '2026-12-15~' })
    expect(yesterday.label).toBe('за вчера')
  })

  it('lastDays обрезает дни 1..3650 и подставляет умолчание', () => {
    const zero = resolveBiPeriod({ kind: 'lastDays', days: 0 }, NOW)
    expect(zero.period).toEqual({ kind: 'lastDays', days: 1 })
    expect(zero.range).toEqual({ from: '2026-12-17', to: '2026-12-17~' })
    expect(zero.previous).toEqual({ from: '2026-12-16', to: '2026-12-16~' })

    const huge = resolveBiPeriod({ kind: 'lastDays', days: 99999 }, NOW)
    expect(huge.period).toEqual({ kind: 'lastDays', days: 3650 })

    const missing = resolveBiPeriod({ kind: 'lastDays' }, NOW)
    expect(missing.period).toEqual({ kind: 'lastDays', days: 7 })
    expect(missing.range).toEqual({ from: '2026-12-11', to: '2026-12-17~' })
    expect(missing.previous).toEqual({ from: '2026-12-04', to: '2026-12-10~' })
    expect(missing.label).toBe('за 7 дней (11–17 дек)')
  })

  it('month подставляет текущий месяц/год UTC и честно считает последний день', () => {
    const current = resolveBiPeriod({ kind: 'month' }, NOW)
    expect(current.period).toEqual({ kind: 'month', year: 2026, month: 12 })
    expect(current.range).toEqual({ from: '2026-12-01', to: '2026-12-31~' })
    expect(current.previous).toEqual({ from: '2026-11-01', to: '2026-11-30~' })
    expect(current.label).toBe('за декабрь 2026')

    const leap = resolveBiPeriod({ kind: 'month', year: 2024, month: 2 }, NOW)
    expect(leap.range).toEqual({ from: '2024-02-01', to: '2024-02-29~' })
    expect(leap.previous).toEqual({ from: '2024-01-01', to: '2024-01-31~' })
    expect(leap.label).toBe('за февраль 2024')

    const january = resolveBiPeriod({ kind: 'month', year: 2026, month: 1 }, NOW)
    expect(january.previous).toEqual({ from: '2025-12-01', to: '2025-12-31~' })
  })

  it('year подставляет текущий год UTC и даёт границы года', () => {
    const current = resolveBiPeriod({ kind: 'year' }, NOW)
    expect(current.period).toEqual({ kind: 'year', year: 2026 })
    expect(current.range).toEqual({ from: '2026-01-01', to: '2026-12-31~' })
    expect(current.previous).toEqual({ from: '2025-01-01', to: '2025-12-31~' })
    expect(current.label).toBe('за 2026 год')

    const explicit = resolveBiPeriod({ kind: 'year', year: 2025 }, NOW)
    expect(explicit.range).toEqual({ from: '2025-01-01', to: '2025-12-31~' })
    expect(explicit.previous).toEqual({ from: '2024-01-01', to: '2024-12-31~' })
    expect(explicit.label).toBe('за 2025 год')
  })
})

describe('biPeriodInputFromQuery', () => {
  const fallback: BiPeriodInput = { kind: 'month', year: 2026, month: 12 }

  it('без периода и при null берёт умолчание показателя', () => {
    expect(biPeriodInputFromQuery(undefined, fallback, NOW)).toEqual(fallback)
    expect(biPeriodInputFromQuery(null, fallback, NOW)).toEqual(fallback)
  })

  it('сохраняет явный период и дозаполняет отсутствующие поля', () => {
    expect(biPeriodInputFromQuery({ kind: 'today' }, fallback, NOW)).toEqual({ kind: 'today' })
    expect(biPeriodInputFromQuery({ kind: 'lastDays' }, fallback, NOW)).toEqual({
      kind: 'lastDays',
      days: 7,
    })
    expect(biPeriodInputFromQuery({ kind: 'lastDays', days: 30 }, fallback, NOW)).toEqual({
      kind: 'lastDays',
      days: 30,
    })
    expect(biPeriodInputFromQuery({ kind: 'month' }, fallback, NOW)).toEqual({
      kind: 'month',
      year: 2026,
      month: 12,
    })
    expect(biPeriodInputFromQuery({ kind: 'year' }, fallback, NOW)).toEqual({
      kind: 'year',
      year: 2026,
    })
  })

  it('fillBiPeriodDefaults не обрезает явные значения — их проверит resolveBiFrame', () => {
    expect(fillBiPeriodDefaults({ kind: 'lastDays', days: 0 }, NOW)).toEqual({
      kind: 'lastDays',
      days: 0,
    })
    expect(fillBiPeriodDefaults({ kind: 'month', year: 1999, month: 13 }, NOW)).toEqual({
      kind: 'month',
      year: 1999,
      month: 13,
    })
  })
})
