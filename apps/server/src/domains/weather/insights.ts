import { getDb } from '../../db.js'
import { WEATHER } from '../../collector/config.js'
import {
  clamp01,
  cachedInsights,
  finalizeInsights,
  formatDayTime,
  formatRu,
  seasonDates,
  type InsightBase,
} from '../insight.js'

const DAY_MS = 86_400_000
const SEASON_WINDOW_DAYS = 3
const SEASON_QUIET_DELTA = 1

/**
 * Города наблюдений — первые две локации конфига: правила отбирают одну
 * строку на источник («не больше двух от источника»), и подписи городов
 * в текстах наблюдений остаются русскими, а не сырыми идентификаторами.
 */
const INSIGHT_LOCATIONS = WEATHER.locations.slice(0, 2).map((location) => location.name)
const CITY_FILTER = INSIGHT_LOCATIONS.map(() => '?').join(', ')

/** Русские подписи локаций конфига погоды (идентификатор → именительный падеж). */
const LOCATION_NAMES: Readonly<Record<string, string>> = {
  minsk: 'Минск',
  warsaw: 'Варшава',
  vilnius: 'Вильнюс',
  riga: 'Рига',
  tallinn: 'Таллин',
  kyiv: 'Киев',
  moscow: 'Москва',
  berlin: 'Берлин',
  prague: 'Прага',
  vienna: 'Вена',
  budapest: 'Будапешт',
  bucharest: 'Бухарест',
  sofia: 'София',
  stockholm: 'Стокгольм',
  helsinki: 'Хельсинки',
}

/** Русские подписи локаций в предложном падеже — «в Минске», «в Вильнюсе». */
const LOCATION_IN: Readonly<Record<string, string>> = {
  minsk: 'Минске',
  warsaw: 'Варшаве',
  vilnius: 'Вильнюсе',
  riga: 'Риге',
  tallinn: 'Таллине',
  kyiv: 'Киеве',
  moscow: 'Москве',
  berlin: 'Берлине',
  prague: 'Праге',
  vienna: 'Вене',
  budapest: 'Будапеште',
  bucharest: 'Бухаресте',
  sofia: 'Софии',
  stockholm: 'Стокгольме',
  helsinki: 'Хельсинки',
}

/** Есть ли у локации русская подпись (все города конфига погоды). */
export function hasLocationName(name: string): boolean {
  return name in LOCATION_NAMES
}

/** Подпись локации для текстов наблюдений. */
export function locationLabel(name: string): string {
  return LOCATION_NAMES[name] ?? name
}

/**
 * Локация в предложном падеже — для оборотов «в Минске», «в Вильнюсе».
 * Незнакомая возвращается как есть: вызывающий решает, показывать ли её.
 */
export function locationIn(name: string): string {
  return LOCATION_IN[name] ?? name
}

export interface TempVsHistoryInput {
  location: string
  observedAt: string
  lastTemp: number
  /** Средняя температура за те же даты (±3 дня) прошлых лет; null — истории мало. */
  historicalAvg: number | null
  /** Годы, по которым считается историческая средняя: ['2024', '2025']. */
  years: string[]
}

/**
 * Правило: температура последнего часа против средней за тот же сезон прошлых лет.
 * Сезон — те же даты ±3 дня в предыдущих годах (все часы суток).
 */
export function tempVsHistoryInsight(input: TempVsHistoryInput): InsightBase | null {
  if (input.historicalAvg == null) {
    return null
  }
  const delta = input.lastTemp - input.historicalAvg
  const place = locationIn(input.location)
  const label = locationLabel(input.location)
  const now = `${formatRu(input.lastTemp, 1)} °C`
  const usual = `${formatRu(input.historicalAvg, 1)} °C`
  const years = input.years.join(' и ')
  const withinSeason = Math.abs(delta) < SEASON_QUIET_DELTA
  const title = withinSeason
    ? `В ${place} ${now} — на уровне обычного`
    : `В ${place} ${now} — ${delta < 0 ? 'холоднее' : 'теплее'} обычного на ${formatRu(Math.abs(delta), 1)} °C`
  return {
    id: `weather:temp-history:${input.location}:${input.observedAt}`,
    kind: withinSeason ? 'fact' : 'change',
    title,
    detail: `Наблюдение — ${formatDayTime(input.observedAt)}; средняя для этих же дат в ${years}: ${usual}`,
    significance: clamp01(Math.abs(delta) / 8),
    observedAt: input.observedAt,
    refId: `${input.location}:${input.observedAt}`,
    refLabel: `${label}, ${now}`,
  }
}

export interface WindRef {
  location: string
  observedAt: string
  windSpeed: number
}

