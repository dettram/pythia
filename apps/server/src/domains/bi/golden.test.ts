/**
 * Golden-набор BI-ядра Pythia (спринт B0, ADR-021): эталонные вопросы и
 * структурные запросы проверяются против НЕЗАВИСИМОГО расчёта на JS по сырым
 * строкам демо-базы (better-sqlite3 readonly). Компилятор/движок для эталона
 * не используются. Ворота — «0 неверных» на наборе и честные отказы.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { DEMO_SALES_FILE } from './demo.js'
import { BiService } from './service.js'
import type { BiPeriodInput } from './types.js'

const NOW = Date.parse('2026-12-17T12:00:00.000Z')
const TODAY = '2026-12-17'
const DAY_MS = 86_400_000

type MetricId =
  | 'sales.revenue'
  | 'sales.orders'
  | 'sales.units'
  | 'sales.avg_check'
  | 'sales.profit'
  | 'sales.margin'
  | 'sales.discount'
  | 'sales.customers'
  | 'sales.avg_units'
  | 'sales.avg_price'

type DimId = 'region' | 'product' | 'channel'

const METRIC_IDS: readonly MetricId[] = [
  'sales.revenue',
  'sales.orders',
  'sales.units',
  'sales.avg_check',
  'sales.profit',
  'sales.margin',
  'sales.discount',
  'sales.customers',
  'sales.avg_units',
  'sales.avg_price',
]

/** Целочисленные метрики: допуск 0; остальные — 0.01. */
const INT_METRICS = new Set<MetricId>(['sales.orders', 'sales.units', 'sales.customers'])

interface RawRow {
  order_id: string
  order_date: string
  customer_id: string
  region: string
  product: string
  channel: string
  quantity: number
  amount: number
  discount: number
  cost: number
  profit: number
}

interface RefFilter {
  dimension: DimId
  values: string[]
}

interface DateWindow {
  from: string
  to: string
}

// ---------- Независимый эталон: календарь, фильтры, агрегаты, срезы ----------

function shiftDay(day: string, delta: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + delta * DAY_MS).toISOString().slice(0, 10)
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/** Границы периода: инклюзивные дни 'YYYY-MM-DD' (без '~' движка). */
function refRange(period: BiPeriodInput): DateWindow {
  switch (period.kind) {
    case 'today':
      return { from: TODAY, to: TODAY }
    case 'yesterday': {
      const day = shiftDay(TODAY, -1)
      return { from: day, to: day }
    }
    case 'lastDays': {
      const days = period.days ?? 7
      return { from: shiftDay(TODAY, -(days - 1)), to: TODAY }
    }
    case 'month': {
      const year = period.year ?? 2026
      const month = period.month ?? 12
      const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
      return { from: `${year}-${pad2(month)}-01`, to: `${year}-${pad2(month)}-${pad2(last)}` }
    }
    case 'year': {
      const year = period.year ?? 2026
      return { from: `${year}-01-01`, to: `${year}-12-31` }
    }
  }
}

/** Предыдущее окно той же длины для дневных периодов (today/yesterday/lastDays). */
function refPrevious(range: DateWindow): DateWindow {
  const length =
    Math.round(
      (Date.parse(`${range.to}T00:00:00.000Z`) - Date.parse(`${range.from}T00:00:00.000Z`)) /
        DAY_MS,
    ) + 1
  return { from: shiftDay(range.from, -length), to: shiftDay(range.to, -length) }
}

/** Предыдущий календарный период для month/year (ровно прошлый месяц/год). */
function refPreviousForPeriod(period: BiPeriodInput, range: DateWindow): DateWindow {
  if (period.kind === 'month') {
    const year = period.year ?? 2026
    const month = period.month ?? 12
    const prevYear = month === 1 ? year - 1 : year
    const prevMonth = month === 1 ? 12 : month - 1
    const last = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate()
    return {
      from: `${prevYear}-${pad2(prevMonth)}-01`,
      to: `${prevYear}-${pad2(prevMonth)}-${pad2(last)}`,
    }
  }
  if (period.kind === 'year') {
    const year = (period.year ?? 2026) - 1
    return { from: `${year}-01-01`, to: `${year}-12-31` }
  }
  return refPrevious(range)
}

let tempDir = ''
let service: BiService
let rows: RawRow[] = []
let savedRegistryPath: string | undefined

beforeAll(() => {
  savedRegistryPath = process.env.BI_REGISTRY_PATH
  delete process.env.BI_REGISTRY_PATH
  tempDir = mkdtempSync(join(tmpdir(), 'pythia-bi-golden-'))
  service = new BiService({ baseDir: tempDir, nowMs: () => NOW })
  const db = new Database(join(tempDir, DEMO_SALES_FILE), {
    readonly: true,
    fileMustExist: true,
  })
  try {
    rows = db.prepare('SELECT * FROM sales').all() as unknown as RawRow[]
  } finally {
    db.close()
  }
})

afterAll(() => {
  service?.close()
  if (savedRegistryPath === undefined) {
    delete process.env.BI_REGISTRY_PATH
  } else {
    process.env.BI_REGISTRY_PATH = savedRegistryPath
  }
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true })
  }
})

function inRange(row: RawRow, range: DateWindow): boolean {
  const day = row.order_date.slice(0, 10)
  return day >= range.from && day <= range.to
}

function filterRows(range: DateWindow, filters: readonly RefFilter[]): RawRow[] {
  return rows.filter((row) => {
    if (!inRange(row, range)) return false
    for (const filter of filters) {
      if (!filter.values.includes(row[filter.dimension])) return false
    }
    return true
  })
}

function sumOf(subset: readonly RawRow[], pick: (row: RawRow) => number): number {
  let total = 0
  for (const row of subset) total += pick(row)
  return total
}

