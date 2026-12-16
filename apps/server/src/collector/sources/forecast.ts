import { getDb } from '../../db.js'
import { FORECAST } from '../config.js'
import { fetchJson } from '../http.js'

interface ForecastResponse {
  daily: {
    time: string[]
    temperature_2m_max: Array<number | null>
    temperature_2m_min: Array<number | null>
    precipitation_sum: Array<number | null>
    precipitation_probability_max: Array<number | null>
    wind_gusts_10m_max: Array<number | null>
    uv_index_max: Array<number | null>
    sunrise: Array<string | null>
    sunset: Array<string | null>
  }
  hourly: {
    time: string[]
    temperature_2m: Array<number | null>
    precipitation_probability: Array<number | null>
  }
}

interface ForecastLocation {
  name: string
  latitude: number
  longitude: number
  timezone: string
}

export interface ForecastDayRow {
  location: string
  validDate: string
  temperatureMax: number | null
  temperatureMin: number | null
  precipitationSum: number | null
  precipitationProbabilityMax: number | null
  windGustsMax: number | null
  uvIndexMax: number | null
  sunrise: string | null
  sunset: string | null
}

export interface ForecastHourRow {
  location: string
  validAt: string
  temperature: number | null
  precipitationProbability: number | null
}

function buildUrl(location: ForecastLocation): string {
  const url = new URL('https://api.open-meteo.com/v1/forecast')
  url.searchParams.set('latitude', String(location.latitude))
  url.searchParams.set('longitude', String(location.longitude))
  url.searchParams.set('daily', FORECAST.daily.join(','))
  url.searchParams.set('hourly', FORECAST.hourly.join(','))
  url.searchParams.set('forecast_days', String(FORECAST.forecastDays))
  // Без единицы Open-Meteo отдаёт ветер в км/ч; продукт показывает метры в секунду.
  url.searchParams.set('wind_speed_unit', 'ms')
  url.searchParams.set('timezone', location.timezone)
  return url.toString()
}

/**
 * Суточные величины прогноза → строки. valid_date и sunrise/sunset — местные
 * даты-время по timezone локации, как их отдаёт Open-Meteo (строки без
 * смещения, тот же стиль, что observed_at в weather_observations).
 */
export function buildForecastDayRows(
  location: string,
  payload: Pick<ForecastResponse, 'daily'>,
): ForecastDayRow[] {
  const daily = payload.daily
  return daily.time.map((validDate, index) => ({
    location,
    validDate,
    temperatureMax: daily.temperature_2m_max[index] ?? null,
    temperatureMin: daily.temperature_2m_min[index] ?? null,
    precipitationSum: daily.precipitation_sum[index] ?? null,
    precipitationProbabilityMax: daily.precipitation_probability_max[index] ?? null,
    windGustsMax: daily.wind_gusts_10m_max[index] ?? null,
    uvIndexMax: daily.uv_index_max[index] ?? null,
    sunrise: daily.sunrise[index] ?? null,
    sunset: daily.sunset[index] ?? null,
  }))
}

/** Почасовые величины прогноза → строки; время местное, как и в суточных. */
export function buildForecastHourRows(
  location: string,
  payload: Pick<ForecastResponse, 'hourly'>,
): ForecastHourRow[] {
  const hourly = payload.hourly
  return hourly.time.map((validAt, index) => ({
    location,
    validAt,
    temperature: hourly.temperature_2m[index] ?? null,
    precipitationProbability: hourly.precipitation_probability[index] ?? null,
  }))
}

/**
 * Прогноз Open-Meteo Forecast API: горизонт 16 суток от сегодняшнего дня,
 * один запрос на локацию за прогон (лимиты поставщика — 600 запросов в минуту
 * и 10 000 в сутки, см. FORECAST). Окно маленькое и целиком приходит от
 * поставщика, поэтому свежего окна не нужно — каждый прогон переписывает все
 * строки через upsert по (location, valid_date / valid_at): пересчитанный
 * прогноз заменяет прежние значения, как у землетрясений.
 */
export async function collectForecast(): Promise<{ inserted: number; updated: number }> {
  const db = getDb()
  const countBefore = (
    db
      .prepare(
        'SELECT (SELECT count(*) FROM forecast_days) + (SELECT count(*) FROM forecast_hours) AS c',
      )
      .get() as { c: number }
  ).c
  const upsertDay = db.prepare(`
    INSERT INTO forecast_days
      (location, valid_date, temperature_max, temperature_min, precipitation_sum,
       precipitation_probability_max, wind_gusts_max, uv_index_max, sunrise, sunset)
    VALUES
      (@location, @validDate, @temperatureMax, @temperatureMin, @precipitationSum,
       @precipitationProbabilityMax, @windGustsMax, @uvIndexMax, @sunrise, @sunset)
    ON CONFLICT (location, valid_date) DO UPDATE SET
      temperature_max = excluded.temperature_max,
      temperature_min = excluded.temperature_min,
      precipitation_sum = excluded.precipitation_sum,
      precipitation_probability_max = excluded.precipitation_probability_max,
      wind_gusts_max = excluded.wind_gusts_max,
      uv_index_max = excluded.uv_index_max,
      sunrise = excluded.sunrise,
      sunset = excluded.sunset
  `)
  const upsertHour = db.prepare(`
    INSERT INTO forecast_hours (location, valid_at, temperature, precipitation_probability)
    VALUES (@location, @validAt, @temperature, @precipitationProbability)
    ON CONFLICT (location, valid_at) DO UPDATE SET
      temperature = excluded.temperature,
      precipitation_probability = excluded.precipitation_probability
  `)
  const writeLocation = db.transaction((days: ForecastDayRow[], hours: ForecastHourRow[]) => {
    for (const row of days) {
      upsertDay.run(row)
    }
    for (const row of hours) {
      upsertHour.run(row)
    }
  })

  let processed = 0
  for (const location of FORECAST.locations) {
    const payload = await fetchJson<ForecastResponse>(buildUrl(location))
    const days = buildForecastDayRows(location.name, payload)
    const hours = buildForecastHourRows(location.name, payload)
    writeLocation(days, hours)
    processed += days.length + hours.length
  }

  const countAfter = (
    db
      .prepare(
        'SELECT (SELECT count(*) FROM forecast_days) + (SELECT count(*) FROM forecast_hours) AS c',
      )
      .get() as { c: number }
  ).c
  const inserted = countAfter - countBefore
  return { inserted, updated: processed - inserted }
}
