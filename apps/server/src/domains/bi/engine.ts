/**
 * Движок BI-ответа (ADR-021, B0): принимает уже проверенную рамку BiFrame,
 * компилирует SQL детерминированно, исполняет его через read-only источник
 * и собирает ответ с provenance. Честный отказ (unknown) — при отсутствии
 * данных в покрытии, пустом разрезе или невозможности посчитать изменение;
 * исключения наружу — только неожиданные (SQL/реестр), их ловит резолвер.
 */
import { fmtDayShort, formatRu, previousRange } from '@pythia/femida'
import { compileBiFrame, describeBiSql, paramsToDisplay, type CompiledBiPlan } from './compiler.js'
import { resolveBiPeriod, type BiRange } from './time.js'
import type {
  BiAnswer,
  BiAnswerItem,
  BiAppliedFilter,
  BiDefinition,
  BiFrame,
  BiMetricDefinition,
  BiProvenance,
  BiRankOrder,
  BiSourceDefinition,
  BiSourceHandle,
} from './types.js'

const DEFAULT_LIMIT = 5

/** Число по-русски для карточки: %, целое, дробное (2 знака). */
export function formatBiValue(value: number, unit?: string | null): string {
  if (!Number.isFinite(value)) {
    return '—'
  }
  if (unit === '%') {
    const one = Number(value.toFixed(1))
    return Math.abs(one - value) < 1e-6 ? formatRu(value, 1) : formatRu(value, 2)
  }
  if (Number.isInteger(value)) {
    return formatRu(value)
  }
  return formatRu(value, 2)
}

function withUnit(formatted: string, unit?: string | null): string {
  return unit ? `${formatted} ${unit}` : formatted
}

function valueWithUnit(value: number, unit?: string | null): string {
  return withUnit(formatBiValue(value, unit), unit)
}

/** Короткий текст диапазона прошлого окна: «16 дек» или «4–10 дек». */
function rangeSpanText(range: BiRange): string {
  const from = fmtDayShort(range.from)
  const to = fmtDayShort(range.to)
  return from === to ? from : `${from}–${to}`
}

function filtersTextOf(def: BiDefinition, filters: BiAppliedFilter[]): string {
  if (filters.length === 0) {
    return ''
  }
  const parts = filters.map((filter) => {
    const dim = def.dimensions.find((item) => item.id === filter.dimension)
    const dimLabel = dim?.label ?? filter.dimension
    const values = filter.values.map(
      (value) => dim?.values.find((item) => item.value === value)?.label ?? value,
    )
    return `${dimLabel}: ${values.join(', ')}`
  })
  return ` (${parts.join('; ')})`
}

function metaOf(
  def: BiDefinition,
  sourceDef: BiSourceDefinition,
  metric: BiMetricDefinition,
): string {
  const freshness = metric.freshness ?? sourceDef.freshness ?? null
  return `${def.name} · ${sourceDef.label} · ${freshness ?? 'свежесть не задана'} · владелец: ${metric.owner}`
}

function provenanceOf(
  def: BiDefinition,
  metric: BiMetricDefinition,
  sourceDef: BiSourceDefinition,
  plan: CompiledBiPlan,
): BiProvenance {
  return {
    sql: describeBiSql(plan),
    params: plan.queries.flatMap((query) => paramsToDisplay(query.params)),
    lineage: [
      `реестр v${def.version}`,
      `источник ${sourceDef.label}`,
      `таблица ${sourceDef.table}`,
      `метрика ${metric.id} v${metric.version}`,
    ],
    freshness: metric.freshness ?? sourceDef.freshness ?? null,
    owner: metric.owner,
  }
}

/** Причина выхода окна за границы данных; null — окно пересекает покрытие. */
function coverageIssue(
  range: BiRange,
  bounds: { min: string; max: string },
  prefix: string,
): string | null {
  const from = range.from.slice(0, 10)
  const to = range.to.slice(0, 10)
  const min = bounds.min.slice(0, 10)
  const max = bounds.max.slice(0, 10)
  if (from > max) {
    return `${prefix} — данные заканчиваются ${fmtDayShort(bounds.max)}`
  }
  if (to < min) {
    return `${prefix} — данные начинаются ${fmtDayShort(bounds.min)}`
  }
  return null
}

interface ScalarOutcome {
  rowCount: number
  value: number | null
}

/**
 * Разбор строки агрегата: пустая выборка в покрытии честно даёт 0 для
 * count/countDistinct/sum; для avg/min/max/ratio — null (нет записей или
 * знаменатель равен нулю), а не выдуманный ноль.
 */
function evaluateScalar(
  metric: BiMetricDefinition,
  row: Record<string, unknown> | undefined,
): ScalarOutcome {
  const rawCount = row == null || row.row_count == null ? 0 : Number(row.row_count)
  const rowCount = Number.isFinite(rawCount) ? rawCount : 0
  if (rowCount === 0) {
    const honestZero =
      metric.ratio == null &&
      metric.aggregate != null &&
      (metric.aggregate.op === 'count' ||
        metric.aggregate.op === 'countDistinct' ||
        metric.aggregate.op === 'sum')
    return { rowCount: 0, value: honestZero ? 0 : null }
  }
  if (row == null || row.value == null) {
    return { rowCount, value: null }
  }
  const value = Number(row.value)
  return { rowCount, value: Number.isFinite(value) ? value : null }
}

function emptyValueReason(metric: BiMetricDefinition, outcome: ScalarOutcome): string {
  if (outcome.rowCount === 0 || metric.ratio == null) {
    return 'за этот период нет записей'
  }
  return 'значение показателя не определено — знаменатель равен нулю'
}