/**
 * Эталонный агрегат. Пустая выборка: sum/count/countDistinct — честный 0,
 * avg/ratio — null (как и в контракте движка, без выдуманного нуля).
 */
function refAggregate(metric: MetricId, subset: readonly RawRow[]): number | null {
  const empty = subset.length === 0
  switch (metric) {
    case 'sales.revenue':
      return sumOf(subset, (row) => row.amount)
    case 'sales.orders':
      return subset.length
    case 'sales.units':
      return sumOf(subset, (row) => row.quantity)
    case 'sales.avg_check':
      return empty ? null : sumOf(subset, (row) => row.amount) / subset.length
    case 'sales.profit':
      return sumOf(subset, (row) => row.profit)
    case 'sales.margin': {
      const amount = sumOf(subset, (row) => row.amount)
      if (empty || amount === 0) return null
      return (100 * sumOf(subset, (row) => row.profit)) / amount
    }
    case 'sales.discount':
      return sumOf(subset, (row) => row.discount)
    case 'sales.customers':
      return new Set(subset.map((row) => row.customer_id)).size
    case 'sales.avg_units':
      return empty ? null : sumOf(subset, (row) => row.quantity) / subset.length
    case 'sales.avg_price': {
      const quantity = sumOf(subset, (row) => row.quantity)
      if (empty || quantity === 0) return null
      return sumOf(subset, (row) => row.amount) / quantity
    }
  }
}

function refValueForRange(
  metric: MetricId,
  range: DateWindow,
  filters: readonly RefFilter[],
): number | null {
  return refAggregate(metric, filterRows(range, filters))
}

function refValue(
  metric: MetricId,
  period: BiPeriodInput,
  filters: readonly RefFilter[] = [],
): number | null {
  return refValueForRange(metric, refRange(period), filters)
}

function refChange(
  metric: MetricId,
  period: BiPeriodInput,
  filters: readonly RefFilter[] = [],
): number | null {
  const current = refValue(metric, period, filters)
  const previous = refValueForRange(metric, refPreviousForPeriod(period, refRange(period)), filters)
  if (current == null || previous == null || previous === 0) return null
  return ((current - previous) / Math.abs(previous)) * 100
}

interface RefGroupItem {
  value: string
  rawValue: number
}

function refGrouped(
  metric: MetricId,
  period: BiPeriodInput,
  filters: readonly RefFilter[],
  groupBy: DimId,
  order: 'desc' | 'asc',
  limit: number,
): RefGroupItem[] {
  const subset = filterRows(refRange(period), filters)
  const buckets = new Map<string, RawRow[]>()
  for (const row of subset) {
    const key = row[groupBy]
    const bucket = buckets.get(key)
    if (bucket == null) buckets.set(key, [row])
    else bucket.push(row)
  }
  const items: RefGroupItem[] = []
  for (const [value, bucket] of buckets) {
    const raw = refAggregate(metric, bucket)
    if (raw == null) continue
    items.push({ value, rawValue: raw })
  }
  items.sort((left, right) =>
    order === 'asc' ? left.rawValue - right.rawValue : right.rawValue - left.rawValue,
  )
  return items.slice(0, limit)
}

// ---------- Контракт эталонного вопроса ----------

interface AskAnswerCase {
  kind: 'answer'
  question: string
  metric: MetricId
  period: BiPeriodInput
  filters?: RefFilter[]
  action?: 'value' | 'change'
  groupBy?: DimId | null
  order?: 'desc' | 'asc'
  limit?: number
}

interface AskRefuseCase {
  kind: 'refuse'
  question: string
  reasonIncludes?: string
}

type AskCase = AskAnswerCase | AskRefuseCase

const TODAY_P: BiPeriodInput = { kind: 'today' }
const YESTERDAY_P: BiPeriodInput = { kind: 'yesterday' }
const LAST7: BiPeriodInput = { kind: 'lastDays', days: 7 }
const LAST14: BiPeriodInput = { kind: 'lastDays', days: 14 }
const LAST30: BiPeriodInput = { kind: 'lastDays', days: 30 }
const LAST90: BiPeriodInput = { kind: 'lastDays', days: 90 }
const NOV_2026: BiPeriodInput = { kind: 'month', year: 2026, month: 11 }
const YEAR_2026: BiPeriodInput = { kind: 'year', year: 2026 }

