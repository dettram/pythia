import { getDb } from '../../db.js'
import { buildPage, clampPage, escapeLike, type Page } from '../../query-utils.js'
import { fxRateId } from '../../collector/sources/fx.js'
import { computeFinanceInsights } from './insights.js'

export interface FxDayRateRow {
  day: string
  rate: number | null
}

/** Курс пары по дням: диапазон currency + date идёт по idx_fx_currency_date. */
export function fxDays(nowMs: number, currency: string, days?: number | null): FxDayRateRow[] {
  const depth = Math.min(
    Math.max(Number.isFinite(days ?? NaN) ? Math.trunc(days ?? 30) : 30, 1),
    30,
  )
  const start = new Date(nowMs - (depth - 1) * DAY_MS).toISOString().slice(0, 10)
  return getDb()
    .prepare(
      `SELECT date AS day, rate
       FROM fx_rates
       WHERE currency = ? AND date >= ?
       ORDER BY day ASC`,
    )
    .all(currency, start) as FxDayRateRow[]
}

export interface FxRateFilter {
  currency?: string | null
  search?: string | null
  base?: string | null
  rateGte?: number | null
  rateLte?: number | null
  dateFrom?: string | null
  dateTo?: string | null
}

export interface FxRateArgs {
  filter?: FxRateFilter | null
  order?: string | null
  limit?: number | null
  offset?: number | null
}

export interface FxRateRow {
  date: string
  base: string
  currency: string
  rate: number | null
}

export interface CurrencyRow {
  code: string
  ratesCount: number
  firstDate: string | null
  lastDate: string | null
}

export interface FxStats {
  currency: string | null
  periodDays: number | null
  rates: number
  avgRate: number | null
  minRate: number | null
  maxRate: number | null
  minRateDate: string | null
  maxRateDate: string | null
  firstDate: string | null
  lastDate: string | null
  changePct: number | null
}

const DAY_MS = 86_400_000

const ORDER_SQL: Record<string, string> = {
  DATE_DESC: 'date DESC, currency ASC',
  DATE_ASC: 'date ASC, currency ASC',
  RATE_DESC: 'rate DESC, date DESC',
  RATE_ASC: 'rate ASC, date DESC',
  CURRENCY_ASC: 'currency ASC, date DESC',
}

const SELECT_SQL = `
  SELECT date, base, currency, rate
  FROM fx_rates
`

/**
 * Границы дат котировок: в fx_rates хранятся чистые даты YYYY-MM-DD,
 * поэтому привязки-времени из dateFromBound/dateToBound здесь не нужны —
 * '2025-06-01' >= '2025-06-01T00:00' не сработало бы для того же дня.
 */
function fxFilterSql(
  filter?: FxRateFilter | null,
  fixedCurrency?: string,
): { sql: string; params: Array<string | number> } {
  const conditions: string[] = []
  const params: Array<string | number> = []
  if (fixedCurrency !== undefined) {
    conditions.push('currency = ?')
    params.push(fixedCurrency)
  }
  if (filter?.currency != null) {
    conditions.push('currency = ?')
    params.push(filter.currency)
  }
  if (filter?.search != null && filter.search.length > 0) {
    conditions.push(`currency LIKE ? ESCAPE '\\'`)
    params.push(`%${escapeLike(filter.search)}%`)
  }
  if (filter?.base != null) {
    conditions.push('base = ?')
    params.push(filter.base)
  }
  if (filter?.rateGte != null) {
    conditions.push('rate >= ?')
    params.push(filter.rateGte)
  }
  if (filter?.rateLte != null) {
    conditions.push('rate <= ?')
    params.push(filter.rateLte)
  }
  if (filter?.dateFrom != null) {
    conditions.push('date >= ?')
    params.push(filter.dateFrom)
  }
  if (filter?.dateTo != null) {
    conditions.push('date <= ?')
    params.push(filter.dateTo)
  }
  return { sql: conditions.length > 0 ? conditions.join(' AND ') : '1=1', params }
}

function queryRates(args: FxRateArgs, fixedCurrency?: string): Page<FxRateRow & { id: string }> {
  const db = getDb()
  const { limit, offset } = clampPage(args.limit, args.offset)
  const { sql, params } = fxFilterSql(args.filter, fixedCurrency)
  const order = ORDER_SQL[args.order ?? ''] ?? ORDER_SQL.DATE_DESC
  const rows = db
    .prepare(`${SELECT_SQL} WHERE ${sql} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as FxRateRow[]
  const total = (
    db.prepare(`SELECT count(*) AS c FROM fx_rates WHERE ${sql}`).get(...params) as { c: number }
  ).c
  return buildPage(
    rows.map((row) => ({ ...row, id: fxRateId(row.date, row.base, row.currency) })),
    total,
    offset,
  )
}

function rateById(id: string): (FxRateRow & { id: string }) | null {
  const separator = id.indexOf(':')
  if (separator <= 0) {
    return null
  }
  const date = id.slice(0, separator)
  const rest = id.slice(separator + 1)
  const next = rest.indexOf(':')
  if (next <= 0) {
    return null
  }
  const base = rest.slice(0, next)
  const currency = rest.slice(next + 1)
  const row = getDb()
    .prepare(`${SELECT_SQL} WHERE date = ? AND base = ? AND currency = ?`)
    .get(date, base, currency) as FxRateRow | undefined
  return row ? { ...row, id } : null
}

function queryCurrencies(
  search?: string | null,
  limit?: number | null,
  offset?: number | null,
): Page<CurrencyRow> {
  const db = getDb()
  const { limit: safeLimit, offset: safeOffset } = clampPage(limit, offset)
  const conditions: string[] = ['currency IS NOT NULL']
  const params: Array<string | number> = []
  if (search != null && search.length > 0) {
    conditions.push(`currency LIKE ? ESCAPE '\\'`)
    params.push(`%${escapeLike(search)}%`)
  }
  const where = conditions.join(' AND ')
  const items = db
    .prepare(
      `SELECT currency AS code, count(*) AS ratesCount,
              min(date) AS firstDate, max(date) AS lastDate
       FROM fx_rates
       WHERE ${where}
       GROUP BY currency
       ORDER BY ratesCount DESC, code ASC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, safeLimit, safeOffset) as CurrencyRow[]
  const total = (
    db
      .prepare(`SELECT count(DISTINCT currency) AS c FROM fx_rates WHERE ${where}`)
      .get(...params) as { c: number }
  ).c
  return buildPage(items, total, safeOffset)
}

