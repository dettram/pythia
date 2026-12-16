import { describe, expect, it } from 'vitest'

import { buildOwidRows } from './owid.js'

/** Фикстура формы CSV-экспорта grapher: Entity,Code,Year,<значение>. */
const CSV_FIXTURE = `Entity,Code,Year,Renewables
Poland,POL,2023,27.706621
Poland,POL,2024,31.146875
ASEAN (Ember),,2000,19.334143
Germany,DEU,2024,,
France,FRA,нет года,55.5
World,,2024,42.0

`
describe('сбор рядов Our World in Data', () => {
  it('buildOwidRows: код ISO 3, год и значение по позиции, заголовок пропускается', () => {
    const rows = buildOwidRows('renewables_share', CSV_FIXTURE)
    expect(rows).toEqual([
      { indicator: 'renewables_share', countryCode: 'POL', year: 2023, value: 27.706621 },
      { indicator: 'renewables_share', countryCode: 'POL', year: 2024, value: 31.146875 },
    ])
  })

  it('агрегаты без кода, пустые значения, битый год и пустые строки не хранятся', () => {
    const rows = buildOwidRows('internet_users', CSV_FIXTURE)
    expect(rows.every((row) => row.countryCode.length === 3)).toBe(true)
    expect(rows.every((row) => Number.isFinite(row.value))).toBe(true)
  })

  it('пустой CSV — пустой список без падения', () => {
    expect(buildOwidRows('nuclear_share', '')).toEqual([])
    expect(buildOwidRows('nuclear_share', 'Entity,Code,Year,Nuclear\n')).toEqual([])
  })
})