const ASK_CASES: readonly AskCase[] = [
  // --- Все 10 метрик: значения и периоды ---
  {
    kind: 'answer',
    question: 'какая выручка за сегодня?',
    metric: 'sales.revenue',
    period: TODAY_P,
  },
  {
    kind: 'answer',
    question: 'сколько заказов за сегодня?',
    metric: 'sales.orders',
    period: TODAY_P,
  },
  {
    kind: 'answer',
    question: 'сколько продано товаров за сегодня?',
    metric: 'sales.units',
    period: TODAY_P,
  },
  {
    kind: 'answer',
    question: 'какой средний чек за вчера?',
    metric: 'sales.avg_check',
    period: YESTERDAY_P,
  },
  {
    kind: 'answer',
    question: 'какая прибыль за последние 7 дней?',
    metric: 'sales.profit',
    period: LAST7,
  },
  {
    kind: 'answer',
    question: 'какая маржинальность за ноябрь 2026?',
    metric: 'sales.margin',
    period: NOV_2026,
  },
  {
    kind: 'answer',
    question: 'какие скидки за 14 дней?',
    metric: 'sales.discount',
    period: LAST14,
  },
  {
    kind: 'answer',
    question: 'сколько клиентов за 30 дней?',
    metric: 'sales.customers',
    period: LAST30,
  },
  {
    kind: 'answer',
    question: 'какое среднее количество товаров в заказе за 30 дней?',
    metric: 'sales.avg_units',
    period: LAST30,
  },
  {
    kind: 'answer',
    question: 'какая средняя цена за ноябрь?',
    metric: 'sales.avg_price',
    period: NOV_2026,
  },

  // --- Периоды: год, прошлый месяц, умолчание, неделя, квартал, явный год ---
  {
    kind: 'answer',
    question: 'какая выручка за этот год?',
    metric: 'sales.revenue',
    period: YEAR_2026,
  },
  {
    kind: 'answer',
    question: 'какая выручка за прошлый месяц?',
    metric: 'sales.revenue',
    period: NOV_2026,
  },
  { kind: 'answer', question: 'какая выручка?', metric: 'sales.revenue', period: LAST30 },
  {
    kind: 'answer',
    question: 'какая выручка за неделю?',
    metric: 'sales.revenue',
    period: LAST7,
  },
  {
    kind: 'answer',
    question: 'какая выручка за квартал?',
    metric: 'sales.revenue',
    period: LAST90,
  },
  {
    kind: 'answer',
    question: 'сколько заказов за 2026 год?',
    metric: 'sales.orders',
    period: YEAR_2026,
  },

  // --- Измерение «регион»: все значения и падежи ---
  {
    kind: 'answer',
    question: 'какая выручка в Москве за сегодня?',
    metric: 'sales.revenue',
    period: TODAY_P,
    filters: [{ dimension: 'region', values: ['moscow'] }],
  },
  {
    kind: 'answer',
    question: 'какая выручка в Санкт-Петербурге за вчера?',
    metric: 'sales.revenue',
    period: YESTERDAY_P,
    filters: [{ dimension: 'region', values: ['spb'] }],
  },
  {
    kind: 'answer',
    question: 'какая выручка на Урале за 7 дней?',
    metric: 'sales.revenue',
    period: LAST7,
    filters: [{ dimension: 'region', values: ['ural'] }],
  },
  {
    kind: 'answer',
    question: 'какая выручка в Сибири за 14 дней?',
    metric: 'sales.revenue',
    period: LAST14,
    filters: [{ dimension: 'region', values: ['siberia'] }],
  },

  // --- Измерение «товар»: все значения ---
  {
    kind: 'answer',
    question: 'какая выручка по ноутбукам за 30 дней?',
    metric: 'sales.revenue',
    period: LAST30,
    filters: [{ dimension: 'product', values: ['laptop'] }],
  },
  {
    kind: 'answer',
    question: 'какие заказы по мониторам за 30 дней?',
    metric: 'sales.orders',
    period: LAST30,
    filters: [{ dimension: 'product', values: ['monitor'] }],
  },
  {
    kind: 'answer',
    question: 'какая прибыль по клавиатурам за ноябрь 2026?',
    metric: 'sales.profit',
    period: NOV_2026,
    filters: [{ dimension: 'product', values: ['keyboard'] }],
  },
  {
    kind: 'answer',
    question: 'какая выручка по принтерам за этот год?',
    metric: 'sales.revenue',
    period: YEAR_2026,
    filters: [{ dimension: 'product', values: ['printer'] }],
  },

  // --- Измерение «канал»: все значения и синонимы ---
  {
    kind: 'answer',
    question: 'какая выручка в Онлайне за сегодня?',
    metric: 'sales.revenue',
    period: TODAY_P,
    filters: [{ dimension: 'channel', values: ['online'] }],
  },
  {
    kind: 'answer',
    question: 'сколько заказов в рознице за 7 дней?',
    metric: 'sales.orders',
    period: LAST7,
    filters: [{ dimension: 'channel', values: ['retail'] }],
  },
  {
    kind: 'answer',
    question: 'какая выручка по партнёрам за 30 дней?',
    metric: 'sales.revenue',
    period: LAST30,
    filters: [{ dimension: 'channel', values: ['partners'] }],
  },

  // --- Несколько значений и несколько измерений ---
  {
    kind: 'answer',
    question: 'какая выручка в Москве и Санкт-Петербурге за вчера?',
    metric: 'sales.revenue',
    period: YESTERDAY_P,
    filters: [{ dimension: 'region', values: ['moscow', 'spb'] }],
  },
  {
    kind: 'answer',
    question: 'какая выручка в Москве по ноутбукам онлайн за 30 дней?',
    metric: 'sales.revenue',
    period: LAST30,
    filters: [
      { dimension: 'region', values: ['moscow'] },
      { dimension: 'product', values: ['laptop'] },
      { dimension: 'channel', values: ['online'] },
    ],
  },
  {
    kind: 'answer',
    question: 'сколько заказов в Сибири в рознице за прошлый месяц?',
    metric: 'sales.orders',
    period: NOV_2026,
    filters: [
      { dimension: 'region', values: ['siberia'] },
      { dimension: 'channel', values: ['retail'] },
    ],
  },

  // --- Срезы: рейтинги по каждому измерению, топ-3, asc, «по ...» ---
  {
    kind: 'answer',
    question: 'какой регион дал больше всего выручки за последние 30 дней?',
    metric: 'sales.revenue',
    period: LAST30,
    groupBy: 'region',
    order: 'desc',
    limit: 5,
  },
  {
    kind: 'answer',
    question: 'какой товар самый прибыльный за последние 30 дней?',
    metric: 'sales.profit',
    period: LAST30,
    groupBy: 'product',
    order: 'desc',
    limit: 5,
  },
  {
    kind: 'answer',
    question: 'какой канал дал больше всего заказов за 7 дней?',
    metric: 'sales.orders',
    period: LAST7,
    groupBy: 'channel',
    order: 'desc',
    limit: 5,
  },
  {
    kind: 'answer',
    question: 'топ-3 региона по выручке за последние 30 дней',
    metric: 'sales.revenue',
    period: LAST30,
    groupBy: 'region',
    order: 'desc',
    limit: 3,
  },
  {
    kind: 'answer',
    question: 'топ-3 товара по прибыли за ноябрь 2026',
    metric: 'sales.profit',
    period: NOV_2026,
    groupBy: 'product',
    order: 'desc',
    limit: 3,
  },
  {
    kind: 'answer',
    question: 'топ-3 канала по заказам за этот год',
    metric: 'sales.orders',
    period: YEAR_2026,
    groupBy: 'channel',
    order: 'desc',
    limit: 3,
  },
  {
    kind: 'answer',
    question: 'какой регион дал меньше всего выручки за последние 30 дней?',
    metric: 'sales.revenue',
    period: LAST30,
    groupBy: 'region',
    order: 'asc',
    limit: 5,
  },
  {
    kind: 'answer',
    question: 'какой товар дал меньше всего прибыли за последние 30 дней?',
    metric: 'sales.profit',
    period: LAST30,
    groupBy: 'product',
    order: 'asc',
    limit: 5,
  },
  {
    kind: 'answer',
    question: 'какой канал дал меньше всего заказов за 30 дней?',
    metric: 'sales.orders',
    period: LAST30,
    groupBy: 'channel',
    order: 'asc',
    limit: 5,
  },
  {
    kind: 'answer',
    question: 'выручка по каналам за 7 дней',
    metric: 'sales.revenue',
    period: LAST7,
    groupBy: 'channel',
    order: 'desc',
    limit: 5,
  },
  {
    kind: 'answer',
    question: 'заказы по регионам за 14 дней',
    metric: 'sales.orders',
    period: LAST14,
    groupBy: 'region',
    order: 'desc',
    limit: 5,
  },
  {
    kind: 'answer',
    question: 'прибыль по товарам за ноябрь 2026',
    metric: 'sales.profit',
    period: NOV_2026,
    groupBy: 'product',
    order: 'desc',
    limit: 5,
  },
  {
    kind: 'answer',
    question: 'выручка в Москве по каналам за 30 дней',
    metric: 'sales.revenue',
    period: LAST30,
    filters: [{ dimension: 'region', values: ['moscow'] }],
    groupBy: 'channel',
    order: 'desc',
    limit: 5,
  },

  // --- Изменение к предыдущему периоду (процент) ---
  {
    kind: 'answer',
    question: 'как изменилась выручка за сегодня?',
    metric: 'sales.revenue',
    period: TODAY_P,
    action: 'change',
  },
  {
    kind: 'answer',
    question: 'на сколько выросла прибыль за вчера?',
    metric: 'sales.profit',
    period: YESTERDAY_P,
    action: 'change',
  },
  {
    kind: 'answer',
    question: 'как изменилась маржинальность за последние 7 дней?',
    metric: 'sales.margin',
    period: LAST7,
    action: 'change',
  },
  {
    kind: 'answer',
    question: 'на сколько изменился средний чек за 14 дней?',
    metric: 'sales.avg_check',
    period: LAST14,
    action: 'change',
  },
  {
    kind: 'answer',
    question: 'на сколько выросли заказы за последние 30 дней?',
    metric: 'sales.orders',
    period: LAST30,
    action: 'change',
  },
  {
    kind: 'answer',
    question: 'как изменилась выручка за ноябрь 2026?',
    metric: 'sales.revenue',
    period: NOV_2026,
    action: 'change',
  },
  {
    kind: 'answer',
    question: 'как изменились клиенты за ноябрь?',
    metric: 'sales.customers',
    period: NOV_2026,
    action: 'change',
  },
  {
    kind: 'answer',
    question: 'как изменилась средняя цена за 30 дней?',
    metric: 'sales.avg_price',
    period: LAST30,
    action: 'change',
  },
  {
    kind: 'answer',
    question: 'как изменились скидки за 7 дней?',
    metric: 'sales.discount',
    period: LAST7,
    action: 'change',
  },
  {
    kind: 'answer',
    question: 'как изменилась выручка в Москве за 30 дней?',
    metric: 'sales.revenue',
    period: LAST30,
    filters: [{ dimension: 'region', values: ['moscow'] }],
    action: 'change',
  },
  {
    kind: 'answer',
    question: 'на сколько изменились единицы товара за 7 дней?',
    metric: 'sales.units',
    period: LAST7,
    action: 'change',
  },
  {
    kind: 'answer',
    question: 'как изменилось среднее количество товаров в заказе за 30 дней?',
    metric: 'sales.avg_units',
    period: LAST30,
    action: 'change',
  },

  // --- Честные отказы: неизвестное, интервал, пустое, вне покрытия ---
  { kind: 'refuse', question: 'какая погода в Минске?', reasonIncludes: 'показател' },
  { kind: 'refuse', question: 'какая выручка в Антарктиде?', reasonIncludes: 'антарктиде' },
  { kind: 'refuse', question: 'какая выручка за прошлую неделю?', reasonIncludes: 'не понял' },
  { kind: 'refuse', question: 'выручка с 1 по 30 ноября', reasonIncludes: 'интервал' },
  { kind: 'refuse', question: '   ', reasonIncludes: 'пустой' },
  {
    kind: 'refuse',
    question: 'какая выручка за 2025 год?',
    reasonIncludes: 'данные начинаются',
  },
  {
    kind: 'refuse',
    question: 'какая выручка за февраль 2026?',
    reasonIncludes: 'данные начинаются',
  },
  {
    kind: 'refuse',
    question: 'как изменилась выручка за этот год?',
    reasonIncludes: 'предыдущий период',
  },
  { kind: 'refuse', question: 'какая выручка в Атлантиде за 7 дней?', reasonIncludes: 'атлантиде' },
]

