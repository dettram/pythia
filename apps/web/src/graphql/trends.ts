import { gql, type TypedDocumentNode } from '@apollo/client'

import { formatPercent } from '../format'

/**
 * Дневные ряды источников и архив наблюдений. Документы — для строк тренда
 * на семи экранах источников и для переключателя «Сегодня · Вчера · …»
 * в панели «Что заметил оракул». Рядом с документами живут чистые функции
 * расчёта: изменение к предыдущему периоду, точки искры и подписи периода —
 * их покрывает trends.test.ts.
 */

/** Точка дневного ряда: день (YYYY-MM-DD) и значение; null — данных за день нет. */
export interface TrendPoint {
  day: string
  value: number | null
}

/** Окно сравнения строки тренда: последние семь дней против предыдущих семи. */
export const TREND_WINDOW_DAYS = 7

/** День строки в формате YYYY-MM-DD из момента времени (UTC). */
function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

function shiftDay(day: string, days: number): string {
  return isoDay(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000)
}

/**
 * Доля заполненности окна, ниже которой сравнение не показывается: окно из
 * одного-двух дней — ещё не неделя, и «+59 %» против одного дня — выдумка.
 * Порог — пять дней из семи: курсы ЕЦБ публикуются в рабочие дни (5 из 7),
 * и честный ряд не должен пропадать из-за выходных.
 */
export const MIN_WINDOW_FILL = 2 / 3

/**
 * Средние двух соседних окон завершённых дней: текущее — последние windowDays
 * дней перед сегодня, предыдущее — windowDays перед ним. Сравниваются только
 * завершённые дни: сегодняшний день неполный, утром счётчики дня занижены, и
 * процент гулял бы в течение суток; дни после сегодня (прогноз) тоже не в счёт.
 * Ряды, заканчивающиеся вчера (вики, курсы), сравниваются от последнего дня
 * данных. В каждом окне должно быть заполнено не меньше MIN_WINDOW_FILL дней,
 * иначе — null («данных мало»). today — день YYYY-MM-DD (UTC), как в рядах.
 */
function windowMeans(
  points: TrendPoint[],
  windowDays: number,
  today: string,
): { current: number; previous: number } | null {
  const complete = points.filter((point) => point.value != null && point.day < today)
  const lastPoint = complete[complete.length - 1]
  if (!lastPoint) {
    return null
  }
  const lastDay = lastPoint.day
  const mean = (from: string, to: string): number | null => {
    const values = complete
      .filter((point) => point.day >= from && point.day <= to)
      .map((point) => point.value ?? 0)
    if (values.length < Math.ceil(windowDays * MIN_WINDOW_FILL)) {
      return null
    }
    return values.reduce((sum, value) => sum + value, 0) / values.length
  }
  const current = mean(shiftDay(lastDay, -(windowDays - 1)), lastDay)
  const previous = mean(shiftDay(lastDay, -(windowDays * 2 - 1)), shiftDay(lastDay, -windowDays))
  return current == null || previous == null ? null : { current, previous }
}

/**
 * Изменение к предыдущему периоду, %: среднее текущего окна против среднего
 * предыдущего (правила окон — в windowMeans). Мало данных или нулевая база — null.
 */
export function periodChangePct(
  points: TrendPoint[],
  windowDays: number = TREND_WINDOW_DAYS,
  today: string = isoDay(Date.now()),
): number | null {
  const means = windowMeans(points, windowDays, today)
  if (means == null || !Number.isFinite(means.previous) || means.previous === 0) {
    return null
  }
  const pct = ((means.current - means.previous) / means.previous) * 100
  return Number.isFinite(pct) ? pct : null
}

/** Подпись периода сравнения: «к предыдущей неделе», «к предыдущим 30 дням». */
export function periodPhrase(windowDays: number = TREND_WINDOW_DAYS): string {
  if (windowDays === 7) {
    return 'к предыдущей неделе'
  }
  if (windowDays === 14) {
    return 'к предыдущим двум неделям'
  }
  return `к предыдущим ${windowDays} дням`
}

