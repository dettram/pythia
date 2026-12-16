/**
 * Общая форма наблюдения «Что заметил оракул».
 * У каждого домена свой GraphQL-тип (HnInsight, WeatherInsight…), но поля одинаковые:
 * id, kind, title, detail, significance, observedAt, refId, refLabel.
 * Правила — чистые функции над агрегатами (тестируются без базы),
 * агрегаты собирают резолверы доменов, результат кэшируется в процессе на 60 с.
 */

export type InsightKind = 'record' | 'change' | 'extreme' | 'anomaly' | 'fact'

export interface InsightBase {
  id: string
  kind: InsightKind
  title: string
  detail: string
  /** Важность 0–1: только для общего упорядочивания. */
  significance: number
  observedAt: string | null
  refId: string | null
  refLabel: string | null
}

export const INSIGHTS_TTL_MS = 60_000
export const INSIGHTS_MAX = 3

const cache = new Map<string, { at: number; value: InsightBase[] }>()

/** Кэш в процессе на 60 секунд: наблюдения пересчитываются не чаще раза в минуту. */
export function cachedInsights(key: string, compute: () => InsightBase[]): InsightBase[] {
  const hit = cache.get(key)
  const now = Date.now()
  if (hit && now - hit.at < INSIGHTS_TTL_MS) {
    return hit.value
  }
  const value = compute()
  cache.set(key, { at: now, value })
  return value
}

/** Оставляет не более трёх самых значимых наблюдений, порядок — от важного к менее важному. */
export function finalizeInsights(list: Array<InsightBase | null>): InsightBase[] {
  return list
    .filter((item): item is InsightBase => item !== null)
    .sort((a, b) => b.significance - a.significance)
    .slice(0, INSIGHTS_MAX)
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0
  }
  return Math.min(Math.max(value, 0), 1)
}

// Формат чисел ответа переехал в движок (oracle/format.ts, ADR-013): он нужен
// оракулу без доменов. Здесь — реэкспорт для наблюдений и экспорта списков.
export { formatRu, formatRate, formatSignedPct } from './oracle/format.js'

const MONTHS_GEN = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
]

/** '2026-12-07…' → '7 декабря'. */
export function formatDay(dateIso: string): string {
  const month = Number(dateIso.slice(5, 7))
  const day = Number(dateIso.slice(8, 10))
  return `${day} ${MONTHS_GEN[month - 1] ?? ''}`.trim()
}

/** '2026-12-02T23:00' → '2 декабря, 23:00'. */
export function formatDayTime(dateIso: string): string {
  const time = dateIso.slice(11, 16)
  return time ? `${formatDay(dateIso)}, ${time}` : formatDay(dateIso)
}

/**
 * Список «MM-DD» вокруг даты (±windowDays) — окно того же сезона в прошлые годы.
 * Строки, а не даты: сравнение идёт по substr(observed_at, 6, 5) в SQL.
 */
export function seasonDates(dateIso: string, windowDays = 3): string[] {
  const year = Number(dateIso.slice(0, 4))
  const month = Number(dateIso.slice(5, 7))
  const day = Number(dateIso.slice(8, 10))
  const base = Date.UTC(year, month - 1, day)
  const dates: string[] = []
  for (let offset = -windowDays; offset <= windowDays; offset += 1) {
    const moment = new Date(base + offset * 86_400_000)
    const mm = String(moment.getUTCMonth() + 1).padStart(2, '0')
    const dd = String(moment.getUTCDate()).padStart(2, '0')
    dates.push(`${mm}-${dd}`)
  }
  return dates
}
