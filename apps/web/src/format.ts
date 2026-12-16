export const numberFormat = new Intl.NumberFormat('ru-RU')

export const compactFormat = new Intl.NumberFormat('ru-RU', {
  notation: 'compact',
  maximumFractionDigits: 1,
})

const dateTimeFormat = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})

/** Форматтеры дробных чисел по числу знаков — создаются лениво и один раз. */
const fractionFormats = new Map<number, Intl.NumberFormat>()

function fractionFormat(digits: number): Intl.NumberFormat {
  let formatter = fractionFormats.get(digits)
  if (!formatter) {
    formatter = new Intl.NumberFormat('ru-RU', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })
    fractionFormats.set(digits, formatter)
  }
  return formatter
}

export function formatDateTime(iso: string | null): string | null {
  if (!iso) {
    return null
  }
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : dateTimeFormat.format(date)
}

const MONTHS_SHORT = [
  'янв',
  'фев',
  'мар',
  'апр',
  'мая',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек',
] as const

const LOCATION_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/

/**
 * Локальное время локации из «наивной» ISO-строки: сборщик погоды просит
 * Open-Meteo отдать время уже в поясе локации («2024-01-01T13:00»), поэтому
 * форматируем компоненты строки как есть, без перевода часовых поясов.
 * «2026-12-07T13:00» → «7 дек, 13:00».
 */
export function formatLocationTime(value: string | null): string | null {
  if (!value) {
    return null
  }
  const match = LOCATION_TIME_PATTERN.exec(value)
  if (!match) {
    return null
  }
  const month = MONTHS_SHORT[Number(match[2]) - 1]
  const day = Number(match[3])
  const hour = match[4]
  const minute = match[5]
  if (!month || Number.isNaN(day)) {
    return null
  }
  return `${day} ${month}, ${hour}:${minute}`
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})/

/** Значение с поясом: «…Z» или «…+03:00» — абсолютный момент, а не наивное время. */
const ZONED_TAIL_PATTERN = /(?:Z|[+-]\d{2}:?\d{2})$/

const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

/**
 * Относительное время в прошлом: «только что», «5 минут назад», «2 часа назад»,
 * «вчера», «3 дня назад». Будущее и старше недели — null: вызывающий покажет
 * абсолютное время. Момент сравнения передаётся явно — для тестов.
 */
export function formatRelativeTime(iso: string | null, now: Date = new Date()): string | null {
  if (!iso) {
    return null
  }
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return null
  }
  const diff = now.getTime() - date.getTime()
  if (diff < 0) {
    return null
  }
  if (diff < MINUTE_MS) {
    return 'только что'
  }
  if (diff < HOUR_MS) {
    const minutes = Math.floor(diff / MINUTE_MS)
    return `${formatCount(minutes, ['минуту', 'минуты', 'минут'])} назад`
  }
  if (diff < DAY_MS) {
    const hours = Math.floor(diff / HOUR_MS)
    return `${formatCount(hours, ['час', 'часа', 'часов'])} назад`
  }
  // Календарные сутки, а не полные 24 часа: сбор вчера вечером — «вчера».
  const startOfDay = (value: Date): number =>
    new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime()
  const dayDiff = Math.round((startOfDay(now) - startOfDay(date)) / DAY_MS)
  if (dayDiff === 1) {
    return 'вчера'
  }
  if (dayDiff > 1 && dayDiff < 7) {
    return `${formatCount(dayDiff, ['день', 'дня', 'дней'])} назад`
  }
  return null
}

/**
 * Относительное время с честным откатом к абсолютному: будущее время и записи
 * старше недели показываются как «08.12 09:30», пустое — null.
 */
export function formatTimeAgo(iso: string | null, now: Date = new Date()): string | null {
  return formatRelativeTime(iso, now) ?? formatDateTime(iso)
}

/**
 * Длительность сбора: «840 мс», «2,4 с», «1 мин 5 с», «1 ч 12 мин»;
 * незавершённый запуск (null) — прочерк.
 */
