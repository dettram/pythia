/**
 * AST-компилятор BI-рамки в SQL (ADR-021, B0): метрика × измерения ×
 * фильтры × период × действие → параметризованный SQL.
 *
 * Правила SQL-безопасности:
 *  - идентификаторы (таблица, колонки, измерения) — только из реестра
 *    BiDefinition, с проверкой regex ^[A-Za-z_][A-Za-z0-9_]*$ и наличия в
 *    columns/значениях измерения; текст пользователя в SQL не попадает;
 *  - все значения (даты границ, значения фильтров, LIMIT) — bind-параметры ?;
 *  - компилятор не открывает БД и не исполняет запросы — только строит план.
 */
import { previousRange } from '@pythia/femida'
import {
  fillBiPeriodDefaults,
  resolveBiPeriod,
  type BiRange,
  type ResolvedBiPeriod,
} from './time.js'
import type {
  BiAction,
  BiAggregateSpec,
  BiAppliedFilter,
  BiDefinition,
  BiDimensionDefinition,
  BiFrame,
  BiMetricDefinition,
  BiPeriodInput,
  BiQueryInput,
  BiRankOrder,
  BiSimpleAggregateOp,
  BiSourceDefinition,
} from './types.js'

export interface CompiledBiQuery {
  sql: string
  params: unknown[]
}

export interface CompiledBiPlan {
  kind: 'scalar' | 'grouped' | 'change'
  queries: CompiledBiQuery[]
}

const IDENT_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
const SIMPLE_OPS: readonly BiSimpleAggregateOp[] = [
  'sum',
  'avg',
  'min',
  'max',
  'count',
  'countDistinct',
]
const DEFAULT_LIMIT = 5
const MAX_LIMIT = 50
const MIN_YEAR = 2000
const MAX_YEAR = 2100

/** Кавычки SQLite с удвоением внутренних кавычек; имена проверяются до вызова. */
export function quoteBiIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

/** SQL плана: для change — два запроса через «; ». */
export function describeBiSql(plan: CompiledBiPlan): string {
  return plan.queries.map((query) => query.sql).join('; ')
}

/** Значения bind-параметров строками — для provenance в GraphQL. */
export function paramsToDisplay(params: readonly unknown[]): string[] {
  return params.map((value) => String(value))
}

// ---------- Проверка идентификаторов и реестра ----------

function assertIdent(name: unknown, what: string): string {
  if (typeof name !== 'string' || !IDENT_PATTERN.test(name)) {
    throw new Error(`недопустимый идентификатор (${what}) — имя должно быть из реестра`)
  }
  return name
}

function hasColumn(source: BiSourceDefinition, column: string): boolean {
  return Object.prototype.hasOwnProperty.call(source.columns, column)
}

function requireColumn(column: unknown, source: BiSourceDefinition, what: string): string {
  const name = assertIdent(column, what)
  if (!hasColumn(source, name)) {
    throw new Error(`колонка (${what}) отсутствует в описании источника «${source.label}»`)
  }
  return name
}

function requireSource(def: BiDefinition, metric: BiMetricDefinition): BiSourceDefinition {
  const source = def.sources.find((item) => item.id === metric.source)
  if (!source) {
    throw new Error(`источник показателя «${metric.label}» не найден в реестре`)
  }
  assertIdent(source.table, 'таблица источника')
  const timeColumn = requireColumn(source.timeColumn, source, 'колонка времени')
  if (timeColumn.length === 0) {
    throw new Error(`источник «${source.label}»: не задана колонка времени`)
  }
  return source
}

function validateDimension(dim: BiDimensionDefinition, source: BiSourceDefinition): void {
  if (dim.source !== source.id) {
    throw new Error(`измерение «${dim.label}» относится к другому источнику`)
  }
  requireColumn(dim.column, source, `колонка измерения «${dim.label}»`)
  if (!Array.isArray(dim.values)) {
    throw new Error(`измерение «${dim.label}»: не заданы допустимые значения`)
  }
}

// ---------- Выражение значения метрики ----------

function aggregateExpression(
  spec: BiAggregateSpec,
  source: BiSourceDefinition,
  metric: BiMetricDefinition,
): string {
  if (spec == null || typeof spec !== 'object' || !SIMPLE_OPS.includes(spec.op)) {
    throw new Error(`показатель «${metric.label}»: недопустимая агрегатная операция`)
  }
  if (spec.op === 'count') {
    return 'COUNT(*)'
  }
  const column = requireColumn(spec.column, source, `агрегат показателя «${metric.label}»`)
  const quoted = quoteBiIdent(column)
  switch (spec.op) {
    case 'sum':
      return `SUM(${quoted})`
    case 'avg':
      return `AVG(${quoted})`
    case 'min':
      return `MIN(${quoted})`
    case 'max':
      return `MAX(${quoted})`
    case 'countDistinct':
      return `COUNT(DISTINCT ${quoted})`
    default:
      throw new Error(`показатель «${metric.label}»: недопустимая агрегатная операция`)
  }
}