/** Подпись изменения: «+59 % к предыдущей неделе» · «без изменений» · «данных мало». */
export function changeCaption(pct: number | null, phrase: string = periodPhrase()): string {
  if (pct == null) {
    return 'данных мало'
  }
  const rounded = Number(pct.toFixed(1))
  if (rounded === 0) {
    return 'без изменений'
  }
  return `${formatPercent(pct)} ${phrase}`
}

/**
 * Разница средних двух окон в абсолютных единицах (current − previous).
 * Для шкал, пересекающих ноль (температура), процент — выдумка, честна разница.
 * Правила окон — в windowMeans.
 */
export function periodDelta(
  points: TrendPoint[],
  windowDays: number = TREND_WINDOW_DAYS,
  today: string = isoDay(Date.now()),
): number | null {
  const means = windowMeans(points, windowDays, today)
  return means ? means.current - means.previous : null
}

const deltaFormat = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})

/** Подпись разницы с единицей: «−3,1 °C к предыдущей неделе» · «без изменений». */
export function differenceCaption(
  delta: number | null,
  unit: string,
  phrase: string = periodPhrase(),
): string {
  if (delta == null) {
    return 'данных мало'
  }
  const rounded = Number(delta.toFixed(1))
  if (rounded === 0) {
    return 'без изменений'
  }
  const sign = rounded > 0 ? '+' : '−'
  return `${sign}${deltaFormat.format(Math.abs(rounded))} ${unit} ${phrase}`
}

export interface SparkCoord {
  x: number
  y: number
}

/** Геометрия строки тренда в пикселях её настоящей ширины и высоты. */
export interface SparkGeometry {
  /** Координаты всех точек ряда; null — дня без значения. */
  coords: Array<SparkCoord | null>
  /** Непрерывные участки завершённых дней — по ним идёт линия и область. */
  runs: SparkCoord[][]
  /** Индекс текущего, ещё не закончившегося дня: в тренд не входит. */
  liveIndex: number | null
  /** Ордината основания области. */
  baseline: number
}

/** Поля графика: по бокам — под точку, сверху — под маркер наведения. */
export const SPARK_PAD = { x: 2, top: 8, bottom: 6 } as const

/** У стабильной величины линия остаётся ровной: размах меньше 6 % не растягивается. */
const MIN_SPAN_SHARE = 0.06

/** Сегодня в формате YYYY-MM-DD: дни ряда считаются по UTC. */
export function utcToday(now: number = Date.now()): string {
  return isoDay(now)
}

/**
 * Точки графика: значения ряда в координаты SVG. x — по номеру точки (дни
 * ряда идут подряд), y — между минимумом и максимумом завершённых дней;
 * день без значения даёт null — линия рвётся, а не врёт. Текущий день
 * (если он последний в ряду) не участвует в шкале: он ещё не закончился,
 * и его неполное значение не должно сплющивать график.
 */
export function sparkGeometry(
  points: TrendPoint[],
  width: number,
  height: number,
  today?: string,
): SparkGeometry {
  const last = points.length - 1
  const liveIndex =
    today != null && last >= 0 && points[last]?.day === today && points[last]?.value != null
      ? last
      : null
  const settled = points
    .filter((point, index) => index !== liveIndex && point.value != null)
    .map((point) => point.value ?? 0)
  const scaleValues =
    settled.length > 0 ? settled : points.filter((p) => p.value != null).map((p) => p.value ?? 0)
  const baseline = height - SPARK_PAD.bottom
  if (scaleValues.length === 0) {
    return { coords: points.map(() => null), runs: [], liveIndex: null, baseline }
  }
  let min = Math.min(...scaleValues)
  let max = Math.max(...scaleValues)
  const magnitude = Math.max(Math.abs(min), Math.abs(max))
  if (max - min < magnitude * MIN_SPAN_SHARE) {
    const middle = (min + max) / 2
    min = middle - (magnitude * MIN_SPAN_SHARE) / 2
    max = middle + (magnitude * MIN_SPAN_SHARE) / 2
  }
  if (max === min) {
    min -= 1
    max += 1
  }
  const innerWidth = Math.max(width - SPARK_PAD.x * 2, 1)
  const innerHeight = Math.max(height - SPARK_PAD.top - SPARK_PAD.bottom, 1)
  const coords = points.map((point, index) => {
    if (point.value == null) {
      return null
    }
    const x =
      points.length === 1 ? width / 2 : SPARK_PAD.x + (innerWidth * index) / (points.length - 1)
    const share = Math.min(Math.max((point.value - min) / (max - min), 0), 1)
    return { x, y: SPARK_PAD.top + innerHeight * (1 - share) }
  })
  const runs: SparkCoord[][] = []
  let run: SparkCoord[] = []
  coords.forEach((coord, index) => {
    if (coord != null && index !== liveIndex) {
      run.push(coord)
    } else if (run.length > 0) {
      runs.push(run)
      run = []
    }
  })
  if (run.length > 0) {
    runs.push(run)
  }
  return { coords, runs, liveIndex, baseline }
}

