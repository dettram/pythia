import { describe, expect, it } from 'vitest'

import { locationTimeZone, localNowMs, timeZoneOffsetMs } from './location-timezone.js'

describe('пояса локаций: местное время рядов погоды и прогноза', () => {
  it('Минск зимой UTC+3: 22:30 UTC — это 01:30 следующего дня по городу', () => {
    const utc = Date.parse('2026-12-16T22:30:00.000Z')
    expect(locationTimeZone('minsk')).toBe('Europe/Minsk')
    expect(timeZoneOffsetMs('Europe/Minsk', utc)).toBe(3 * 3_600_000)
    expect(new Date(localNowMs('Europe/Minsk', utc)).toISOString()).toBe('2026-12-17T01:30:00.000Z')
  })

  it('Варшава: зимой +1, летом +2 (переход на летнее время)', () => {
    expect(timeZoneOffsetMs('Europe/Warsaw', Date.parse('2026-12-16T22:30:00Z'))).toBe(3_600_000)
    expect(timeZoneOffsetMs('Europe/Warsaw', Date.parse('2026-07-01T12:00:00Z'))).toBe(7_200_000)
  })

  it('неизвестная локация — null, пояс не угадывается', () => {
    expect(locationTimeZone('atlantis')).toBeNull()
  })

  it('воздух собирается по всем 15 городам погоды (не только шесть)', async () => {
    const { AIR_QUALITY } = await import('../collector/config.js')
    const { WEATHER } = await import('../collector/config.js')
    expect(AIR_QUALITY.locations.map((place) => place.name)).toEqual(
      WEATHER.locations.map((place) => place.name),
    )
    expect(AIR_QUALITY.locations.length).toBe(15)
  })
})