/** Окно агрегата в днях: с сегодня — период; null — без ограничения. */
function dateBound(periodDays: number | null): string | null {
  if (periodDays == null) {
    return null
  }
  return new Date(Date.now() - periodDays * DAY_MS).toISOString().slice(0, 10)
}

export function normalizePeriodDays(value?: number | null): number | null {
  if (value == null || !Number.isFinite(value)) {
    return null
  }
  return Math.min(Math.max(Math.trunc(value), 1), 36500)
}

/** Итоги по валюте или всем: уровни, экстремумы с датами, изменение за период. */
export function computeFxStats(currency?: string | null, periodDays?: number | null): FxStats {
  const db = getDb()
  const period = normalizePeriodDays(periodDays)
  const conditions: string[] = []
  const params: Array<string | number> = []
  if (currency != null) {
    conditions.push('currency = ?')
    params.push(currency)
  }
  const bound = dateBound(period)
  if (bound != null) {
    conditions.push('date >= ?')
    params.push(bound)
  }
  const where = conditions.length > 0 ? conditions.join(' AND ') : '1=1'
  const totals = db
    .prepare(
      `SELECT count(*) AS rates, avg(rate) AS avgRate, min(rate) AS minRate, max(rate) AS maxRate
       FROM fx_rates WHERE ${where}`,
    )
    .get(...params) as {
    rates: number
    avgRate: number | null
    minRate: number | null
    maxRate: number | null
  }
  const minRow = db
    .prepare(
      `SELECT rate, date FROM fx_rates WHERE ${where} AND rate IS NOT NULL
       ORDER BY rate ASC, date ASC LIMIT 1`,
    )
    .get(...params) as { rate: number; date: string } | undefined
  const maxRow = db
    .prepare(
      `SELECT rate, date FROM fx_rates WHERE ${where} AND rate IS NOT NULL
       ORDER BY rate DESC, date ASC LIMIT 1`,
    )
    .get(...params) as { rate: number; date: string } | undefined
  const firstRow = db
    .prepare(
      `SELECT rate, date FROM fx_rates WHERE ${where} AND rate IS NOT NULL
       ORDER BY date ASC LIMIT 1`,
    )
    .get(...params) as { rate: number; date: string } | undefined
  const lastRow = db
    .prepare(
      `SELECT rate, date FROM fx_rates WHERE ${where} AND rate IS NOT NULL
       ORDER BY date DESC LIMIT 1`,
    )
    .get(...params) as { rate: number; date: string } | undefined
  const changePct =
    firstRow && lastRow && firstRow.rate !== 0
      ? ((lastRow.rate - firstRow.rate) / firstRow.rate) * 100
      : null
  return {
    currency: currency ?? null,
    periodDays: period,
    rates: Number(totals.rates ?? 0),
    avgRate: totals.avgRate,
    minRate: totals.minRate,
    maxRate: totals.maxRate,
    minRateDate: minRow?.date ?? null,
    maxRateDate: maxRow?.date ?? null,
    firstDate: firstRow?.date ?? null,
    lastDate: lastRow?.date ?? null,
    changePct,
  }
}

export const financeResolvers = {
  Query: {
    fxRates: (_parent: unknown, args: FxRateArgs) => queryRates(args),
    fxRate: (_parent: unknown, args: { id: string }) => rateById(args.id),
    fxCurrencies: (
      _parent: unknown,
      args: { search?: string | null; limit?: number | null; offset?: number | null },
    ) => queryCurrencies(args.search, args.limit, args.offset),
    fxCurrency: (_parent: unknown, args: { code: string }) => ({ code: args.code }),
    fxStats: (_parent: unknown, args: { currency?: string | null; periodDays?: number | null }) =>
      computeFxStats(args.currency, args.periodDays),
    financeInsights: () => computeFinanceInsights(),
    fxDays: (_parent: unknown, args: { currency: string; days?: number | null }) =>
      fxDays(Date.now(), args.currency, args.days),
  },
  FxRate: {
    currency: (parent: FxRateRow) => ({ code: parent.currency }),
    __resolveReference: (reference: { id: string }) => rateById(reference.id),
  },
  Currency: {
    stats: (parent: { code: string }, args: { periodDays?: number | null }) =>
      computeFxStats(parent.code, args.periodDays),
    rates: (parent: { code: string }, args: FxRateArgs) => queryRates(args, parent.code),
    __resolveReference: (reference: { code: string }) => ({ code: reference.code }),
  },
}
