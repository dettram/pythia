import { formatDate, formatFraction, formatLocationTime, numberFormat } from './format'

/**
 * Чистые помощники экранов источников — воздух, землетрясения, энергия и
 * курсы. Без React и Apollo: только преобразования данных, их покрывает
 * sources.test.ts. Тон полос и меток — цвета существующих токенов.
 */

/** Русские подписи статусов источника и запуска коллектора — одни и те же бейджи. */
export const SOURCE_STATUS_LABELS: Record<string, string> = {
  OK: 'собрано',
  RUNNING: 'идёт сбор',
  FAILED: 'сбой',
  NEVER: 'нет данных',
  SKIPPED: 'пауза',
}

// ---------- Воздух ----------

/**
 * Класс индекса качества воздуха по европейской шкале: 40+ — умеренно,
 * 60+ — плохо. Тон — цвет токена (warn/danger), как у температуры погоды.
 */
export function airAqiClass(aqi: number | null): string {
  if (aqi != null && aqi >= 60) {
    return 'aqi aqi--poor'
  }
  if (aqi != null && aqi >= 40) {
    return 'aqi aqi--moderate'
  }
  return 'aqi'
}

// ---------- Землетрясения ----------

/** Метка магнитуды: «М 4,7»; без значения — прочерк. */
export function quakeMagText(mag: number | null): string {
  return mag == null ? 'М —' : `М ${formatFraction(mag, 1)}`
}

export interface QuakeMetaSource {
  mag: number | null
  time: string | null
  tsunami: boolean
  /** Глубина очага, км; поле появилось позже остальных — может отсутствовать. */
  depth?: number | null
}

/** Глубина очага: «глубина 10,3 км»; без значения — прочерк. */
export function quakeDepthText(depth: number | null | undefined): string {
  return depth == null ? 'глубина —' : `глубина ${formatFraction(depth, 1)} км`
}

/** Строка мета события: магнитуда · время (UTC) · глубина · угроза цунами, без пустых частей. */
export function quakeMetaText(item: QuakeMetaSource): string {
  return [
    quakeMagText(item.mag),
    item.time == null ? null : `${formatLocationTime(item.time) ?? item.time} UTC`,
    quakeDepthText(item.depth),
    item.tsunami ? 'угроза цунами' : null,
  ]
    .filter((part): part is string => part != null)
    .join(' · ')
}

// ---------- Энергия ----------

const FUEL_LABELS: Record<string, string> = {
  wind: 'ветер',
  gas: 'газ',
  nuclear: 'атом',
  biomass: 'биомасса',
  imports: 'импорт',
  other: 'прочее',
  hydro: 'гидро',
  solar: 'солнце',
  coal: 'уголь',
}

/** Русское название вида топлива; незнакомое — как в данных. */
export function fuelLabel(fuel: string): string {
  return FUEL_LABELS[fuel] ?? fuel
}

const CARBON_INDEX_LABELS: Record<string, string> = {
  low: 'низкий',
  moderate: 'умеренный',
  high: 'высокий',
  'very high': 'очень высокий',
}

export function carbonIndexLabel(index: string | null): string {
  if (index == null) {
    return '—'
  }
  return CARBON_INDEX_LABELS[index] ?? index
}

/** Тон категории индекса цветом токена: low — ok, very high — danger. */
export function carbonIndexClass(index: string | null): string {
  switch (index) {
    case 'low':
      return 'cidx cidx--low'
    case 'moderate':
      return 'cidx cidx--moderate'
    case 'high':
      return 'cidx cidx--high'
    case 'very high':
      return 'cidx cidx--very-high'
    default:
      return 'cidx'
  }
}

export interface FuelMixPart {
  fuel: string
  /** Доля интервала, %. */
  perc?: number | null
  /** Средняя доля за период, %. */
  avgPerc?: number | null
}

/** Доля вида топлива для полосы: средняя за период или доля интервала. */
export function fuelShare(part: FuelMixPart): number {
  return part.avgPerc ?? part.perc ?? 0
}

