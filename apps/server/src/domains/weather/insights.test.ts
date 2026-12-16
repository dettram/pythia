import { describe, expect, it } from 'vitest'

import {
  airQualityInsight,
  europeanAqiLabel,
  locationLabel,
  tempVsHistoryInsight,
  windiestHourInsight,
} from './insights.js'

describe('правила наблюдений погоды и воздуха', () => {
  it('температура против истории: холоднее обычного с числами', () => {
    const result = tempVsHistoryInsight({
      location: 'minsk',
      observedAt: '2026-12-02T23:00',
      lastTemp: -6.2,
      historicalAvg: -1.8,
      years: ['2024', '2025'],
    })
    expect(result?.kind).toBe('change')
    expect(result?.title).toContain('холоднее обычного на 4,4 °C')
    expect(result?.title).not.toContain('°)')
    expect(result?.detail).toContain('−1,8 °C')
    // Деталь начинается с «Наблюдение — дата, время», а не «Последний час».
    expect(result?.detail).toContain('Наблюдение — 2 декабря, 23:00')
    expect(result?.detail).not.toContain('Последний час')
    expect(result?.detail).toContain('2024 и 2025')
    expect(result?.refId).toBe('minsk:2026-12-02T23:00')
  })

  it('температура против истории: в пределах обычного и без истории', () => {
    const calm = tempVsHistoryInsight({
      location: 'warsaw',
      observedAt: '2026-12-02T23:00',
      lastTemp: 3.2,
      historicalAvg: 2.7,
      years: ['2025'],
    })
    expect(calm?.kind).toBe('fact')
    expect(
      tempVsHistoryInsight({
        location: 'minsk',
        observedAt: '2026-12-02T23:00',
        lastTemp: -6.2,
        historicalAvg: null,
        years: [],
      }),
    ).toBeNull()
  })

  it('самый ветреный час: локация, скорость, окно', () => {
    const result = windiestHourInsight({
      location: 'warsaw',
      observedAt: '2026-12-05T18:00',
      windSpeed: 42.6,
    })
    expect(result?.title).toContain('Варшава')
    expect(result?.title).toContain('42,6 м/с')
    // Скорость в hourly-данных средняя за час, не порыв: «Замер …; за последние 7 дней».
    expect(result?.detail).toContain('Замер 5 декабря, 18:00')
    expect(result?.detail).toContain('за последние 7 дней')
    expect(result?.detail).not.toContain('Порыв')
    expect(result?.detail).not.toContain('окно')
    expect(windiestHourInsight(null)).toBeNull()
  })

  it('европейская шкала индекса качества воздуха', () => {
    expect(europeanAqiLabel(12)).toBe('очень хорошо')
    expect(europeanAqiLabel(23)).toBe('хорошо')
    expect(europeanAqiLabel(45)).toBe('умеренно')
    expect(europeanAqiLabel(67)).toBe('плохо')
    expect(europeanAqiLabel(90)).toBe('очень плохо')
    expect(europeanAqiLabel(130)).toBe('крайне плохо')
  })

  it('качество воздуха по последнему часу: оценка попадает в текст', () => {
    const result = airQualityInsight({
      location: 'minsk',
      observedAt: '2026-12-07T23:00',
      europeanAqi: 23,
    })
    expect(result?.title).toBe('Качество воздуха в Минске: 23 — хорошо')
    expect(result?.detail).toContain('Индекс по европейской шкале, наблюдение 7 декабря, 23:00')
    expect(result?.detail).not.toContain('за последний час')
    expect(result?.refId).toBe('minsk:2026-12-07T23:00')
    expect(airQualityInsight(null)).toBeNull()
  })

  it('подписи локаций', () => {
    expect(locationLabel('minsk')).toBe('Минск')
    expect(locationLabel('warsaw')).toBe('Варшава')
    // все 15 городов конфига погоды — по-русски; сырой идентификатор не показывается
    expect(locationLabel('riga')).toBe('Рига')
    expect(locationLabel('helsinki')).toBe('Хельсинки')
    // незнакомая локация — как в данных
    expect(locationLabel('atlantis')).toBe('atlantis')
  })
})
