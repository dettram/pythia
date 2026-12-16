import { describe, expect, it } from 'vitest'

import { airEndDate } from '../config.js'
import { buildAirRows } from './air-quality.js'

/** Локальная дата в формате YYYY-MM-DD — как её срезает airEndDate. */
function localDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function payloadWith(hours: string[], pm10: Array<number | null>, aqi: Array<number | null>) {
  return {
    hourly: {
      time: hours,
      pm10,
      pm2_5: pm10.map((value) => (value === null ? null : value / 2)),
      european_aqi: aqi,
    },
  }
}

describe('сбор качества воздуха', () => {
  it('buildAirRows маппит часовые ряды: pm2_5 → pm25', () => {
    const rows = buildAirRows(
      'minsk',
      payloadWith(['2026-12-07T10:00', '2026-12-07T11:00'], [21.5, 10], [35, 20]),
    )
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual({
      location: 'minsk',
      observedAt: '2026-12-07T10:00',
      pm10: 21.5,
      pm25: 10.75,
      europeanAqi: 35,
    })
  })

  it('пропуски значений и короткие ряды → null', () => {
    const rows = buildAirRows('warsaw', payloadWith(['2026-12-07T10:00'], [null], [null]))
    expect(rows[0]).toEqual({
      location: 'warsaw',
      observedAt: '2026-12-07T10:00',
      pm10: null,
      pm25: null,
      europeanAqi: null,
    })
  })

  it('пустой день даёт пустой список', () => {
    expect(buildAirRows('minsk', payloadWith([], [], []))).toEqual([])
  })

  it('airEndDate — вчерашняя локальная дата (полные часы)', () => {
    const instant = new Date('2026-12-08T12:00:00Z')
    expect(airEndDate(instant)).toBe(localDate(new Date(instant.getTime() - 86_400_000)))
  })

  it('airEndDate не захардкожен: граница месяца и года', () => {
    expect(airEndDate(new Date('2027-01-01T00:30:00Z'))).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(airEndDate(new Date('2027-01-01T00:30:00Z'))).toBe(
      localDate(new Date(Date.parse('2027-01-01T00:30:00Z') - 86_400_000)),
    )
  })
})