/** Правило: самый ветреный час за неделю. */
export function windiestHourInsight(row: WindRef | null): InsightBase | null {
  if (!row) {
    return null
  }
  const place = locationLabel(row.location)
  return {
    id: `weather:wind:${row.location}:${row.observedAt}`,
    kind: 'extreme',
    title: `Самый ветреный час недели: ${place}, ${formatRu(row.windSpeed, 1)} м/с`,
    detail: `Замер ${formatDayTime(row.observedAt)}; за последние 7 дней`,
    significance: clamp01(row.windSpeed / 60),
    observedAt: row.observedAt,
    refId: `${row.location}:${row.observedAt}`,
    refLabel: `${place}, ${formatDayTime(row.observedAt)}`,
  }
}

export interface AqiRef {
  location: string
  observedAt: string
  europeanAqi: number
}

/** Оценка по европейской шкале индекса качества воздуха. */
export function europeanAqiLabel(aqi: number): string {
  if (aqi <= 20) {
    return 'очень хорошо'
  }
  if (aqi <= 40) {
    return 'хорошо'
  }
  if (aqi <= 60) {
    return 'умеренно'
  }
  if (aqi <= 80) {
    return 'плохо'
  }
  if (aqi <= 100) {
    return 'очень плохо'
  }
  return 'крайне плохо'
}

/** Правило: индекс качества воздуха по последнему часу с оценкой по шкале. */
export function airQualityInsight(row: AqiRef | null): InsightBase | null {
  if (!row) {
    return null
  }
  const place = locationIn(row.location)
  const label = locationLabel(row.location)
  return {
    id: `weather:air:${row.location}:${row.observedAt}`,
    kind: 'fact',
    title: `Качество воздуха в ${place}: ${formatRu(row.europeanAqi)} — ${europeanAqiLabel(row.europeanAqi)}`,
    detail: `Индекс по европейской шкале, наблюдение ${formatDayTime(row.observedAt)}`,
    significance: clamp01(row.europeanAqi / 100),
    observedAt: row.observedAt,
    refId: `${row.location}:${row.observedAt}`,
    refLabel: `${label}, ${formatDayTime(row.observedAt)}`,
  }
}

/** Наблюдения погоды и воздуха: три правила над собранными часами. */
export function computeWeatherInsights(): InsightBase[] {
  return cachedInsights('weather', () => {
    const db = getDb()
    const lastTempRow = db
      .prepare(
        `SELECT location, observed_at AS observedAt, temperature
         FROM weather_observations
         WHERE temperature IS NOT NULL AND location IN (${CITY_FILTER})
         ORDER BY observed_at DESC, location ASC
         LIMIT 1`,
      )
      .get(...INSIGHT_LOCATIONS) as
      { location: string; observedAt: string; temperature: number } | undefined
    const weekAgo = new Date(Date.now() - 7 * DAY_MS).toISOString()
    const windiest = db
      .prepare(
        `SELECT location, observed_at AS observedAt, wind_speed AS windSpeed
         FROM weather_observations
         WHERE observed_at >= ? AND wind_speed IS NOT NULL AND location IN (${CITY_FILTER})
         ORDER BY wind_speed DESC, observed_at DESC, location ASC
         LIMIT 1`,
      )
      .get(weekAgo, ...INSIGHT_LOCATIONS) as WindRef | undefined
    const lastAirRow = db
      .prepare(
        `SELECT location, observed_at AS observedAt, european_aqi AS europeanAqi
         FROM air_observations
         WHERE european_aqi IS NOT NULL AND location IN (${CITY_FILTER})
         ORDER BY observed_at DESC, location ASC
         LIMIT 1`,
      )
      .get(...INSIGHT_LOCATIONS) as AqiRef | undefined

    let tempInsight: InsightBase | null = null
    if (lastTempRow) {
      // Историческая средняя: те же даты ±3 дня, годы строго до года наблюдения.
      const year = lastTempRow.observedAt.slice(0, 4)
      const dates = seasonDates(lastTempRow.observedAt, SEASON_WINDOW_DAYS)
      const placeholders = dates.map(() => '?').join(', ')
      const historical = db
        .prepare(
          `SELECT avg(temperature) AS v
           FROM weather_observations
           WHERE location = ? AND temperature IS NOT NULL
             AND substr(observed_at, 1, 4) < ?
             AND substr(observed_at, 6, 5) IN (${placeholders})`,
        )
        .get(lastTempRow.location, year, ...dates) as { v: number | null }
      const years = db
        .prepare(
          `SELECT DISTINCT substr(observed_at, 1, 4) AS year
           FROM weather_observations
           WHERE location = ? AND substr(observed_at, 1, 4) < ?
           ORDER BY year`,
        )
        .all(lastTempRow.location, year) as Array<{ year: string }>
      tempInsight = tempVsHistoryInsight({
        location: lastTempRow.location,
        observedAt: lastTempRow.observedAt,
        lastTemp: lastTempRow.temperature,
        historicalAvg: historical.v,
        years: years.map((row) => row.year),
      })
    }

    return finalizeInsights([
      tempInsight,
      windiestHourInsight(windiest ?? null),
      airQualityInsight(lastAirRow ?? null),
    ])
  })
}
