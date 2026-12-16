import { describe, expect, it } from 'vitest'

import { buildFxRows, fxRateId } from './fx.js'

describe('сбор курсов ЕЦБ', () => {
  it('buildFxRows разворачивает дневник в плоские строки по дате и валюте', () => {
    const rows = buildFxRows({
      base: 'EUR',
      start_date: '2026-01-02',
      end_date: '2026-01-05',
      rates: {
        '2026-01-05': { USD: 1.0324, PLN: 4.2711 },
        '2026-01-02': { USD: 1.0389, PLN: 4.301 },
      },
    })
    expect(rows).toEqual([
      { date: '2026-01-02', base: 'EUR', currency: 'PLN', rate: 4.301 },
      { date: '2026-01-02', base: 'EUR', currency: 'USD', rate: 1.0389 },
      { date: '2026-01-05', base: 'EUR', currency: 'PLN', rate: 4.2711 },
      { date: '2026-01-05', base: 'EUR', currency: 'USD', rate: 1.0324 },
    ])
  })

  it('база из ответа, при отсутствии — запасная; null-курс сохраняется', () => {
    const rows = buildFxRows({ rates: { '2026-01-02': { USD: null } } }, 'EUR')
    expect(rows).toEqual([{ date: '2026-01-02', base: 'EUR', currency: 'USD', rate: null }])
  })

  it('пустой дневник (день без котировок) → пустой список', () => {
    expect(buildFxRows({ rates: {} })).toEqual([])
  })

  it('fxRateId склеивает дата:база:валюта', () => {
    expect(fxRateId('2026-01-02', 'EUR', 'USD')).toBe('2026-01-02:EUR:USD')
  })
})
