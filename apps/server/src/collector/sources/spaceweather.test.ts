import { describe, expect, it } from 'vitest'

import { buildKp1mRows, buildKp3hRows, buildSolarWindRows, parseUtcIso } from './spaceweather.js'

describe('сбор космической погоды NOAA SWPC', () => {
  it('parseUtcIso: метка без зоны — UTC; метка с зоной и битая — как есть/null', () => {
    expect(parseUtcIso('2026-12-08T13:57:00')).toBe('2026-12-08T13:57:00.000Z')
    expect(parseUtcIso('2026-12-01T00:00:00')).toBe('2026-12-01T00:00:00.000Z')
    expect(parseUtcIso('2026-12-08T13:57:00Z')).toBe('2026-12-08T13:57:00.000Z')
    expect(parseUtcIso('2026-12-08T13:57:00+03:00')).toBe('2026-12-08T10:57:00.000Z')
    expect(parseUtcIso('не время')).toBeNull()
  })

  it('buildKp3hRows: Kp, бегущий индекс A и число станций', () => {
    const rows = buildKp3hRows([
      { time_tag: '2026-12-01T00:00:00', Kp: 0.67, a_running: 3, station_count: 8 },
      { time_tag: '2026-12-01T03:00:00', Kp: 2.33, a_running: 9, station_count: 8 },
    ])
    expect(rows).toEqual([
      {
        series: '3h',
        observedAt: '2026-12-01T00:00:00.000Z',
        kp: 0.67,
        aRunning: 3,
        stationCount: 8,
      },
      {
        series: '3h',
        observedAt: '2026-12-01T03:00:00.000Z',
        kp: 2.33,
        aRunning: 9,
        stationCount: 8,
      },
    ])
  })

  it('buildKp1mRows: estimated_kp → kp, без A и числа станций', () => {
    const rows = buildKp1mRows([
      { time_tag: '2026-12-08T07:59:00', estimated_kp: 0.33 },
      { time_tag: '2026-12-08T08:00:00', estimated_kp: null },
    ])
    expect(rows).toEqual([
      {
        series: '1m',
        observedAt: '2026-12-08T07:59:00.000Z',
        kp: 0.33,
        aRunning: null,
        stationCount: null,
      },
    ])
  })

  it('buildKp3hRows: пропуски значения и битые метки не падают', () => {
    expect(
      buildKp3hRows([
        { time_tag: '2026-12-01T00:00:00', Kp: null, a_running: null, station_count: null },
        { time_tag: 'битая метка', Kp: 1, a_running: null, station_count: null },
      ]),
    ).toEqual([])
  })

  it('buildSolarWindRows: только активный спутник, одна метка = одна запись', () => {
    const rows = buildSolarWindRows([
      { time_tag: '2026-12-08T13:58:00', active: true, source: 'SOLAR1', proton_speed: 487.2 },
      { time_tag: '2026-12-08T13:58:00', active: false, source: 'ACE', proton_speed: 499.44 },
      { time_tag: '2026-12-08T13:59:00', active: false, source: 'IMAP', proton_speed: 508.29 },
    ])
    expect(rows).toEqual([{ observedAt: '2026-12-08T13:58:00.000Z', speed: 487.2 }])
  })

  it('buildSolarWindRows: активная строка без скорости — пропуск', () => {
    const rows = buildSolarWindRows([
      { time_tag: '2026-12-08T14:00:00', active: true, source: 'SOLAR1', proton_speed: null },
      { time_tag: '2026-12-08T14:01:00', active: true, source: 'SOLAR1', proton_speed: 456.7 },
    ])
    expect(rows).toEqual([{ observedAt: '2026-12-08T14:01:00.000Z', speed: 456.7 }])
  })

  it('пустые ответы — пустые списки без падения', () => {
    expect(buildKp3hRows([])).toEqual([])
    expect(buildKp1mRows([])).toEqual([])
    expect(buildSolarWindRows([])).toEqual([])
  })
})
