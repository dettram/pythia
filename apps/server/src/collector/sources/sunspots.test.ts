import { describe, expect, it } from 'vitest'

import { buildSunspotRows } from './sunspots.js'

describe('сбор суточных чисел солнечных пятен SILSO', () => {
  it('строка файла: год, месяц, день, число пятен, отклонение, число станций', () => {
    const rows = buildSunspotRows('2026 11 30 2026.914   48   5.3   22 *\n')
    expect(rows).toEqual([{ date: '2026-11-30', sn: 48, std: 5.3, stations: 22 }])
  })

  it('пропуск наблюдений (−1) хранится днём с пустым значением — сетка суток целая', () => {
    const rows = buildSunspotRows('1818  1 01 1818.001   -1  -1.0    0\n')
    expect(rows).toEqual([{ date: '1818-01-01', sn: null, std: null, stations: 0 }])
  })

  it('месяц и день дополняются до двух знаков', () => {
    const rows = buildSunspotRows('1906 3 07 1906.185   21   4.0    3\n')
    expect(rows[0]?.date).toBe('1906-03-07')
  })

  it('битые и неполные строки пропускаются, пустой файл — пустой список', () => {
    expect(
      buildSunspotRows('мусор\n2026 13 40 2026.9 5 1.0 2\n2026 2 30 2026.1 5 1.0 2\n\n'),
    ).toEqual([])
    expect(buildSunspotRows('2026 11 29 2026.9 12\n')).toEqual([])
    expect(buildSunspotRows('')).toEqual([])
  })
})
