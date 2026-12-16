import { describe, expect, it } from 'vitest'

import { eurostatTimeToDate, EUROSTAT_GEO_TO_ISO3, expandJsonStat } from './eurostat.js'
import type { JsonStatDataset } from './eurostat.js'

/** Фикстура: два geo × два месяца, ячейки 0 и 3 с числами, 1 — пропуск, 2 — битая. */
const FIXTURE: JsonStatDataset = {
  id: ['geo', 'time'],
  size: [2, 2],
  dimension: {
    geo: { category: { index: { PL: 0, EL: 1 } } },
    time: { category: { index: { '2025-11': 0, '2025-12': 1 } } },
  },
  value: { '0': 2.9, '1': null, '2': Number.NaN, '3': 2.6 },
}

describe('сбор рядов Евростата (JSON-stat)', () => {
  it('expandJsonStat: плоский индекс разворачивается в geo × время, пропуски не хранятся', () => {
    const rows = expandJsonStat(FIXTURE)
    // 0 → (PL, 2025-11); 1 → (PL, 2025-12) — null пропущен;
    // 2 → (EL, 2025-11) — NaN пропущен; 3 → (EL, 2025-12).
    expect(rows).toEqual([
      { geo: 'POL', time: '2025-11-30', value: 2.9 },
      { geo: 'GRC', time: '2025-12-31', value: 2.6 },
    ])
  })

  it('expandJsonStat: пустой набор — пустой список без падения', () => {
    expect(expandJsonStat({ id: [], size: [], dimension: {}, value: {} })).toEqual([])
  })

  it('время конца периода: месяц, квартал, полугодие; неизвестный формат — null', () => {
    expect(eurostatTimeToDate('2025-12')).toBe('2025-12-31')
    expect(eurostatTimeToDate('2026-02')).toBe('2026-02-28')
    expect(eurostatTimeToDate('2024-02')).toBe('2024-02-29')
    expect(eurostatTimeToDate('2026-Q3')).toBe('2026-09-30')
    expect(eurostatTimeToDate('2026-Q1')).toBe('2026-03-31')
    expect(eurostatTimeToDate('2024-S1')).toBe('2024-06-30')
    expect(eurostatTimeToDate('2024-S2')).toBe('2024-12-31')
    expect(eurostatTimeToDate('2025')).toBeNull()
    expect(eurostatTimeToDate('декабрь')).toBeNull()
    expect(eurostatTimeToDate('2025-M13')).toBeNull()
  })

  it('словарь geo: свои коды Евростата и союзы, ключевые страны на месте', () => {
    expect(EUROSTAT_GEO_TO_ISO3['EL']).toBe('GRC')
    expect(EUROSTAT_GEO_TO_ISO3['UK']).toBe('GBR')
    expect(EUROSTAT_GEO_TO_ISO3['PL']).toBe('POL')
    expect(EUROSTAT_GEO_TO_ISO3['EU27_2020']).toBe('EUU')
    expect(EUROSTAT_GEO_TO_ISO3['EA21']).toBe('EMU')
    expect(EUROSTAT_GEO_TO_ISO3['EA20']).toBe('EMU')
  })

  it('expandJsonStat: geo вне словаря и устаревшие союзы пропускаются', () => {
    const rows = expandJsonStat({
      id: ['geo', 'time'],
      size: [3, 1],
      dimension: {
        geo: { category: { index: { EA19: 0, PL: 1, ZZ: 2 } } },
        time: { category: { index: { '2026-Q3': 0 } } },
      },
      value: { '0': 1.5, '1': 4.0, '2': 9.9 },
    })
    expect(rows).toEqual([{ geo: 'POL', time: '2026-09-30', value: 4.0 }])
  })
})