const fixed = (value: number): string => String(Number(value.toFixed(2)))

/**
 * Плавная линия без выбросов за пределы данных: монотонная кубическая
 * интерполяция (касательные — взвешенное гармоническое среднее наклонов
 * соседних отрезков; на перегибе касательная горизонтальна).
 */
export function sparkPath(run: readonly SparkCoord[]): string {
  const first = run[0]
  if (first == null) {
    return ''
  }
  if (run.length === 1) {
    return `M ${fixed(first.x)} ${fixed(first.y)}`
  }
  const count = run.length
  const steps: number[] = []
  const slopes: number[] = []
  for (let index = 0; index < count - 1; index += 1) {
    const from = run[index]!
    const to = run[index + 1]!
    const step = to.x - from.x
    steps.push(step)
    slopes.push(step === 0 ? 0 : (to.y - from.y) / step)
  }
  const tangents: number[] = [slopes[0]!]
  for (let index = 1; index < count - 1; index += 1) {
    const before = slopes[index - 1]!
    const after = slopes[index]!
    if (before * after <= 0) {
      tangents.push(0)
      continue
    }
    const weightBefore = 2 * steps[index]! + steps[index - 1]!
    const weightAfter = steps[index]! + 2 * steps[index - 1]!
    tangents.push((weightBefore + weightAfter) / (weightBefore / before + weightAfter / after))
  }
  tangents.push(slopes[count - 2]!)
  const parts = [`M ${fixed(first.x)} ${fixed(first.y)}`]
  for (let index = 0; index < count - 1; index += 1) {
    const from = run[index]!
    const to = run[index + 1]!
    const third = steps[index]! / 3
    parts.push(
      `C ${fixed(from.x + third)} ${fixed(from.y + tangents[index]! * third)} ${fixed(to.x - third)} ${fixed(to.y - tangents[index + 1]! * third)} ${fixed(to.x)} ${fixed(to.y)}`,
    )
  }
  return parts.join(' ')
}

/** Область под участком линии: линия, вниз до основания, назад и замкнуть. */
export function sparkAreaPath(line: string, run: readonly SparkCoord[], baseline: number): string {
  const first = run[0]
  const last = run[run.length - 1]
  if (line === '' || first == null || last == null) {
    return ''
  }
  return `${line} L ${fixed(last.x)} ${fixed(baseline)} L ${fixed(first.x)} ${fixed(baseline)} Z`
}

/** Дни переключателя панели наблюдений: сколько назад и подпись. */
export interface ArchiveDayOption {
  daysAgo: number
  label: string
}

export const ARCHIVE_DAYS: readonly ArchiveDayOption[] = [
  { daysAgo: 0, label: 'Сегодня' },
  { daysAgo: 1, label: 'Вчера' },
  { daysAgo: 7, label: '7 дней назад' },
  { daysAgo: 14, label: '14 дней назад' },
]

/** Выбранный день переключателя: неизвестное значение откатывается к сегодня. */
export function archiveDayChoice(daysAgo: number): ArchiveDayOption {
  return (
    ARCHIVE_DAYS.find((option) => option.daysAgo === daysAgo) ?? { daysAgo: 0, label: 'Сегодня' }
  )
}