// ---------- Проверка контракта ----------

function periodKey(period: BiPeriodInput): string {
  return `${period.kind}|${period.days ?? ''}|${period.year ?? ''}|${period.month ?? ''}`
}

function normalizeFilters(
  filters: readonly { dimension: string; values: readonly string[] }[],
): Array<{ dimension: string; values: string[] }> {
  return filters
    .map((filter) => ({ dimension: filter.dimension, values: [...filter.values].sort() }))
    .sort((left, right) => left.dimension.localeCompare(right.dimension))
}

function approx(actual: number | null | undefined, expected: number, tolerance: number): boolean {
  return (
    typeof actual === 'number' &&
    Number.isFinite(actual) &&
    Math.abs(actual - expected) <= tolerance
  )
}

interface CaseResult {
  outcome: 'answer' | 'refuse' | 'exception'
  problems: string[]
}

function checkRefuseCase(c: AskRefuseCase): CaseResult {
  const asking = service.ask(c.question)
  const problems: string[] = []
  if (asking.outcome !== 'refuse') {
    problems.push(`ожидался отказ, получено ${asking.outcome}`)
  }
  if (asking.answer !== null) {
    problems.push('при отказе answer должен быть null')
  }
  if (asking.reason == null || asking.reason.trim() === '') {
    problems.push('у отказа пустая причина')
  } else if (c.reasonIncludes != null && !asking.reason.includes(c.reasonIncludes)) {
    problems.push(`причина «${asking.reason}» не содержит «${c.reasonIncludes}»`)
  }
  return { outcome: asking.outcome, problems }
}