/** Состав генерации: по убыванию доли, чтобы полоса читалась сверху. */
export function sortFuelMix<T extends FuelMixPart>(mix: readonly T[]): T[] {
  return [...mix].sort((a, b) => fuelShare(b) - fuelShare(a))
}

/** Цвета полос — пять токенов по кругу: акцент, ok, info, warn, muted. */
const MIX_TONES = ['acc', 'ok', 'info', 'warn', 'muted'] as const

export function mixBarClass(index: number): string {
  return `mix__bar mix__bar--${MIX_TONES[index % MIX_TONES.length]}`
}

// ---------- Курсы ----------

/** Хост из адреса источника: «https://a.b/path» → «a.b»; без адреса — null. */
export function sourceHost(url: string | null): string | null {
  if (!url) {
    return null
  }
  try {
    return new URL(url).host
  } catch {
    return null
  }
}

/**
 * Изменение за день в процентах: (текущий − предыдущий) / предыдущий × 100.
 * Без одной из котировок или при нулевой предыдущей — null.
 */
export function dayChangePct(previous: number | null, current: number | null): number | null {
  if (previous == null || current == null || previous === 0) {
    return null
  }
  return ((current - previous) / previous) * 100
}

/** День котировки «2026-12-07» → «7 дек», иначе — строка как есть. */
export function fxDayText(date: string | null): string {
  return formatDate(date) ?? date ?? '—'
}

// ---------- Главный экран ----------

/** «7 из 7»: сколько источников собрано без ошибок из общего числа. */
export function ratioText(ok: number, total: number): string {
  return `${numberFormat.format(ok)} из ${numberFormat.format(total)}`
}

// ---------- Энергия: ближайшее чистое время ----------

export interface CleanSlotSource {
  /** Время начала интервала (ISO 8601). */
  intervalFrom: string
  /** Прогноз интенсивности, гСО₂/кВт·ч. */
  forecast: number | null
}

/** Окно «ближайших суток», мс. */
export const CLEAN_WINDOW_MS = 24 * 60 * 60 * 1000

/**
 * Метка времени в формате хранения интервалов — минуты и суффикс пояса,
 * чтобы строковые границы окна совпадали с данными: Date → «2026-12-08T09:30Z».
 */
export function utcMinuteStamp(date: Date): string {
  return `${date.toISOString().slice(0, 16)}Z`
}

/**
 * Ближайшее чистое время: интервал, начинающийся в ближайшие сутки от now,
 * с наименьшим прогнозом; при равном прогнозе — самый ранний. Прошедшие
 * интервалы и записи без прогноза мимо. Прогнозных записей в окне нет — null
 * (вызывающий покажет прочерк).
 */
export function pickCleanInterval<T extends CleanSlotSource>(
  items: readonly T[],
  now: Date,
): T | null {
  const start = now.getTime()
  const end = start + CLEAN_WINDOW_MS
  let best: T | null = null
  let bestForecast = Number.POSITIVE_INFINITY
  for (const item of items) {
    const from = new Date(item.intervalFrom).getTime()
    if (Number.isNaN(from) || from < start || from > end || item.forecast == null) {
      continue
    }
    if (item.forecast < bestForecast) {
      best = item
      bestForecast = item.forecast
    }
  }
  return best
}

/**
 * Время чистого интервала с сутками по UTC: «сегодня, 14:00», «завтра, 02:00»;
 * дальше суток — «10 дек, 14:00». Мусор — null.
 */
export function cleanSlotText(intervalFrom: string, now: Date): string | null {
  const date = new Date(intervalFrom)
  if (Number.isNaN(date.getTime())) {
    return null
  }
  const utcDay = (value: Date): number =>
    Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate())
  const clock = `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`
  const days = (utcDay(date) - utcDay(now)) / 86_400_000
  if (days === 0) {
    return `сегодня, ${clock}`
  }
  if (days === 1) {
    return `завтра, ${clock}`
  }
  return formatLocationTime(intervalFrom)
}
