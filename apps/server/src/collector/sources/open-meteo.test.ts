import { describe, expect, it } from 'vitest'

import { localHourNow, recentForecastRows } from './open-meteo.js'

/** Ответ forecast API в том же виде, что и у архива: часовые ряды. */
function payload(times: string[]): {
  hourly: {
    time: string[]
    temperature_2m: Array<number | null>
    relative_humidity_2m: Array<number | null>
    precipitation: Array<number | null>
    wind_speed_10m: Array<number | null>
    weather_code: Array<number | null>
  }
} {
  return {
    hourly: {
      time: times,
      temperature_2m: times.map((_, index) => index),
      relative_humidity_2m: times.map(() => 70),
      precipitation: times.map(() => 0),
      wind_speed_10m: times.map(() => 3),
      weather_code: times.map(() => 1),
    },
  }
}

describe('свежие часы из forecast API (recentForecastRows)', () => {
  it('берёт только позже конца архива и не позже «сейчас»', () => {
    const rows = recentForecastRows(
      'minsk',
      payload([
        '2026-12-09T23:00',
        '2026-12-10T00:00',
        '2026-12-10T23:00',
        '2026-12-11T00:00',
        '2026-12-16T09:00',
        '2026-12-16T10:00',
        '2026-12-16T11:00',
      ]),
      '2026-12-10',
      '2026-12-16T10:00',
    )
    expect(rows.map((row) => row.observedAt)).toEqual([
      '2026-12-11T00:00',
      '2026-12-16T09:00',
      '2026-12-16T10:00',
    ])
  })

  it('будущие часы сегодняшнего дня не пишутся', () => {
    const rows = recentForecastRows(
      'warsaw',
      payload(['2026-12-16T12:00', '2026-12-16T13:00']),
      '2026-12-10',
      '2026-12-16T12:00',
    )
    expect(rows.map((row) => row.observedAt)).toEqual(['2026-12-16T12:00'])
  })

  it('пустой ответ — пустые строки, без исключений', () => {
    expect(recentForecastRows('riga', payload([]), '2026-12-10', '2026-12-16T10:00')).toEqual([])
  })
})

describe('местный текущий час (localHourNow)', () => {
  it('срез по поясу локации, а не UTC', () => {
    // 07:30 UTC — в Минске (UTC+3) уже 10:30, час среза — 10:00.
    expect(localHourNow('Europe/Minsk', new Date('2026-12-16T07:30:00Z'))).toBe('2026-12-16T10:00')
  })

  it('переход через полночь по поясу', () => {
    // 22:30 UTC 15.12 — в Киеве (UTC+2) уже 00:30 16.12.
    expect(localHourNow('Europe/Kyiv', new Date('2026-12-15T22:30:00Z'))).toBe('2026-12-16T00:00')
  })
})
