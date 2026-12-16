import { describe, expect, it } from 'vitest'

import { buildMacroRows, macroEndYear } from './macro.js'

describe('сбор макропоказателей World Bank', () => {
  it('buildMacroRows: год из строки, код страны ISO3, значение как есть', () => {
    const rows = buildMacroRows('SP.POP.TOTL', [
      { countryiso3code: 'BLR', date: '2025', value: 9_102_781 },
      { countryiso3code: 'POL', date: '2024', value: 36_668_089 },
    ])
    expect(rows).toEqual([
      { indicator: 'SP.POP.TOTL', countryCode: 'BLR', year: 2025, value: 9_102_781 },
      { indicator: 'SP.POP.TOTL', countryCode: 'POL', year: 2024, value: 36_668_089 },
    ])
  })

  it('строки без значения, без кода страны и с битым годом не хранятся', () => {
    const rows = buildMacroRows('SP.DYN.LE00.IN', [
      { countryiso3code: 'AFE', date: '2025', value: null },
      { countryiso3code: '', date: '2025', value: 72 },
      { countryiso3code: 'RUS', date: 'нет года', value: 72.4 },
      { countryiso3code: 'UKR', date: '2023', value: Number.NaN },
    ])
    expect(rows).toEqual([])
  })

  it('пустой ответ API — пустой список без падения', () => {
    expect(buildMacroRows('NY.GDP.MKTP.CD', [])).toEqual([])
  })

  it('macroEndYear: текущий год по UTC из переданного момента', () => {
    expect(macroEndYear(new Date('2026-12-08T23:30:00Z'))).toBe(2026)
    expect(macroEndYear(new Date('2026-12-31T23:30:00Z'))).toBe(2026)
    expect(macroEndYear(new Date('2027-01-01T00:30:00Z'))).toBe(2027)
  })
})