/** Выражение значения без алиаса: CAST(...) / COUNT(*) / отношение с NULLIF. */
function metricValueExpression(metric: BiMetricDefinition, source: BiSourceDefinition): string {
  const hasAggregate = metric.aggregate != null
  const hasRatio = metric.ratio != null
  if (hasAggregate === hasRatio) {
    throw new Error(
      `показатель «${metric.label}»: должен быть задан ровно один способ расчёта — агрегат или отношение`,
    )
  }
  if (metric.ratio != null) {
    const numerator = aggregateExpression(metric.ratio.numerator, source, metric)
    const denominator = aggregateExpression(metric.ratio.denominator, source, metric)
    const scale = metric.ratio.scale == null ? null : Number(metric.ratio.scale)
    if (scale != null && !Number.isFinite(scale)) {
      throw new Error(`показатель «${metric.label}»: недопустимый множитель отношения`)
    }
    const prefix =
      scale == null ? '' : `${Number.isInteger(scale) ? `${scale}.0` : String(scale)} * `
    return `${prefix}CAST(${numerator} AS REAL) / NULLIF(CAST(${denominator} AS REAL), 0)`
  }
  const aggregate = metric.aggregate
  if (aggregate == null) {
    throw new Error(`показатель «${metric.label}»: не задан агрегат`)
  }
  const expression = aggregateExpression(aggregate, source, metric)
  if (aggregate.op === 'count' || aggregate.op === 'countDistinct') {
    return expression
  }
  return `CAST(${expression} AS REAL)`
}

// ---------- Проверка рамки и период ----------

type PeriodCheck = { period: BiPeriodInput } | { error: string }

function validatePeriodInput(period: BiPeriodInput | null | undefined, nowMs: number): PeriodCheck {
  if (period == null || typeof period !== 'object') {
    return { error: 'период не задан' }
  }
  const kind = (period as { kind?: unknown }).kind
  if (
    kind !== 'today' &&
    kind !== 'yesterday' &&
    kind !== 'lastDays' &&
    kind !== 'month' &&
    kind !== 'year'
  ) {
    return {
      error: 'неизвестный период — доступны «сегодня», «вчера», «за N дней», «месяц» и «год»',
    }
  }
  const filled = fillBiPeriodDefaults(period, nowMs)
  if (filled.kind === 'lastDays') {
    const days = filled.days
    if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 3650) {
      return { error: 'период «за N дней»: число дней должно быть целым от 1 до 3650' }
    }
    return { period: { kind: 'lastDays', days } }
  }
  if (filled.kind === 'month') {
    const { year, month } = filled
    if (typeof month !== 'number' || !Number.isInteger(month) || month < 1 || month > 12) {
      return { error: 'период «месяц»: месяц должен быть от 1 до 12' }
    }
    if (typeof year !== 'number' || !Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) {
      return { error: `период «месяц»: год должен быть от ${MIN_YEAR} до ${MAX_YEAR}` }
    }
    return { period: { kind: 'month', year, month } }
  }
  if (filled.kind === 'year') {
    const year = filled.year
    if (typeof year !== 'number' || !Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) {
      return { error: `период «год»: год должен быть от ${MIN_YEAR} до ${MAX_YEAR}` }
    }
    return { period: { kind: 'year', year } }
  }
  return { period: { kind: filled.kind } }
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

/**
 * Проверяет вход biQuery по реестру и возвращает нормализованную рамку либо
 * русскую причину отказа. Никаких значений из пользовательского текста в
 * ошибках (кроме id как fallback, когда подписи в реестре ещё нет).
 */
