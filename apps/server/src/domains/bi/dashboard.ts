/**
 * Валидация и умолчания дашбордов BI (B1): виджеты хранят только
 * семантические рамки BiQueryInput, без формул и SQL; проверка идёт тем же
 * resolveBiFrame, что и обычные запросы, поэтому сохранённый виджет —
 * заведомо исполнимая рамка реестра.
 */

import { randomUUID } from 'node:crypto'

import { resolveBiFrame } from './compiler.js'
import type {
  BiDefinition,
  BiDimensionDefinition,
  BiFilterInput,
  BiQueryInput,
  BiWidgetDefinition,
  BiWidgetKind,
  BiWidgetSize,
} from './types.js'

export class BiDashboardError extends Error {
  readonly field: string | null

  constructor(message: string, field: string | null = null) {
    super(message)
    this.name = 'BiDashboardError'
    this.field = field
  }
}

export interface BiDashboardInput {
  title: string
  description?: string | null
  filters?: BiFilterInput[] | null
  widgets: BiWidgetDefinition[]
}

const KINDS: readonly BiWidgetKind[] = ['kpi', 'bar', 'line', 'pie', 'table']
const SIZES: readonly BiWidgetSize[] = ['half', 'full']
const MAX_WIDGETS = 12

function requireString(value: unknown, label: string, min: number, max: number): string {
  if (typeof value !== 'string') {
    throw new BiDashboardError(`${label}: ожидается строка`, label)
  }
  const trimmed = value.trim()
  if (trimmed.length < min || trimmed.length > max) {
    throw new BiDashboardError(`${label}: длина от ${min} до ${max} символов`, label)
  }
  return trimmed
}

function validateFilterValues(definition: BiDefinition, filter: BiFilterInput): BiFilterInput {
  if (filter == null || typeof filter !== 'object') {
    throw new BiDashboardError('фильтр дашборда задан некорректно')
  }
  const dimension = definition.dimensions.find((item) => item.id === filter.dimension)
  if (dimension == null) {
    throw new BiDashboardError('фильтр дашборда: измерение не найдено в реестре')
  }
  const allowed = new Set(dimension.values.map((entry) => entry.value))
  const values = Array.isArray(filter.values) ? filter.values : []
  if (values.length === 0) {
    throw new BiDashboardError(`фильтр «${dimension.label}»: выберите хотя бы одно значение`)
  }
  const unique: string[] = []
  for (const value of values) {
    if (typeof value !== 'string' || !allowed.has(value)) {
      throw new BiDashboardError(
        `фильтр «${dimension.label}»: значение не входит в допустимые значения измерения`,
      )
    }
    if (!unique.includes(value)) {
      unique.push(value)
    }
  }
  return { dimension: dimension.id, values: unique }
}

export function validateDashboardFilters(
  definition: BiDefinition,
  filters: unknown,
): BiFilterInput[] {
  if (filters == null) {
    return []
  }
  if (!Array.isArray(filters)) {
    throw new BiDashboardError('фильтры дашборда должны быть списком')
  }
  const result: BiFilterInput[] = []
  const seen = new Set<string>()
  for (const entry of filters) {
    const filter = validateFilterValues(definition, entry as BiFilterInput)
    if (seen.has(filter.dimension)) {
      throw new BiDashboardError(`фильтр «${filter.dimension}»: измерение указано дважды`)
    }
    seen.add(filter.dimension)
    result.push(filter)
  }
  return result
}

/** Приводит рамку виджета к полному BiQueryInput, проверяя её реестром. */
export function validateWidgetQuery(definition: BiDefinition, query: BiQueryInput): BiQueryInput {
  if (query == null || typeof query !== 'object') {
    throw new BiDashboardError('виджет: не задан запрос')
  }
  const resolved = resolveBiFrame(definition, query)
  if ('error' in resolved) {
    throw new BiDashboardError(`виджет: ${resolved.error}`)
  }
  const frame = resolved.frame
  const limit = query.limit ?? 5
  const order = query.order ?? 'desc'
  return {
    metric: frame.metric,
    period: frame.period,
    filters: frame.filters,
    groupBy: frame.groupBy,
    limit,
    action: frame.action,
    order,
  }
}

export function validateDashboardInput(
  definition: BiDefinition,
  input: BiDashboardInput,
): BiDashboardInput {
  if (input == null || typeof input !== 'object') {
    throw new BiDashboardError('дашборд не передан')
  }
  const title = requireString(input.title, 'Название дашборда', 1, 120)
  const description =
    input.description == null
      ? null
      : (() => {
          const trimmed = String(input.description).trim()
          if (trimmed.length > 500) {
            throw new BiDashboardError('Описание дашборда: не длиннее 500 символов')
          }
          return trimmed.length === 0 ? null : trimmed
        })()
  const filters = validateDashboardFilters(definition, input.filters ?? [])
  if (!Array.isArray(input.widgets)) {
    throw new BiDashboardError('Виджеты дашборда должны быть списком')
  }
  if (input.widgets.length > MAX_WIDGETS) {
    throw new BiDashboardError(`В одном дашборде не больше ${MAX_WIDGETS} виджетов`)
  }
  const ids = new Set<string>()
  const widgets: BiWidgetDefinition[] = input.widgets.map((widget, index) => {
    if (widget == null || typeof widget !== 'object') {
      throw new BiDashboardError(`Виджет ${index + 1} задан некорректно`)
    }
    const widgetTitle = requireString(widget.title, `Виджет ${index + 1}: название`, 1, 120)
    const kind = widget.kind
    if (!KINDS.includes(kind)) {
      throw new BiDashboardError(`Виджет ${index + 1}: неизвестный вид «${String(kind)}»`)
    }
    const size = widget.size ?? 'half'
    if (!SIZES.includes(size)) {
      throw new BiDashboardError(`Виджет ${index + 1}: неизвестный размер «${String(size)}»`)
    }
    const query = validateWidgetQuery(definition, widget.query)
    let id = typeof widget.id === 'string' ? widget.id.trim() : ''
    if (id.length === 0) {
      id = randomUUID()
    } else if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
      throw new BiDashboardError(`Виджет ${index + 1}: некорректный идентификатор`)
    }
    if (ids.has(id)) {
      throw new BiDashboardError(`Виджет ${index + 1}: повторяется идентификатор`)
    }
    ids.add(id)
    return { id, title: widgetTitle, kind, query, size }
  })
  return { title, description, filters, widgets }
}

