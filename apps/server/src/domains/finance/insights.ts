import { getDb } from '../../db.js'
import {
  clamp01,
  cachedInsights,
  finalizeInsights,
  formatDay,
  formatRate,
  formatRu,
  formatSignedPct,
  type InsightBase,
} from '../insight.js'

const DAY_MS = 86_400_000
const FX_CHANGE_SIGMA_PCT = 2
const FX_EXTREME_SIGMA_PCT = 3

export interface RatePoint {
  date: string
  rate: number
}

/** Правило: изменение курса евро к доллару за 7 дней. */
export function eurUsdChangeInsight(
  first: RatePoint | null,
  last: RatePoint | null,
): InsightBase | null {
  if (!first || !last || first.rate <= 0 || first.date === last.date) {
    return null
  }
  const changePct = ((last.rate - first.rate) / first.rate) * 100
  return {
    id: `finance:eur-usd:${last.date}`,
    kind: 'change',
    title: `Евро к доллару за 7 дней: ${formatSignedPct(changePct)}`,
    detail: `${formatRate(first.rate)} (${formatDay(first.date)}) → ${formatRate(last.rate)} (${formatDay(last.date)})`,
    significance: clamp01(Math.abs(changePct) / FX_CHANGE_SIGMA_PCT),
    observedAt: last.date,
    refId: `${last.date}:EUR:USD`,
    refLabel: 'EUR/USD',
  }
}

export interface RateSeriesRow {
  currency: string
  date: string
  rate: number
}

export interface RateChange {
  currency: string
  changePct: number
  firstRate: number
  lastRate: number
  firstDate: string
  lastDate: string
}

/** Изменение за окно по каждой валюте: первая и последняя котировка серии. */
export function rateChanges(rows: RateSeriesRow[]): RateChange[] {
  const byCurrency = new Map<string, RateChange>()
  for (const row of rows) {
    const current = byCurrency.get(row.currency)
    if (!current) {
      byCurrency.set(row.currency, {
        currency: row.currency,
        changePct: 0,
        firstRate: row.rate,
        lastRate: row.rate,
        firstDate: row.date,
        lastDate: row.date,
      })
      continue
    }
    if (row.date < current.firstDate) {
      current.firstDate = row.date
      current.firstRate = row.rate
    }
    if (row.date > current.lastDate) {
      current.lastDate = row.date
      current.lastRate = row.rate
    }
  }
  const changes: RateChange[] = []
  for (const change of byCurrency.values()) {
    if (change.firstRate > 0 && change.firstDate !== change.lastDate) {
      change.changePct = ((change.lastRate - change.firstRate) / change.firstRate) * 100
      changes.push(change)
    }
  }
  return changes
}

/**
 * Правило: валюта с наибольшим ростом и с наибольшим падением за окно.
 * Одно наблюдение — оба полюса; если полюс один (серия вырождена), наблюдения нет.
 */
export function extremeCurrenciesInsight(changes: RateChange[]): InsightBase | null {
  if (changes.length < 2) {
    return null
  }
  const riser = [...changes].sort((a, b) => b.changePct - a.changePct)[0]
  const faller = [...changes].sort((a, b) => a.changePct - b.changePct)[0]
  if (!riser || !faller || riser.currency === faller.currency) {
    return null
  }
  return {
    id: `finance:extremes:${faller.lastDate}`,
    kind: 'extreme',
    title: `Курсы за 30 дней: ${riser.currency} ${formatSignedPct(riser.changePct)}, ${faller.currency} ${formatSignedPct(faller.changePct)}`,
    detail: `Выше всех вырос ${riser.currency} (${formatRate(riser.firstRate)} → ${formatRate(riser.lastRate)}), сильнее всех упал ${faller.currency} (${formatRate(faller.firstRate)} → ${formatRate(faller.lastRate)})`,
    significance: clamp01(
      Math.max(Math.abs(riser.changePct), Math.abs(faller.changePct)) / FX_EXTREME_SIGMA_PCT,
    ),
    observedAt: faller.lastDate,
    refId: `${riser.lastDate}:EUR:${riser.currency}`,
    refLabel: riser.currency,
  }
}

export interface LatestRateInfo {
  lastDate: string | null
  currencies: number
}

/** Правило: дата последнего курса. */
export function latestRateDateInsight(info: LatestRateInfo): InsightBase | null {
  if (!info.lastDate) {
    return null
  }
  return {
    id: `finance:latest:${info.lastDate}`,
    kind: 'fact',
    title: `Последний курс — ${formatDay(info.lastDate)}`,
    detail: `Котировки ЕЦБ на ${formatRu(info.currencies)} валют собраны по ${formatDay(info.lastDate)}`,
    significance: 0.1,
    observedAt: info.lastDate,
    refId: info.lastDate,
    refLabel: info.lastDate,
  }
}

/** Наблюдения курсов: три правила над дневными котировками. */
export function computeFinanceInsights(): InsightBase[] {
  return cachedInsights('finance', () => {
    const db = getDb()
    const weekAgo = new Date(Date.now() - 7 * DAY_MS).toISOString().slice(0, 10)
    const monthAgo = new Date(Date.now() - 30 * DAY_MS).toISOString().slice(0, 10)
    const usdFirst = db
      .prepare(
        `SELECT date, rate FROM fx_rates
         WHERE currency = 'USD' AND base = 'EUR' AND rate IS NOT NULL AND date >= ?
         ORDER BY date ASC LIMIT 1`,
      )
      .get(weekAgo) as RatePoint | undefined
    const usdLast = db
      .prepare(
        `SELECT date, rate FROM fx_rates
         WHERE currency = 'USD' AND base = 'EUR' AND rate IS NOT NULL AND date >= ?
         ORDER BY date DESC LIMIT 1`,
      )
      .get(weekAgo) as RatePoint | undefined
    const series = db
      .prepare(
        `SELECT currency, date, rate FROM fx_rates
         WHERE rate IS NOT NULL AND date >= ?
         ORDER BY currency ASC, date ASC`,
      )
      .all(monthAgo) as RateSeriesRow[]
    const latest = db
      .prepare(`SELECT max(date) AS lastDate, count(DISTINCT currency) AS currencies FROM fx_rates`)
      .get() as LatestRateInfo
    return finalizeInsights([
      eurUsdChangeInsight(usdFirst ?? null, usdLast ?? null),
      extremeCurrenciesInsight(rateChanges(series)),
      latestRateDateInsight(latest),
    ])
  })
}
