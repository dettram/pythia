/**
 * Периоды BI-рамки (ADR-021, B0): перевод BiPeriodInput в границы выборки
 * поверх чистых функций @pythia/femida. Только UTC-даты, без обращения к БД.
 * Границы сравниваются лексикографически: from 'YYYY-MM-DD', to 'YYYY-MM-DD~'.
 */
import { periodRange, periodText, previousRange, type Period } from '@pythia/femida'
import type { BiPeriodInput } from './types.js'

export interface BiRange {
  from: string
  to: string
}

export interface ResolvedBiPeriod {
  period: BiPeriodInput
  range: BiRange
  previous: BiRange | null
  label: string
}

const DEFAULT_LAST_DAYS = 7
const MIN_DAYS = 1
const MAX_DAYS = 3650

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * Дозаполняет умолчания периода без обрезки диапазонов: null/undefined
 * заменяются на 7 дней, текущий месяц/год UTC; явные числа сохраняются,
 * чтобы resolveBiFrame мог честно отклонить выход за допустимые границы.
 */
export function fillBiPeriodDefaults(period: BiPeriodInput, nowMs = Date.now()): BiPeriodInput {
  const now = new Date(nowMs)
  switch (period.kind) {
    case 'today':
    case 'yesterday':
      return { kind: period.kind }
    case 'lastDays': {
      const days = finiteNumber(period.days) ?? DEFAULT_LAST_DAYS
      return { kind: 'lastDays', days }
    }
    case 'month': {
      const month = finiteNumber(period.month) ?? now.getUTCMonth() + 1
      const year = finiteNumber(period.year) ?? now.getUTCFullYear()
      return { kind: 'month', year, month }
    }
    case 'year': {
      const year = finiteNumber(period.year) ?? now.getUTCFullYear()
      return { kind: 'year', year }
    }
    default:
      // Неизвестный вид периода не подменяем — его отклонит resolveBiFrame.
      return period
  }
}

/** Нормализация периода из аргументов запроса с подстановкой умолчаний показателя. */
export function biPeriodInputFromQuery(
  raw: BiPeriodInput | null | undefined,
  fallback: BiPeriodInput,
  nowMs = Date.now(),
): BiPeriodInput {
  if (raw == null) {
    return fillBiPeriodDefaults(fallback, nowMs)
  }
  return fillBiPeriodDefaults(raw, nowMs)
}

/**
 * Границы периода и предыдущего окна той же длины. days обрезается 1..3650,
 * месяц — 1..12; отсутствующие месяц/год/дни берутся из nowMs (UTC).
 */
export function resolveBiPeriod(period: BiPeriodInput, nowMs = Date.now()): ResolvedBiPeriod {
  const now = new Date(nowMs)
  let normalized: BiPeriodInput
  let femida: Period

  switch (period.kind) {
    case 'today':
      normalized = { kind: 'today' }
      femida = { kind: 'today' }
      break
    case 'yesterday':
      normalized = { kind: 'yesterday' }
      femida = { kind: 'yesterday' }
      break
    case 'lastDays': {
      const raw = finiteNumber(period.days) ?? DEFAULT_LAST_DAYS
      const days = Math.min(Math.max(Math.trunc(raw), MIN_DAYS), MAX_DAYS)
      normalized = { kind: 'lastDays', days }
      femida = { kind: 'lastDays', days }
      break
    }
    case 'month': {
      const rawMonth = finiteNumber(period.month) ?? now.getUTCMonth() + 1
      const rawYear = finiteNumber(period.year) ?? now.getUTCFullYear()
      const month = Math.min(Math.max(Math.trunc(rawMonth), 1), 12)
      const year = Math.trunc(rawYear)
      normalized = { kind: 'month', year, month }
      femida = { kind: 'month', year, month }
      break
    }
    case 'year': {
      const rawYear = finiteNumber(period.year) ?? now.getUTCFullYear()
      const year = Math.trunc(rawYear)
      normalized = { kind: 'year', year }
      femida = { kind: 'year', year }
      break
    }
    default:
      throw new Error('неизвестный период')
  }

  const range = periodRange(femida, nowMs)
  // Для календарных месяца и года предыдущее окно — ровно предыдущий
  // календарный период (иначе окно той же длины в днях задевает соседние
  // месяцы/годы, а годовые строки на 31.12 выпадают из сравнения).
  let prev: BiRange
  if (femida.kind === 'year') {
    prev = { from: `${femida.year - 1}-01-01`, to: `${femida.year - 1}-12-31~` }
  } else if (femida.kind === 'month') {
    const prevYear = femida.month === 1 ? femida.year - 1 : femida.year
    const prevMonth = femida.month === 1 ? 12 : femida.month - 1
    const padded = String(prevMonth).padStart(2, '0')
    const lastDay = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate()
    prev = { from: `${prevYear}-${padded}-01`, to: `${prevYear}-${padded}-${lastDay}~` }
  } else {
    prev = previousRange(range)
  }
  return {
    period: normalized,
    range: { from: range.from, to: range.to },
    previous: { from: prev.from, to: prev.to },
    label: periodText(femida, nowMs),
  }
}