/** Срез по умолчанию для показателя: первое разрешённое измерение. */
export function firstDimensionOf(definition: BiDefinition, metricId: string): string | null {
  const metric = definition.metrics.find((item) => item.id === metricId)
  if (metric == null) {
    return null
  }
  const dimension = definition.dimensions.find(
    (item) => item.source === metric.source && metric.dimensions.includes(item.id),
  )
  return dimension?.id ?? null
}

/**
 * Стартовый дашборд из реестра, сбалансированный по строкам сетки 2×N:
 * две карточки, затем столбцы и круговая (самое компактное измерение — 2–5
 * значений, кроме уже занятого столбцами), затем таблица во всю ширину.
 * Так в строках нет пустых половин, а структура показателя видна сразу.
 */
export function defaultDashboardInput(definition: BiDefinition): BiDashboardInput {
  const widgets: BiWidgetDefinition[] = []
  const metrics = definition.metrics
  const first = metrics[0]
  if (first != null) {
    widgets.push({
      id: randomUUID(),
      title: first.label,
      kind: 'kpi',
      query: {
        metric: first.id,
        period: first.defaultPeriod,
        filters: [],
        groupBy: null,
        limit: 5,
        action: 'value',
        order: 'desc',
      },
      size: 'half',
    })
  }
  const second = metrics[1]
  if (second != null) {
    widgets.push({
      id: randomUUID(),
      title: `${second.label}: изменение`,
      kind: 'kpi',
      query: {
        metric: second.id,
        period: second.defaultPeriod,
        filters: [],
        groupBy: null,
        limit: 5,
        action: 'change',
        order: 'desc',
      },
      size: 'half',
    })
  }
  if (first != null) {
    const dimId = firstDimensionOf(definition, first.id)
    if (dimId != null) {
      const dim = definition.dimensions.find((item) => item.id === dimId)
      widgets.push({
        id: randomUUID(),
        title: `${first.label} по измерению «${dim?.label ?? dimId}»`,
        kind: 'bar',
        query: {
          metric: first.id,
          period: first.defaultPeriod,
          filters: [],
          groupBy: dimId,
          limit: 5,
          action: 'value',
          order: 'desc',
        },
        size: 'half',
      })
    }
    // Круговая диаграмма: доля первого показателя по компактному измерению
    // (2–5 значений, кроме занятого столбцами); из нескольких — самое короткое.
    const pieCandidates = definition.dimensions
      .filter(
        (item) =>
          item.source === first.source &&
          first.dimensions.includes(item.id) &&
          item.id !== dimId &&
          item.values.length >= 2 &&
          item.values.length <= 5,
      )
      .sort((a, b) => a.values.length - b.values.length)
    const pieDim: BiDimensionDefinition | null = pieCandidates[0] ?? null
    if (pieDim != null) {
      widgets.push({
        id: randomUUID(),
        title: `${first.label}: структура по измерению «${pieDim.label}»`,
        kind: 'pie',
        query: {
          metric: first.id,
          period: first.defaultPeriod,
          filters: [],
          groupBy: pieDim.id,
          limit: 5,
          action: 'value',
          order: 'desc',
        },
        size: 'half',
      })
    }
  }
  const third = metrics[2]
  if (third != null) {
    const dimId = firstDimensionOf(definition, third.id)
    const dim = definition.dimensions.find((item) => item.id === dimId)
    widgets.push({
      id: randomUUID(),
      title: dimId == null ? third.label : `${third.label} по измерению «${dim?.label ?? dimId}»`,
      kind: 'table',
      query: {
        metric: third.id,
        period: third.defaultPeriod,
        filters: [],
        groupBy: dimId,
        limit: 8,
        action: 'value',
        order: 'desc',
      },
      size: dimId == null ? 'half' : 'full',
    })
  }
  const validated = validateDashboardInput(definition, {
    title: `Обзор: ${definition.name}`,
    description: 'Стартовый дашборд из реестра показателей — измените виджеты под задачу.',
    filters: [],
    widgets,
  })
  return validated
}

export function normalizeWidgetQuery(query: BiQueryInput): BiQueryInput {
  return {
    metric: query.metric,
    period: query.period,
    filters: query.filters ?? [],
    groupBy: query.groupBy ?? null,
    limit: query.limit ?? 5,
    action: query.action ?? 'value',
    order: query.order ?? 'desc',
  }
}