export function resolveBiFrame(
  def: BiDefinition,
  input: BiQueryInput,
  nowMs = Date.now(),
): { frame: BiFrame } | { error: string } {
  const metric = def.metrics.find((item) => item.id === input.metric)
  if (!metric) {
    return { error: `показатель «${String(input.metric)}» не найден в реестре` }
  }

  let source: BiSourceDefinition
  try {
    source = requireSource(def, metric)
    metricValueExpression(metric, source)
  } catch (error) {
    return { error: errorText(error, 'описание показателя в реестре некорректно') }
  }

  const rawPeriod = input.period ?? metric.defaultPeriod
  const periodCheck = validatePeriodInput(rawPeriod, nowMs)
  if ('error' in periodCheck) {
    return { error: periodCheck.error }
  }

  const action: BiAction = input.action ?? 'value'
  if (action !== 'value' && action !== 'change') {
    return { error: 'действие должно быть «значение» или «изменение»' }
  }

  const limit = input.limit ?? DEFAULT_LIMIT
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    return { error: `число строк рейтинга должно быть целым от 1 до ${MAX_LIMIT}` }
  }

  const order: BiRankOrder = input.order ?? 'desc'
  if (order !== 'desc' && order !== 'asc') {
    return { error: 'порядок рейтинга должен быть «по убыванию» или «по возрастанию»' }
  }

  const filters: BiAppliedFilter[] = []
  const rawFilters = input.filters ?? []
  if (!Array.isArray(rawFilters)) {
    return { error: 'фильтры должны быть списком' }
  }
  for (const filter of rawFilters) {
    if (filter == null || typeof filter !== 'object') {
      return { error: 'фильтр задан некорректно' }
    }
    const dim = def.dimensions.find((item) => item.id === filter.dimension)
    if (!dim) {
      return { error: `измерение «${String(filter.dimension)}» не найдено в реестре` }
    }
    if (dim.source !== metric.source || !metric.dimensions.includes(dim.id)) {
      return { error: `измерение «${dim.label}» не относится к показателю «${metric.label}»` }
    }
    try {
      validateDimension(dim, source)
    } catch (error) {
      return { error: errorText(error, 'описание измерения в реестре некорректно') }
    }
    const values = Array.isArray(filter.values) ? filter.values : []
    if (values.length === 0) {
      return { error: `фильтр «${dim.label}»: выберите хотя бы одно значение` }
    }
    const allowed = new Set(dim.values.map((item) => item.value))
    const applied: string[] = []
    for (const value of values) {
      if (typeof value !== 'string' || !allowed.has(value)) {
        return {
          error: `фильтр «${dim.label}»: значение не входит в допустимые значения измерения`,
        }
      }
      applied.push(value)
    }
    filters.push({ dimension: dim.id, values: applied })
  }

  const rawGroupBy = input.groupBy ?? null
  let groupBy: string | null = null
  if (rawGroupBy != null) {
    const dim = def.dimensions.find((item) => item.id === rawGroupBy)
    if (!dim) {
      return { error: `разрез «${String(rawGroupBy)}» не найден в реестре` }
    }
    if (dim.source !== metric.source || !metric.dimensions.includes(dim.id)) {
      return { error: `показатель «${metric.label}» не поддерживает разрез «${dim.label}»` }
    }
    try {
      validateDimension(dim, source)
    } catch (error) {
      return { error: errorText(error, 'описание измерения в реестре некорректно') }
    }
    groupBy = dim.id
  }

  if (groupBy != null && action === 'change') {
    return {
      error: 'изменение по разрезу не поддерживается — выберите одно число или значение показателя',
    }
  }

  return {
    frame: {
      metric: metric.id,
      period: periodCheck.period,
      filters,
      groupBy,
      action,
    },
  }
}

// ---------- Компиляция нормализованной рамки ----------

function validateFrameFilters(
  def: BiDefinition,
  metric: BiMetricDefinition,
  source: BiSourceDefinition,
  filters: BiAppliedFilter[],
): BiAppliedFilter[] {
  if (!Array.isArray(filters)) {
    throw new Error('фильтры должны быть списком')
  }
  const result: BiAppliedFilter[] = []
  for (const filter of filters) {
    if (filter == null || typeof filter !== 'object') {
      throw new Error('фильтр задан некорректно')
    }
    const dim = def.dimensions.find((item) => item.id === filter.dimension)
    if (!dim) {
      throw new Error('фильтр: измерение не найдено в реестре')
    }
    if (dim.source !== metric.source || !metric.dimensions.includes(dim.id)) {
      throw new Error(`измерение «${dim.label}» не относится к показателю «${metric.label}»`)
    }
    validateDimension(dim, source)
    const values = Array.isArray(filter.values) ? filter.values : []
    if (values.length === 0) {
      throw new Error(`фильтр «${dim.label}»: не выбрано ни одного значения`)
    }
    const allowed = new Set(dim.values.map((item) => item.value))
    for (const value of values) {
      if (typeof value !== 'string' || !allowed.has(value)) {
        throw new Error(`фильтр «${dim.label}»: значение не входит в допустимые значения измерения`)
      }
    }
    result.push({ dimension: dim.id, values: [...values] })
  }
  return result
}

