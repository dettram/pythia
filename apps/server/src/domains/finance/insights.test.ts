import { describe, expect, it } from 'vitest'

import {
  eurUsdChangeInsight,
  extremeCurrenciesInsight,
  latestRateDateInsight,
  rateChanges,
  type RateSeriesRow,
} from './insights.js'

function series(rows: Array<[string, string, number]>): RateSeriesRow[] {
  return rows.map(([currency, date, rate]) => ({ currency, date, rate }))
}

describe('правила наблюдений курсов валют', () => {
  it('изменение за окно по каждой валюте: первая и последняя котировка', () => {
    const changes = rateChanges(
      series([
        ['USD', '2026-11-10', 1.05],
        ['USD', '2026-11-20', 1.08],
        ['PLN', '2026-11-10', 4.3],
        ['PLN', '2026-11-20', 4.2],
        // CHF с одной котировкой за окно — изменения нет, валюта исключается.
        ['CHF', '2026-11-15', 0.9],
      ]),
    )
    expect(changes).toHaveLength(2)
    const usd = changes.find((change) => change.currency === 'USD')
    expect(usd?.changePct).toBeCloseTo(2.857, 3)
    expect(usd?.firstDate).toBe('2026-11-10')
    expect(usd?.lastDate).toBe('2026-11-20')
    expect(changes.some((change) => change.currency === 'CHF')).toBe(false)
  })

  it('полюса месяца: рост и падение в одном наблюдении', () => {
    const changes = rateChanges(
      series([
        ['USD', '2026-11-10', 1.0],
        ['USD', '2026-12-08', 1.014],
        ['PLN', '2026-11-10', 4.3],
        ['PLN', '2026-12-08', 4.2],
        ['CHF', '2026-11-15', 0.93],
        ['CHF', '2026-12-08', 0.93],
      ]),
    )
    const result = extremeCurrenciesInsight(changes)
    expect(result?.title).toContain('USD +1,4 %')
    expect(result?.title).toContain('PLN −2,3 %')
    expect(result?.refId).toBe('2026-12-08:EUR:USD')
    expect(result?.refLabel).toBe('USD')
  })

  it('полюса месяца: вырожденные серии наблюдения не дают', () => {
    expect(extremeCurrenciesInsight([])).toBeNull()
    expect(
      extremeCurrenciesInsight(
        rateChanges(
          series([
            ['USD', '2026-11-10', 1.0],
            ['USD', '2026-12-08', 1.01],
          ]),
        ),
      ),
    ).toBeNull()
  })

  it('евро к доллару за 7 дней', () => {
    const result = eurUsdChangeInsight(
      { date: '2026-12-01', rate: 1.0542 },
      { date: '2026-12-08', rate: 1.0458 },
    )
    expect(result?.title).toContain('−0,8 %')
    expect(result?.detail).toContain('1,0542')
    expect(result?.detail).toContain('1,0458')
    expect(result?.refId).toBe('2026-12-08:EUR:USD')
    expect(eurUsdChangeInsight(null, null)).toBeNull()
    expect(
      eurUsdChangeInsight({ date: '2026-12-08', rate: 1.05 }, { date: '2026-12-08', rate: 1.05 }),
    ).toBeNull()
  })

  it('дата последнего курса', () => {
    const result = latestRateDateInsight({ lastDate: '2026-12-07', currencies: 30 })
    expect(result?.title).toContain('7 декабря')
    expect(result?.detail).toContain('30')
    // Котировки собраны «по» дату, не «до».
    expect(result?.detail).toContain('собраны по 7 декабря')
    expect(result?.detail).not.toContain('собраны до')
    expect(latestRateDateInsight({ lastDate: null, currencies: 0 })).toBeNull()
  })
})
