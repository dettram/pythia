import { describe, expect, it } from 'vitest'

import {
  AIR_QUALITY,
  CARBON,
  EARTHQUAKES,
  FX,
  fxFreshStartDate,
  HACKER_NEWS,
  PAGEVIEWS,
  airFreshStartDate,
  weatherEndDate,
  weatherFreshStartDate,
  WEATHER,
} from './config.js'

/** Локальная дата в формате YYYY-MM-DD — как её срезает weatherEndDate. */
function localDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

describe('окно погодного архива (пункт 7)', () => {
  it('endDate вычисляется на момент сбора: сегодня минус 6 дней', () => {
    expect(weatherEndDate(new Date('2026-12-07T12:00:00Z'))).toBe('2026-12-01')
  })

  it('формат YYYY-MM-DD, границы года и месяца не захардкожены', () => {
    expect(weatherEndDate(new Date('2027-01-03T00:30:00Z'))).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(weatherEndDate(new Date('2027-01-03T00:30:00Z'))).toBe('2026-12-28')
  })

  it('срез — по локальной дате, а не UTC-срез: 22:30Z в поясе UTC+3 уже следующий день', () => {
    const instant = new Date('2026-12-07T22:30:00Z')
    expect(weatherEndDate(instant)).toBe(localDate(new Date(instant.getTime() - 6 * 86_400_000)))
  })

  it('без аргумента — от текущего момента, лаг шесть дней (локальная дата)', () => {
    expect(weatherEndDate()).toBe(localDate(new Date(Date.now() - 6 * 86_400_000)))
  })
})

describe('интервалы источников (решение ведущего, минуты)', () => {
  it('погода 360, воздух 60, лента 60, просмотры 360, землетрясения 15, углерод 30, курсы 360', () => {
    expect([
      WEATHER.intervalMinutes,
      AIR_QUALITY.intervalMinutes,
      HACKER_NEWS.intervalMinutes,
      PAGEVIEWS.intervalMinutes,
      EARTHQUAKES.intervalMinutes,
      CARBON.intervalMinutes,
      FX.intervalMinutes,
    ]).toEqual([360, 60, 60, 360, 15, 30, 360])
  })
})

describe('свежие окна планового сбора (config.freshDays)', () => {
  it('погода: локальная дата минус 30 суток', () => {
    const now = new Date('2026-12-08T10:00:00Z')
    expect(weatherFreshStartDate(now)).toBe(localDate(new Date(now.getTime() - 30 * 86_400_000)))
  })

  it('воздух: локальная дата минус 3 суток', () => {
    const now = new Date('2026-12-08T10:00:00Z')
    expect(airFreshStartDate(now)).toBe(localDate(new Date(now.getTime() - 3 * 86_400_000)))
  })

  it('курсы: UTC-дата минус 30 суток', () => {
    expect(fxFreshStartDate(new Date('2026-12-08T00:30:00Z'))).toBe('2026-11-08')
  })

  it('числа свежих окон: воздух 3, лента 2, землетрясения 2, углерод 2, курсы 30', () => {
    expect([
      AIR_QUALITY.freshDays,
      HACKER_NEWS.freshDays,
      EARTHQUAKES.freshDays,
      CARBON.freshDays,
      FX.freshDays,
    ]).toEqual([3, 2, 2, 2, 30])
  })
})
