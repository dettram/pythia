import { describe, expect, it } from 'vitest'

import { buildForecastDayRows, buildForecastHourRows } from './forecast.js'

/** Фикстура ответа Open-Meteo Forecast API: двое суток, шесть часов. */
const fixture = {
  daily: {
    time: ['2026-12-08', '2026-12-09'],
    temperature_2m_max: [1.7, 0.6],
    temperature_2m_min: [-0.1, -1.1],
    precipitation_sum: [4, 1.9],
    precipitation_probability_max: [100, 35],
    wind_gusts_10m_max: [40.7, 36.7],
    uv_index_max: [0.35, 0.9],
    sunrise: ['2026-12-08T09:14', '2026-12-09T09:15'],
    sunset: ['2026-12-08T16:48', '2026-12-09T16:48'],
  },
  hourly: {
    time: ['2026-12-08T00:00', '2026-12-08T01:00', '2026-12-08T02:00'],
    temperature_2m: [1.7, 1.5, null],
    precipitation_probability: [0, 14, 34],
  },
}

describe('сбор прогноза погоды', () => {
  it('buildForecastDayRows: суточные величины и местные восход/закат', () => {
    const rows = buildForecastDayRows('minsk', fixture)
    expect(rows).toEqual([
      {
        location: 'minsk',
        validDate: '2026-12-08',
        temperatureMax: 1.7,
        temperatureMin: -0.1,
        precipitationSum: 4,
        precipitationProbabilityMax: 100,
        windGustsMax: 40.7,
        uvIndexMax: 0.35,
        sunrise: '2026-12-08T09:14',
        sunset: '2026-12-08T16:48',
      },
      {
        location: 'minsk',
        validDate: '2026-12-09',
        temperatureMax: 0.6,
        temperatureMin: -1.1,
        precipitationSum: 1.9,
        precipitationProbabilityMax: 35,
        windGustsMax: 36.7,
        uvIndexMax: 0.9,
        sunrise: '2026-12-09T09:15',
        sunset: '2026-12-09T16:48',
      },
    ])
  })

  it('buildForecastHourRows: температура и вероятность осадков по часам', () => {
    const rows = buildForecastHourRows('warsaw', fixture)
    expect(rows).toEqual([
      {
        location: 'warsaw',
        validAt: '2026-12-08T00:00',
        temperature: 1.7,
        precipitationProbability: 0,
      },
      {
        location: 'warsaw',
        validAt: '2026-12-08T01:00',
        temperature: 1.5,
        precipitationProbability: 14,
      },
      {
        location: 'warsaw',
        validAt: '2026-12-08T02:00',
        temperature: null,
        precipitationProbability: 34,
      },
    ])
  })

  it('пустые массивы и пропуски значений → null без падения', () => {
    const rows = buildForecastDayRows('minsk', {
      daily: {
        time: ['2026-12-08'],
        temperature_2m_max: [],
        temperature_2m_min: [],
        precipitation_sum: [],
        precipitation_probability_max: [],
        wind_gusts_10m_max: [],
        uv_index_max: [],
        sunrise: [],
        sunset: [],
      },
    })
    expect(rows).toEqual([
      {
        location: 'minsk',
        validDate: '2026-12-08',
        temperatureMax: null,
        temperatureMin: null,
        precipitationSum: null,
        precipitationProbabilityMax: null,
        windGustsMax: null,
        uvIndexMax: null,
        sunrise: null,
        sunset: null,
      },
    ])
    expect(
      buildForecastHourRows('minsk', {
        hourly: { time: [], temperature_2m: [], precipitation_probability: [] },
      }),
    ).toEqual([])
  })
})