function checkAnswerCase(c: AskAnswerCase): CaseResult {
  const asking = service.ask(c.question)
  const problems: string[] = []
  if (asking.outcome !== 'answer') {
    return {
      outcome: asking.outcome,
      problems: [`ожидался ответ, получено ${asking.outcome}: ${asking.reason ?? 'без причины'}`],
    }
  }
  if (asking.answer == null) {
    return { outcome: asking.outcome, problems: ['outcome=answer, но answer=null'] }
  }
  if (asking.frame == null) {
    return { outcome: asking.outcome, problems: ['outcome=answer, но frame=null'] }
  }
  const answer = asking.answer
  const frame = asking.frame
  const action = c.action ?? 'value'
  const filters = c.filters ?? []
  const groupBy = c.groupBy ?? null
  const order = c.order ?? 'desc'
  const limit = c.limit ?? 5

  const definition = service.definition
  const metricDef = definition.metrics.find((metric) => metric.id === c.metric)
  if (metricDef == null) {
    return { outcome: asking.outcome, problems: [`метрика ${c.metric} отсутствует в реестре`] }
  }
  const sourceDef = definition.sources.find((source) => source.id === metricDef.source)
  if (sourceDef == null) {
    return {
      outcome: asking.outcome,
      problems: [`источник ${metricDef.source} отсутствует в реестре`],
    }
  }

  // Контракт рамки.
  if (frame.metric !== c.metric) {
    problems.push(`frame.metric=${frame.metric}, ожидалось ${c.metric}`)
  }
  if (periodKey(frame.period) !== periodKey(c.period)) {
    problems.push(
      `frame.period=${JSON.stringify(frame.period)}, ожидалось ${JSON.stringify(c.period)}`,
    )
  }
  if (
    JSON.stringify(normalizeFilters(frame.filters)) !== JSON.stringify(normalizeFilters(filters))
  ) {
    problems.push(
      `frame.filters=${JSON.stringify(frame.filters)}, ожидалось ${JSON.stringify(filters)}`,
    )
  }
  if (frame.action !== action) {
    problems.push(`frame.action=${frame.action}, ожидалось ${action}`)
  }
  if (frame.groupBy !== groupBy) {
    problems.push(`frame.groupBy=${String(frame.groupBy)}, ожидалось ${String(groupBy)}`)
  }

  if (answer.status !== 'answer') {
    problems.push(`answer.status=${answer.status}, ожидался answer`)
  }
  if (answer.label !== metricDef.label) {
    problems.push(`answer.label=${answer.label}, ожидалось ${metricDef.label}`)
  }
  const expectedUnit = action === 'change' ? '%' : (metricDef.unit ?? null)
  if ((answer.unit ?? null) !== expectedUnit) {
    problems.push(`answer.unit=${String(answer.unit)}, ожидалось ${String(expectedUnit)}`)
  }

  const tolerance = INT_METRICS.has(c.metric) ? 0 : 0.01

  if (action === 'change') {
    const expected = refChange(c.metric, c.period, filters)
    if (expected == null) {
      problems.push('эталонное изменение не определено')
    } else if (!approx(answer.rawValue, expected, 0.01)) {
      problems.push(`change rawValue=${String(answer.rawValue)}, эталон ${expected}`)
    }
    if (typeof answer.value !== 'string' || !answer.value.endsWith('%')) {
      problems.push(`change value=${String(answer.value)} без единицы %`)
    }
    if (!answer.detail.includes('изменение')) {
      problems.push(`change detail без пояснения изменения: ${answer.detail}`)
    }
    if (answer.items.length !== 0) {
      problems.push('у change items должен быть пуст')
    }
  } else if (groupBy == null) {
    const expected = refValue(c.metric, c.period, filters)
    if (expected == null) {
      problems.push('эталонное значение не определено')
    } else if (!approx(answer.rawValue, expected, tolerance)) {
      problems.push(`rawValue=${String(answer.rawValue)}, эталон ${expected}`)
    }
    if (
      expectedUnit != null &&
      (typeof answer.value !== 'string' || !answer.value.endsWith(expectedUnit))
    ) {
      problems.push(`value=${String(answer.value)} без единицы ${expectedUnit}`)
    }
    if (answer.items.length !== 0) {
      problems.push('у скалярного ответа items должен быть пуст')
    }
  } else {
    const dimension = definition.dimensions.find((dim) => dim.id === groupBy)
    if (dimension == null) {
      problems.push(`измерение ${groupBy} отсутствует в реестре`)
    } else {
      const expectedItems = refGrouped(c.metric, c.period, filters, groupBy, order, limit)
      if (expectedItems.length === 0) {
        problems.push('эталонный срез пуст')
      }
      if (answer.items.length !== expectedItems.length) {
        problems.push(`items.length=${answer.items.length}, ожидалось ${expectedItems.length}`)
      }
      const length = Math.min(answer.items.length, expectedItems.length)
      for (let index = 0; index < length; index += 1) {
        const item = answer.items[index]!
        const expected = expectedItems[index]!
        const expectedLabel =
          dimension.values.find((value) => value.value === expected.value)?.label ?? expected.value
        if (item.label !== expectedLabel) {
          problems.push(
            `items[${index}].label=${item.label}, ожидалось ${expectedLabel} (${expected.value})`,
          )
        }
        if (!approx(item.rawValue, expected.rawValue, tolerance)) {
          problems.push(
            `items[${index}] (${expected.value}) rawValue=${item.rawValue}, эталон ${expected.rawValue}`,
          )
        }
        if (expectedUnit != null && !item.value.endsWith(expectedUnit)) {
          problems.push(`items[${index}].value=${item.value} без единицы ${expectedUnit}`)
        }
      }
      const first = expectedItems[0]
      if (first != null) {
        if (!approx(answer.rawValue, first.rawValue, tolerance)) {
          problems.push(
            `срез answer.rawValue=${String(answer.rawValue)}, эталон первого ${first.rawValue}`,
          )
        }
        if (answer.items[0] != null && answer.value !== answer.items[0].value) {
          problems.push('answer.value не совпадает с первым элементом среза')
        }
      }
    }
  }

  // Provenance: параметризованный SQL, bind-параметры, линейка, владелец, свежесть.
  const provenance = answer.provenance
  if (provenance == null || provenance.sql.trim() === '') {
    problems.push('пустой provenance.sql')
  } else {
    const placeholders = provenance.sql.match(/\?/g) ?? []
    if (placeholders.length === 0) {
      problems.push('в provenance.sql нет ?-плейсхолдеров')
    }
    if (provenance.sql.includes("'")) {
      problems.push('в provenance.sql есть одинарная кавычка')
    }
    if (/\d{4}-\d{2}-\d{2}/.test(provenance.sql)) {
      problems.push('в provenance.sql попала дата вместо bind-параметра')
    }
    for (const filter of filters) {
      for (const value of filter.values) {
        if (provenance.sql.includes(value)) {
          problems.push(`в provenance.sql попало значение фильтра «${value}»`)
        }
      }
    }
    if (placeholders.length !== provenance.params.length) {
      problems.push(`плейсхолдеров ${placeholders.length}, params ${provenance.params.length}`)
    }
    if (action === 'change' && provenance.sql.split('; ').length !== 2) {
      problems.push('для change в provenance.sql должно быть два запроса через «; »')
    }
  }
  const range = refRange(c.period)
  if (!provenance.params.includes(range.from)) {
    problems.push(`params не содержат нижнюю границу ${range.from}`)
  }
  if (!provenance.params.includes(`${range.to}~`)) {
    problems.push(`params не содержат верхнюю границу ${range.to}~`)
  }
  for (const filter of filters) {
    for (const value of filter.values) {
      if (!provenance.params.includes(value)) {
        problems.push(`params не содержат значение фильтра ${value}`)
      }
    }
  }
  if (groupBy != null && action !== 'change' && !provenance.params.includes(String(limit))) {
    problems.push(`params среза не содержат limit ${limit}`)
  }

  const expectedLineage = [
    `реестр v${definition.version}`,
    `источник ${sourceDef.label}`,
    `таблица ${sourceDef.table}`,
    `метрика ${c.metric} v${metricDef.version}`,
  ]
  if (JSON.stringify(provenance.lineage) !== JSON.stringify(expectedLineage)) {
    problems.push(
      `lineage=${JSON.stringify(provenance.lineage)}, ожидалось ${JSON.stringify(expectedLineage)}`,
    )
  }
  if (provenance.owner !== metricDef.owner || provenance.owner.trim() === '') {
    problems.push(`owner=${String(provenance.owner)}, ожидалось ${metricDef.owner}`)
  }
  const expectedFreshness = metricDef.freshness ?? sourceDef.freshness ?? null
  if (provenance.freshness !== expectedFreshness) {
    problems.push(
      `freshness=${String(provenance.freshness)}, ожидалось ${String(expectedFreshness)}`,
    )
  }

  return { outcome: asking.outcome, problems }
}