/** Ответ по рамке через коннектор источника (read-only, без записи). */
export function answerBiFrame(
  def: BiDefinition,
  frame: BiFrame,
  source: BiSourceHandle,
  options: { nowMs?: number; limit?: number; order?: BiRankOrder } = {},
): BiAnswer {
  const nowMs = options.nowMs ?? Date.now()
  const limit = options.limit ?? DEFAULT_LIMIT
  const order: BiRankOrder = options.order ?? 'desc'

  const metric = def.metrics.find((item) => item.id === frame.metric)
  if (!metric) {
    throw new Error('показатель не найден в реестре')
  }
  const sourceDef = def.sources.find((item) => item.id === metric.source)
  if (!sourceDef) {
    throw new Error(`источник показателя «${metric.label}» не найден в реестре`)
  }

  const resolved = resolveBiPeriod(frame.period, nowMs)
  const plan = compileBiFrame(def, frame, resolved, { limit, order })
  const provenance = provenanceOf(def, metric, sourceDef, plan)
  const meta = metaOf(def, sourceDef, metric)

  const unknownAnswer = (reason: string): BiAnswer => ({
    status: 'unknown',
    label: metric.label,
    detail: '',
    meta,
    reason,
    items: [],
    provenance,
  })

  const bounds = source.bounds()
  if (bounds == null) {
    return unknownAnswer('в источнике нет данных')
  }
  const currentIssue = coverageIssue(resolved.range, bounds, 'за этот период данных нет')
  if (currentIssue != null) {
    return unknownAnswer(currentIssue)
  }
  const previousRangeResolved = resolved.previous ?? previousRange(resolved.range)
  if (frame.action === 'change') {
    const previousIssue = coverageIssue(
      { from: previousRangeResolved.from, to: previousRangeResolved.to },
      bounds,
      'за предыдущий период данных нет',
    )
    if (previousIssue != null) {
      return unknownAnswer(previousIssue)
    }
  }

  const filtersText = filtersTextOf(def, frame.filters)

  if (plan.kind === 'scalar') {
    const query = plan.queries[0]
    if (!query) {
      throw new Error('компилятор не вернул запрос значения')
    }
    const outcome = evaluateScalar(metric, source.get(query.sql, query.params))
    if (outcome.value == null) {
      return unknownAnswer(emptyValueReason(metric, outcome))
    }
    const rawValue = outcome.value
    const unit = metric.unit ?? null
    return {
      status: 'answer',
      value: valueWithUnit(rawValue, unit),
      rawValue,
      unit,
      label: metric.label,
      detail: `${resolved.label}${filtersText}: ${metric.label}`,
      meta,
      items: [],
      provenance,
    }
  }

  if (plan.kind === 'change') {
    const currentQuery = plan.queries[0]
    const previousQuery = plan.queries[1]
    if (!currentQuery || !previousQuery) {
      throw new Error('компилятор не вернул два запроса изменения')
    }
    const current = evaluateScalar(metric, source.get(currentQuery.sql, currentQuery.params))
    const previous = evaluateScalar(metric, source.get(previousQuery.sql, previousQuery.params))
    if (current.value == null) {
      return unknownAnswer(emptyValueReason(metric, current))
    }
    if (previous.value == null || previous.value === 0) {
      return unknownAnswer('предыдущий период пуст — изменение не посчитать')
    }
    const rawValue = ((current.value - previous.value) / Math.abs(previous.value)) * 100
    const unit = '%'
    const metricUnit = metric.unit ?? null
    const previousText = valueWithUnit(previous.value, metricUnit)
    const currentText = valueWithUnit(current.value, metricUnit)
    const changeText = valueWithUnit(rawValue, unit)
    return {
      status: 'answer',
      value: changeText,
      rawValue,
      unit,
      label: metric.label,
      detail: `${resolved.label}${filtersText}: ${metric.label} — предыдущий период (${rangeSpanText(previousRangeResolved)}): было ${previousText}, стало ${currentText}, изменение ${changeText}`,
      meta,
      items: [],
      provenance,
    }
  }

  // plan.kind === 'grouped'
  const groupId = frame.groupBy
  const dimension = groupId == null ? null : def.dimensions.find((item) => item.id === groupId)
  if (!dimension) {
    throw new Error('разрез не найден в реестре')
  }
  const query = plan.queries[0]
  if (!query) {
    throw new Error('компилятор не вернул запрос разреза')
  }
  const unit = metric.unit ?? null
  const rows = source.all(query.sql, query.params)
  const items: BiAnswerItem[] = []
  for (const row of rows) {
    if (row.value == null) {
      continue
    }
    const rawValue = Number(row.value)
    if (!Number.isFinite(rawValue)) {
      continue
    }
    const rawLabel = row.label == null ? '' : String(row.label)
    const label = dimension.values.find((value) => value.value === rawLabel)?.label ?? rawLabel
    items.push({ label, value: valueWithUnit(rawValue, unit), rawValue })
  }
  if (items.length === 0) {
    return unknownAnswer('за этот период нет данных по разрезу')
  }
  const first = items[0]
  if (!first) {
    return unknownAnswer('за этот период нет данных по разрезу')
  }
  return {
    status: 'answer',
    value: first.value,
    rawValue: first.rawValue,
    unit,
    label: metric.label,
    detail: `${resolved.label} · ${metric.label} по измерению «${dimension.label}»${filtersText}`,
    meta,
    items,
    provenance,
  }
}
