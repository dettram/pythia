import { describe, expect, it } from 'vitest'

import {
  biggestWeekInsight,
  closestCityInsight,
  dailyCountInsight,
  haversineKm,
  nearestCity,
  ORACLE_CITIES,
  pluralQuakes,
  type LocalizedQuake,
} from './insights.js'

describe('правила наблюдений землетрясений', () => {
  it('крупнейшее за неделю: магнитуда, место и время', () => {
    const result = biggestWeekInsight({
      id: 'us6000uee5',
      mag: 7.4,
      place: '198 km SSE of Chichi-shima, Japan',
      time: '2026-12-02T08:19:52.251Z',
    })
    expect(result?.title).toContain('7,4')
    expect(result?.detail).toContain('Япония, 198 км к югу-юго-востоку от Чичи-Шима')
    expect(result?.detail).toContain('за последние 7 дней')
    expect(result?.detail).not.toContain('окно')
    expect(result?.refId).toBe('us6000uee5')
    expect(biggestWeekInsight(null)).toBeNull()
  })

  it('крупнейшее за неделю: без места — «Место не указано» без тире', () => {
    const result = biggestWeekInsight({ id: 'us6000x', mag: 5.1, place: null, time: null })
    expect(result?.detail).toContain('Место не указано')
    expect(result?.detail).not.toContain('Место — не указано')
  })

  it('число толчков за сутки против нормы: больше, меньше, в норме', () => {
    const high = dailyCountInsight({ last24h: 12, weekCount: 55 })
    expect(high?.kind).toBe('change')
    expect(high?.title).toContain('Землетрясений больше обычного')
    expect(high?.title).not.toContain('Сейсмичность')
    expect(high?.title).toContain('12')
    expect(high?.detail).toContain('7,9 в день')

    const low = dailyCountInsight({ last24h: 3, weekCount: 56 })
    expect(low?.title).toContain('Землетрясений меньше обычного')

    const normal = dailyCountInsight({ last24h: 8, weekCount: 56 })
    expect(normal?.kind).toBe('fact')
    expect(normal?.title).toContain('на уровне недельной нормы')

    expect(dailyCountInsight({ last24h: 0, weekCount: 0 })).toBeNull()
  })

  it('склонение числа толчков', () => {
    expect(pluralQuakes(1)).toBe('толчок')
    expect(pluralQuakes(3)).toBe('толчка')
    expect(pluralQuakes(12)).toBe('толчков')
    expect(pluralQuakes(21)).toBe('толчок')
  })
})

describe('расстояние по большой окружности', () => {
  it('гаверсинус: Минск — Варшава ≈ 476 км, та же точка — 0', () => {
    expect(haversineKm(53.9, 27.57, 52.23, 21.01)).toBeCloseTo(475.8, 0)
    expect(haversineKm(52.23, 21.01, 52.23, 21.01)).toBe(0)
    // Симметрия и антиподы ≈ половина окружности.
    expect(haversineKm(52.23, 21.01, 53.9, 27.57)).toBeCloseTo(
      haversineKm(53.9, 27.57, 52.23, 21.01),
      6,
    )
    expect(haversineKm(0, 0, 0, 180)).toBeCloseTo(20_015, 0)
  })

  it('nearestCity: ближайший из якорей и расстояние до него', () => {
    const nearWarsaw = nearestCity({ latitude: 52.0, longitude: 21.0 })
    expect(nearWarsaw?.city.name).toBe('Варшаве')
    expect(nearWarsaw?.distanceKm).toBeCloseTo(25.6, 0)

    const nearMinsk = nearestCity({ latitude: 54.68, longitude: 25.28 })
    expect(nearMinsk?.city.name).toBe('Минску')
    expect(nearMinsk?.distanceKm).toBeCloseTo(172.1, 0)

    expect(nearestCity({ latitude: 10, longitude: 10 }, [])).toBeNull()
    expect(ORACLE_CITIES.map((city) => city.name)).toEqual(['Минску', 'Варшаве'])
  })
})

describe('самое близкое событие к Минску и Варшаве', () => {
  const quake: LocalizedQuake = {
    id: 'us6000close',
    mag: 4.8,
    place: '22 km SE of Suwalki, Poland',
    time: '2026-12-07T15:23:20.251Z',
    latitude: 54.1,
    longitude: 22.9,
  }

  it('заголовок с городом и числом километров, деталь с местом и временем', () => {
    const result = closestCityInsight(quake)
    expect(result?.kind).toBe('extreme')
    expect(result?.title).toContain('Варшаве')
    expect(result?.title).toMatch(/— \d[\d ]* км$/u)
    expect(result?.detail).toContain('Польша, 22 км к юго-востоку от Сувалки')
    expect(result?.detail).toContain('магнитуда 4,8')
    expect(result?.detail).toContain('7 декабря, 15:23 UTC')
    // Пояснение про дугу большой окружности убрано.
    expect(result?.detail).not.toContain('большой окружности')
    expect(result?.refId).toBe('us6000close')
    expect(result?.significance).toBeGreaterThan(0.9)
  })

  it('пустое событие и пустой список городов — наблюдения нет', () => {
    expect(closestCityInsight(null)).toBeNull()
    expect(closestCityInsight(quake, [])).toBeNull()
  })
})