function evaluateCase(c: AskCase): CaseResult {
  try {
    return c.kind === 'answer' ? checkAnswerCase(c) : checkRefuseCase(c)
  } catch (error) {
    return {
      outcome: 'exception',
      problems: [error instanceof Error ? error.message : String(error)],
    }
  }
}

describe('BI golden: эталонные вопросы и ворота «0 неверных»', () => {
  it('каждая метрика совпадает с независимым расчётом по сырым строкам', () => {
    const period: BiPeriodInput = NOV_2026
    for (const metric of METRIC_IDS) {
      const answer = service.query({ metric, period })
      expect(answer.status, metric).toBe('answer')
      const expected = refValue(metric, period, [])
      expect(expected, metric).not.toBeNull()
      const tolerance = INT_METRICS.has(metric) ? 0 : 0.01
      expect(
        Math.abs((answer.rawValue ?? Number.NaN) - (expected as number)),
        `${metric}: rawValue=${String(answer.rawValue)}, эталон ${String(expected)}`,
      ).toBeLessThanOrEqual(tolerance)
      const unit = service.definition.metrics.find((entry) => entry.id === metric)?.unit ?? null
      expect(answer.unit, metric).toBe(unit)
      expect(answer.provenance.sql, metric).toContain('?')
      expect(answer.provenance.owner, metric).not.toBe('')
    }
  })

  it('эталонный набор: контракт ответа/отказа и храповик «0 неверных»', () => {
    const failures: string[] = []
    let answered = 0
    let refused = 0
    let wrong = 0

    for (const c of ASK_CASES) {
      const result = evaluateCase(c)
      if (result.outcome === 'answer') answered += 1
      else if (result.outcome === 'refuse') refused += 1
      const expectedOutcome = c.kind === 'answer' ? 'answer' : 'refuse'
      const failed = result.outcome !== expectedOutcome || result.problems.length > 0
      if (failed) {
        wrong += 1
        failures.push(
          `[${c.kind}] ${JSON.stringify(c.question)} → ${result.outcome}: ${result.problems.join('; ')}`,
        )
      }
    }

    const total = ASK_CASES.length
    const asked = total
    const summary = { total, asked, answered, refused, wrong }
    console.log('[bi-golden]', JSON.stringify(summary))
    if (failures.length > 0) {
      console.log(failures.join('\n'))
    }
    expect(wrong, `эталонный набор BI: ${JSON.stringify(summary)}\n${failures.join('\n')}`).toBe(0)
    expect(asked).toBeGreaterThanOrEqual(45)
    expect(total).toBeGreaterThanOrEqual(50)
    expect(answered).toBeGreaterThanOrEqual(40)
    expect(refused).toBeGreaterThanOrEqual(5)
  })
})