// ---------- Дневные ряды источников ----------

export interface HnTrendData {
  hnStoriesByDay: Array<{ day: string; stories: number }>
}

export const HN_TREND_QUERY: TypedDocumentNode<HnTrendData> = gql`
  query HnTrend {
    hnStoriesByDay(days: 30) {
      day
      stories
    }
  }
`

export interface WeatherTrendData {
  weatherDays: Array<{
    day: string
    avgTemperature: number | null
    maxWindSpeed: number | null
    precipitation: number | null
  }>
}

export interface LocationTrendVariables {
  location: string | null
}

export const WEATHER_TREND_QUERY: TypedDocumentNode<WeatherTrendData, LocationTrendVariables> = gql`
  query WeatherTrend($location: String) {
    weatherDays(location: $location, days: 30) {
      day
      avgTemperature
      maxWindSpeed
      precipitation
    }
  }
`

export interface AirTrendData {
  airDays: Array<{ day: string; avgAqi: number | null }>
}

export const AIR_TREND_QUERY: TypedDocumentNode<AirTrendData, LocationTrendVariables> = gql`
  query AirTrend($location: String) {
    airDays(location: $location, days: 30) {
      day
      avgAqi
    }
  }
`

export interface WikiTrendData {
  wikiViewsByDay: Array<{ day: string; views: number }>
}

export interface ProjectTrendVariables {
  project: string | null
}

export const WIKI_TREND_QUERY: TypedDocumentNode<WikiTrendData, ProjectTrendVariables> = gql`
  query WikiTrend($project: String) {
    wikiViewsByDay(project: $project, days: 30) {
      day
      views
    }
  }
`

export interface GeoTrendData {
  quakeDays: Array<{ day: string; events: number; maxMag: number | null }>
}

export const GEO_TREND_QUERY: TypedDocumentNode<GeoTrendData> = gql`
  query GeoTrend {
    quakeDays(days: 30) {
      day
      events
      maxMag
    }
  }
`

export interface EnergyTrendData {
  carbonDays: Array<{
    day: string
    avgActual: number | null
    avgForecast: number | null
    windShare: number | null
  }>
}

export const ENERGY_TREND_QUERY: TypedDocumentNode<EnergyTrendData> = gql`
  query EnergyTrend {
    carbonDays(days: 30) {
      day
      avgActual
      avgForecast
      windShare
    }
  }
`

export interface FxTrendData {
  fxDays: Array<{ day: string; rate: number | null }>
}

export interface CurrencyTrendVariables {
  currency: string
}

export const FX_TREND_QUERY: TypedDocumentNode<FxTrendData, CurrencyTrendVariables> = gql`
  query FxTrend($currency: String!) {
    fxDays(currency: $currency, days: 30) {
      day
      rate
    }
  }
`

// ---------- Архив наблюдений ----------

/** Запись архива: слепок наблюдения источника на день. */
export interface InsightLogEntry {
  id: string
  day: string
  source: {
    id: string
  }
  insightId: string
  kind: string
  title: string
  detail: string
  significance: number
  observedAt: string | null
  refId: string | null
  refLabel: string | null
}

export interface InsightLogData {
  insightLog: InsightLogEntry[]
}

export interface InsightLogVariables {
  daysAgo: number
}

export const INSIGHT_LOG_QUERY: TypedDocumentNode<InsightLogData, InsightLogVariables> = gql`
  query InsightLog($daysAgo: Int) {
    insightLog(daysAgo: $daysAgo) {
      id
      day
      source {
        id
      }
      insightId
      kind
      title
      detail
      significance
      observedAt
      refId
      refLabel
    }
  }
`

/** Идентификатор источника в архиве → домен навигации (экран источника). */
export const SOURCE_TO_DOMAIN: Record<string, string> = {
  'src-hn': 'hn',
  'src-weather': 'weather',
  'src-air': 'air',
  'src-wiki': 'wiki',
  'src-earthquakes': 'geo',
  'src-carbon': 'energy',
  'src-fx': 'finance',
}