function requireGroupByDimension(
  def: BiDefinition,
  metric: BiMetricDefinition,
  source: BiSourceDefinition,
  groupBy: string,
): BiDimensionDefinition {
  const dim = def.dimensions.find((item) => item.id === groupBy)
  if (!dim) {
    throw new Error('разрез не найден в реестре')
  }
  if (dim.source !== metric.source || !metric.dimensions.includes(dim.id)) {
    throw new Error(`показатель «${metric.label}» не поддерживает разрез «${dim.label}»`)
  }
  validateDimension(dim, source)
  return dim
}

function buildWhere(
  def: BiDefinition,
  source: BiSourceDefinition,
  range: BiRange,
  filters: BiAppliedFilter[],
): { sql: string; params: unknown[] } {
  const timeColumn = quoteBiIdent(requireColumn(source.timeColumn, source, 'колонка времени'))
  const conditions = [`${timeColumn} >= ?`, `${timeColumn} <= ?`]
  const params: unknown[] = [range.from, range.to]
  for (const filter of filters) {
    const dim = def.dimensions.find((item) => item.id === filter.dimension)
    if (!dim) {
      throw new Error('фильтр: измерение не найдено в реестре')
    }
    const column = quoteBiIdent(
      requireColumn(dim.column, source, `колонка измерения «${dim.label}»`),
    )
    const placeholders = filter.values.map(() => '?').join(', ')
    conditions.push(`${column} IN (${placeholders})`)
    params.push(...filter.values)
  }
  return { sql: `WHERE ${conditions.join(' AND ')}`, params }
}

/**
 * Компилирует нормализованную рамку в план SQL. Идентификаторы — только из
 * реестра (таблица/колонки/измерения), значения — только bind-параметры.
 */
export function compileBiFrame(
  def: BiDefinition,
  frame: BiFrame,
  resolved?: ResolvedBiPeriod,
  options?: { limit?: number; order?: BiRankOrder },
): CompiledBiPlan {
  const metric = def.metrics.find((item) => item.id === frame.metric)
  if (!metric) {
    throw new Error('показатель не найден в реестре')
  }
  const source = requireSource(def, metric)
  const valueExpression = metricValueExpression(metric, source)
  const period = resolved ?? resolveBiPeriod(frame.period)

  const limit = options?.limit ?? DEFAULT_LIMIT
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new Error(`число строк рейтинга должно быть целым от 1 до ${MAX_LIMIT}`)
  }
  const order: BiRankOrder = options?.order ?? 'desc'
  if (order !== 'desc' && order !== 'asc') {
    throw new Error('порядок рейтинга должен быть «по убыванию» или «по возрастанию»')
  }

  const action: BiAction = frame.action
  if (action !== 'value' && action !== 'change') {
    throw new Error('неизвестное действие рамки запроса')
  }

  const filters = validateFrameFilters(def, metric, source, frame.filters)
  const table = quoteBiIdent(source.table)
  const selectValue = `${valueExpression} AS value`
  const selectScalar = `SELECT ${selectValue}, COUNT(*) AS row_count FROM ${table}`

  const scalarQuery = (range: BiRange): CompiledBiQuery => {
    const where = buildWhere(def, source, range, filters)
    return { sql: `${selectScalar} ${where.sql}`, params: where.params }
  }

  if (frame.groupBy != null) {
    if (action === 'change') {
      throw new Error('изменение по разрезу не поддерживается')
    }
    const dim = requireGroupByDimension(def, metric, source, frame.groupBy)
    const quotedDim = quoteBiIdent(dim.column)
    const where = buildWhere(def, source, period.range, filters)
    const direction = order === 'asc' ? 'ASC' : 'DESC'
    const sql = `SELECT ${quotedDim} AS label, ${selectValue}, COUNT(*) AS row_count FROM ${table} ${where.sql} GROUP BY ${quotedDim} ORDER BY value ${direction} LIMIT ?`
    return { kind: 'grouped', queries: [{ sql, params: [...where.params, limit] }] }
  }

  if (action === 'change') {
    const previous = period.previous ?? previousRange(period.range)
    return {
      kind: 'change',
      queries: [scalarQuery(period.range), scalarQuery({ from: previous.from, to: previous.to })],
    }
  }

  return { kind: 'scalar', queries: [scalarQuery(period.range)] }
}