describe('BI golden: структурный biQuery, provenance и ошибки', () => {
  it('value: сумма с фильтром совпадает с эталоном, SQL только с плейсхолдерами', () => {
    const filters: RefFilter[] = [{ dimension: 'region', values: ['moscow'] }]
    const answer = service.query({
      metric: 'sales.revenue',
      period: LAST7,
      filters,
    })
    expect(answer.status).toBe('answer')
    const expected = refValue('sales.revenue', LAST7, filters) as number
    expect(Math.abs((answer.rawValue ?? Number.NaN) - expected)).toBeLessThanOrEqual(0.01)
    expect(answer.unit).toBe('₽')
    expect(answer.label).toBe('Выручка')

    const provenance = answer.provenance
    expect(provenance.sql).not.toContain('moscow')
    expect(provenance.sql).not.toContain('2026-12-11')
    expect(provenance.sql).not.toContain("'")
    expect(provenance.params).toEqual(['2026-12-11', '2026-12-17~', 'moscow'])
    expect(provenance.sql.match(/\?/g) ?? []).toHaveLength(3)
    const definition = service.definition
    const metricDef = definition.metrics.find((entry) => entry.id === 'sales.revenue')!
    const sourceDef = definition.sources.find((entry) => entry.id === metricDef.source)!
    expect(provenance.lineage).toEqual([
      `реестр v${definition.version}`,
      `источник ${sourceDef.label}`,
      `таблица ${sourceDef.table}`,
      `метрика sales.revenue v${metricDef.version}`,
    ])
    expect(provenance.owner).toBe('Отдел продаж')
    expect(provenance.freshness).not.toBeNull()
  })

  it('value: умолчание периода и ratio без scale (средняя цена)', () => {
    const defaultAnswer = service.query({ metric: 'sales.orders' })
    expect(defaultAnswer.status).toBe('answer')
    expect(defaultAnswer.rawValue).toBe(refValue('sales.orders', LAST30, []) as number)

    const filters: RefFilter[] = [{ dimension: 'product', values: ['laptop'] }]
    const avgPrice = service.query({
      metric: 'sales.avg_price',
      period: LAST14,
      filters,
    })
    expect(avgPrice.status).toBe('answer')
    const expected = refValue('sales.avg_price', LAST14, filters) as number
    expect(Math.abs((avgPrice.rawValue ?? Number.NaN) - expected)).toBeLessThanOrEqual(0.01)
    expect(avgPrice.unit).toBe('₽')
  })

  it('filters: несколько значений и измерений — bind-параметры в порядке SQL', () => {
    const filters: RefFilter[] = [
      { dimension: 'region', values: ['moscow', 'spb'] },
      { dimension: 'channel', values: ['online'] },
    ]
    const answer = service.query({ metric: 'sales.orders', period: LAST30, filters })
    expect(answer.status).toBe('answer')
    expect(answer.rawValue).toBe(refValue('sales.orders', LAST30, filters) as number)
    expect(answer.provenance.sql).toContain('"region" IN (?, ?)')
    expect(answer.provenance.sql).toContain('"channel" IN (?)')
    expect(answer.provenance.sql).not.toContain('moscow')
    expect(answer.provenance.sql).not.toContain('online')
    expect(answer.provenance.params).toEqual([
      '2026-11-18',
      '2026-12-17~',
      'moscow',
      'spb',
      'online',
    ])
  })

  it('grouped: порядок asc, limit bind-параметром и значения эталона', () => {
    const answer = service.query({
      metric: 'sales.profit',
      period: NOV_2026,
      groupBy: 'product',
      limit: 3,
      order: 'asc',
    })
    expect(answer.status).toBe('answer')
    const expected = refGrouped('sales.profit', NOV_2026, [], 'product', 'asc', 3)
    expect(answer.items).toHaveLength(3)
    const productLabels = new Map(
      service.definition.dimensions
        .find((dim) => dim.id === 'product')!
        .values.map((value) => [value.value, value.label]),
    )
    expected.forEach((entry, index) => {
      expect(answer.items[index]?.label).toBe(productLabels.get(entry.value))
      expect(
        Math.abs((answer.items[index]?.rawValue ?? Number.NaN) - entry.rawValue),
      ).toBeLessThanOrEqual(0.01)
    })
    expect(answer.provenance.sql).toContain('GROUP BY "product"')
    expect(answer.provenance.sql).toContain('ORDER BY value ASC LIMIT ?')
    expect(answer.provenance.params.at(-1)).toBe('3')
    expect(answer.provenance.sql).not.toContain('keyboard')
  })

  it('grouped: порядок desc по умолчанию и limit', () => {
    const answer = service.query({
      metric: 'sales.revenue',
      period: LAST30,
      groupBy: 'region',
      limit: 2,
    })
    expect(answer.status).toBe('answer')
    const expected = refGrouped('sales.revenue', LAST30, [], 'region', 'desc', 2)
    const regionLabels = new Map(
      service.definition.dimensions
        .find((dim) => dim.id === 'region')!
        .values.map((value) => [value.value, value.label]),
    )
    expect(answer.items.map((item) => item.label)).toEqual(
      expected.map((entry) => regionLabels.get(entry.value)),
    )
    expect(answer.items[0]?.rawValue ?? Number.NaN).toBeCloseTo(expected[0]!.rawValue, 2)
    expect(answer.provenance.sql).toContain('ORDER BY value DESC LIMIT ?')
    expect(answer.provenance.params.at(-1)).toBe('2')
  })

  it('change: процент по формуле (cur-prev)/|prev|*100 и два запроса', () => {
    const answer = service.query({
      metric: 'sales.margin',
      period: NOV_2026,
      action: 'change',
    })
    expect(answer.status).toBe('answer')
    const expected = refChange('sales.margin', NOV_2026, []) as number
    expect(Math.abs((answer.rawValue ?? Number.NaN) - expected)).toBeLessThanOrEqual(0.01)
    expect(answer.unit).toBe('%')
    const sqlParts = answer.provenance.sql.split('; ')
    expect(sqlParts).toHaveLength(2)
    expect(answer.provenance.params).toEqual([
      '2026-11-01',
      '2026-11-30~',
      '2026-10-01',
      '2026-10-31~',
    ])
    expect(answer.provenance.sql).not.toContain('2026-11-01')
    expect(answer.provenance.params.filter((value) => value === '2026-11-01')).toHaveLength(1)
  })

  it('change с фильтром повторяет значение фильтра в обоих окнах', () => {
    const filters: RefFilter[] = [{ dimension: 'region', values: ['moscow'] }]
    const answer = service.query({
      metric: 'sales.revenue',
      period: TODAY_P,
      filters,
      action: 'change',
    })
    expect(answer.status).toBe('answer')
    const expected = refChange('sales.revenue', TODAY_P, filters) as number
    expect(Math.abs((answer.rawValue ?? Number.NaN) - expected)).toBeLessThanOrEqual(0.01)
    expect(answer.provenance.params).toEqual([
      '2026-12-17',
      '2026-12-17~',
      'moscow',
      '2026-12-16',
      '2026-12-16~',
      'moscow',
    ])
    expect(answer.provenance.sql).not.toContain('moscow')
    expect((answer.provenance.sql.match(/\?/g) ?? []).length).toBe(answer.provenance.params.length)
  })

  it('ошибки входа: неизвестная метрика, значение фильтра, измерение, разрез', () => {
    const unknownMetric = service.query({ metric: 'sales.nope' })
    expect(unknownMetric.status).toBe('unknown')
    expect(unknownMetric.reason).toContain('не найден')
    expect(unknownMetric.rawValue).toBeNull()
    expect(unknownMetric.items).toEqual([])
    expect(unknownMetric.provenance.owner).not.toBe('')

    const unknownValue = service.query({
      metric: 'sales.revenue',
      filters: [{ dimension: 'region', values: ['atlantis'] }],
    })
    expect(unknownValue.status).toBe('unknown')
    expect(unknownValue.reason).toContain('допустимые значения')
    expect(unknownValue.reason).not.toContain('atlantis')
    expect(unknownValue.provenance.sql).toBe('')

    const unknownDimension = service.query({
      metric: 'sales.revenue',
      filters: [{ dimension: 'warehouse', values: ['moscow'] }],
    })
    expect(unknownDimension.status).toBe('unknown')
    expect(unknownDimension.reason).toContain('не найдено в реестре')

    const unknownGroupBy = service.query({ metric: 'sales.revenue', groupBy: 'customer' })
    expect(unknownGroupBy.status).toBe('unknown')
    expect(unknownGroupBy.reason).toContain('разрез')
  })

  it('ошибки входа: инъекция, пустой фильтр, лимит/порядок, период, change по разрезу', () => {
    const injection = service.query({
      metric: 'sales.revenue',
      filters: [{ dimension: 'region', values: ["' OR 1=1 --"] }],
    })
    expect(injection.status).toBe('unknown')
    expect(injection.reason).not.toContain('OR 1=1')
    expect(injection.provenance.sql).toBe('')

    const emptyFilter = service.query({
      metric: 'sales.revenue',
      filters: [{ dimension: 'region', values: [] }],
    })
    expect(emptyFilter.status).toBe('unknown')
    expect(emptyFilter.reason).toContain('хотя бы одно значение')

    const zeroLimit = service.query({
      metric: 'sales.revenue',
      groupBy: 'region',
      limit: 0,
    })
    expect(zeroLimit.status).toBe('unknown')
    expect(zeroLimit.reason).toContain('число строк')

    const badOrder = service.query({
      metric: 'sales.revenue',
      groupBy: 'region',
      order: 'up' as unknown as 'desc',
    })
    expect(badOrder.status).toBe('unknown')
    expect(badOrder.reason).toContain('порядок')

    const badPeriod = service.query({
      metric: 'sales.revenue',
      period: { kind: 'lastDays', days: 0 },
    })
    expect(badPeriod.status).toBe('unknown')
    expect(badPeriod.reason).toContain('число дней')

    const changeByGroup = service.query({
      metric: 'sales.revenue',
      period: TODAY_P,
      groupBy: 'region',
      action: 'change',
    })
    expect(changeByGroup.status).toBe('unknown')
    expect(changeByGroup.reason).toContain('изменение по разрезу')
  })
})