export function formatDuration(ms: number | null): string {
  if (ms == null) {
    return '—'
  }
  if (ms < 1000) {
    return `${Math.round(ms)} мс`
  }
  if (ms < MINUTE_MS) {
    return `${formatFraction(ms / 1000, 1)} с`
  }
  const totalSeconds = Math.round(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (ms < HOUR_MS) {
    return seconds === 0 ? `${minutes} мин` : `${minutes} мин ${seconds} с`
  }
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours} ч` : `${hours} ч ${rest} мин`
}

/**
 * Свежесть данных источника («данные до …»): форма значения в БД задаёт формат —
 * у дневных источников дата («7 дек»), у почасовых наивное время локации
 * («7 дек, 23:00»), значения с поясом показываются в местном времени.
 */
export function formatDataUntil(value: string | null): string | null {
  if (!value) {
    return null
  }
  if (ZONED_TAIL_PATTERN.test(value)) {
    return formatDateTime(value)
  }
  if (LOCATION_TIME_PATTERN.test(value)) {
    return formatLocationTime(value)
  }
  if (DATE_PATTERN.test(value)) {
    return formatDate(value)
  }
  return value
}

/**
 * Дата без времени из БД («2026-11-30») → «30 ноя»: компоненты строки как есть,
 * без перевода часовых поясов — календарные даты не привязаны к моменту суток.
 */
export function formatDate(value: string | null): string | null {
  if (!value) {
    return null
  }
  const match = DATE_PATTERN.exec(value)
  if (!match) {
    return null
  }
  const month = MONTHS_SHORT[Number(match[2]) - 1]
  const day = Number(match[3])
  if (!month || Number.isNaN(day)) {
    return null
  }
  return `${day} ${month}`
}

export function formatNumber(value: number | null): string {
  return value == null ? '—' : numberFormat.format(value)
}

export function formatCompact(value: number | null): string {
  return value == null ? '—' : compactFormat.format(value)
}

/** Intl ставит дефис; в русском наборе нужен типографский минус. */
function withMinus(text: string): string {
  return text.replace('-', '−')
}

/** Дробное число с фиксированной точностью и запятой: 12.34 → «12,3». */
export function formatFraction(value: number | null, digits = 1): string {
  return value == null ? '—' : withMinus(fractionFormat(digits).format(value))
}

/** Русское склонение: plural(2, ['история', 'истории', 'историй']) → «2 истории». */
export function plural(value: number, forms: [one: string, few: string, many: string]): string {
  const abs = Math.abs(value) % 100
  const last = abs % 10
  if (abs > 10 && abs < 20) {
    return forms[2]
  }
  if (last > 1 && last < 5) {
    return forms[1]
  }
  if (last === 1) {
    return forms[0]
  }
  return forms[2]
}

export function formatCount(value: number, forms: [string, string, string]): string {
  return `${numberFormat.format(value)} ${plural(value, forms)}`
}

export function formatTemperature(value: number | null): string {
  return value == null ? '—' : `${withMinus(fractionFormat(1).format(value))} °C`
}

/** Процент со знаком: 2.34 → «+2,3 %», −2.93 → «−2,9 %», без значения — прочерк. */
export function formatPercent(value: number | null, digits = 1): string {
  if (value == null) {
    return '—'
  }
  const text = fractionFormat(digits).format(Math.abs(value))
  // Доли процента, округлившиеся до нуля, знак не несут: «0,0 %», а не «−0,0 %».
  const rounded = Number(text.replace(',', '.'))
  const sign = rounded === 0 ? '' : value > 0 ? '+' : '−'
  return `${sign}${text} %`
}

/** Родительный падеж при числительном: «из 1 источника», «из 3 источников». */
export function genitiveForm(value: number, one: string, many: string): string {
  const abs = Math.abs(value)
  return abs % 10 === 1 && abs % 100 !== 11 ? one : many
}
