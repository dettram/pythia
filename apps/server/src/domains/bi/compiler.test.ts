import { describe, expect, it } from 'vitest'

import {
  compileBiFrame,
  describeBiSql,
  paramsToDisplay,
  quoteBiIdent,
  resolveBiFrame,
} from './compiler.js'
import { resolveBiPeriod } from './time.js'
import type {
  BiAction,
  BiDefinition,
  BiDimensionDefinition,
  BiMetricDefinition,
  BiQueryInput,
  BiSourceDefinition,
} from './types.js'

const NOW = Date.parse('2026-12-17T12:00:00.000Z')

const SOURCE: BiSourceDefinition = {
  id: 'sales',
  label: 'Витрина продаж',
  kind: 'sqlite',
  path: 'sales.db',
  table: 'sales',
  timeColumn: 'order_date',
  columns: {
    order_date: 'date',
    region: 'text',
    product: 'text',
    channel: 'text',
    customer_id: 'text',
    quantity: 'integer',
    amount: 'real',
    discount: 'real',
    cost: 'real',
    profit: 'real',
  },
  freshness: 'ежедневно до 06:00',
}

const DIMENSIONS: BiDimensionDefinition[] = [
  {
    id: 'region',
    source: 'sales',
    label: 'Регион',
    column: 'region',
    values: [
      { value: 'north', label: 'Север' },
      { value: 'south', label: 'Юг' },
    ],
  },
  {
    id: 'product',
    source: 'sales',
    label: 'Товар',
    column: 'product',
    values: [
      { value: 'alpha', label: 'Альфа' },
      { value: 'beta', label: 'Бета' },
      { value: 'gamma', label: 'Гамма' },
    ],
  },
  {
    id: 'customer',
    source: 'sales',
    label: 'Клиент',
    column: 'customer_id',
    values: [
      { value: 'c1', label: 'Клиент 1' },
      { value: 'c2', label: 'Клиент 2' },
      { value: 'c3', label: 'Клиент 3' },
      { value: 'c4', label: 'Клиент 4' },
    ],
  },
]

function metric(overrides: Partial<BiMetricDefinition>): BiMetricDefinition {
  return {
    id: 'revenue',
    label: 'Выручка',
    description: 'Сумма продаж',
    owner: 'Финансы',
    source: 'sales',
    unit: '₽',
    synonyms: ['выручк'],
    aggregate: { op: 'sum', column: 'amount' },
    defaultPeriod: { kind: 'today' },
    dimensions: ['region', 'product'],
    version: 1,
    ...overrides,
  }
}

const DEF: BiDefinition = {
  version: 1,
  name: 'Продажи',
  sources: [SOURCE],
  dimensions: DIMENSIONS,
  metrics: [
    metric({ defaultPeriod: { kind: 'lastDays', days: 7 } }),
    metric({
      id: 'orders',
      label: 'Заказы',
      owner: 'Продажи',
      unit: 'шт.',
      aggregate: { op: 'count' },
    }),
    metric({
      id: 'avg_check',
      label: 'Средний чек',
      owner: 'Продажи',
      aggregate: { op: 'avg', column: 'amount' },
    }),
    metric({
      id: 'margin',
      label: 'Рентабельность',
      owner: 'Финансы',
      unit: '%',
      aggregate: undefined,
      ratio: {
        numerator: { op: 'sum', column: 'profit' },
        denominator: { op: 'sum', column: 'amount' },
        scale: 100,
      },
    }),
    metric({
      id: 'customers',
      label: 'Клиенты',
      owner: 'Продажи',
      unit: 'чел.',
      aggregate: { op: 'countDistinct', column: 'customer_id' },
    }),
  ],
}

function frameOf(input: BiQueryInput) {
  const resolved = resolveBiFrame(DEF, input, NOW)
  if ('error' in resolved) {
    throw new Error(resolved.error)
  }
  return resolved.frame
}

function planOf(input: BiQueryInput, options?: { limit?: number; order?: 'desc' | 'asc' }) {
  const frame = frameOf(input)
  const resolved = resolveBiPeriod(frame.period, NOW)
  return compileBiFrame(DEF, frame, resolved, options)
}

describe('quoteBiIdent', () => {
  it('заключает имя в двойные кавычки и удваивает внутренние', () => {
    expect(quoteBiIdent('amount')).toBe('"amount"')
    expect(quoteBiIdent('a"b')).toBe('"a""b"')
  })
})

describe('resolveBiFrame', () => {
  it('берёт период по умолчанию из метрики и нормализует пустые поля', () => {
    const frame = frameOf({ metric: 'revenue' })
    expect(frame).toEqual({
      metric: 'revenue',
      period: { kind: 'lastDays', days: 7 },
      filters: [],
      groupBy: null,
      action: 'value',
    })
  })

  it('заполняет отсутствующие год/месяц текущими UTC и сохраняет явный период', () => {
    expect(frameOf({ metric: 'revenue', period: { kind: 'today' } }).period).toEqual({
      kind: 'today',
    })
    expect(frameOf({ metric: 'revenue', period: { kind: 'month' } }).period).toEqual({
      kind: 'month',
      year: 2026,
      month: 12,
    })
    expect(frameOf({ metric: 'revenue', period: { kind: 'year' } }).period).toEqual({
      kind: 'year',
      year: 2026,
    })
  })

  it('отклоняет неизвестную метрику и некорректные периоды', () => {
    expect('error' in resolveBiFrame(DEF, { metric: 'nope' }, NOW)).toBe(true)
    const badPeriods: unknown[] = [
      { kind: 'week' },
      { kind: 'lastDays', days: 0 },
      { kind: 'lastDays', days: 3651 },
      { kind: 'lastDays', days: 7.5 },
      { kind: 'month', year: 2026, month: 13 },
      { kind: 'month', year: 1999, month: 12 },
      { kind: 'month', year: 2101, month: 12 },
      { kind: 'year', year: 1999 },
      { kind: 'year', year: 2101 },
    ]
    for (const period of badPeriods) {
      const result = resolveBiFrame(
        DEF,
        { metric: 'revenue', period: period as BiQueryInput['period'] },
        NOW,
      )
      expect('error' in result, JSON.stringify(period)).toBe(true)
    }
  })

  it('проверяет действие, limit и order', () => {
    expect(
      'error' in resolveBiFrame(DEF, { metric: 'revenue', action: 'drop' as BiAction }, NOW),
    ).toBe(true)
    for (const limit of [0, 51, 2.5]) {
      expect('error' in resolveBiFrame(DEF, { metric: 'revenue', limit }, NOW)).toBe(true)
    }
    expect('error' in resolveBiFrame(DEF, { metric: 'revenue', limit: 50 }, NOW)).toBe(false)
    expect('error' in resolveBiFrame(DEF, { metric: 'revenue', order: 'up' as 'desc' }, NOW)).toBe(
      true,
    )
    expect(frameOf({ metric: 'revenue', limit: 10, order: 'asc' }).action).toBe('value')
  })

  it('проверяет фильтры: измерение, принадлежность метрике и допустимые значения', () => {
    const frame = frameOf({
      metric: 'revenue',
      filters: [{ dimension: 'region', values: ['north'] }],
    })
    expect(frame.filters).toEqual([{ dimension: 'region', values: ['north'] }])

    const cases: BiQueryInput[] = [
      { metric: 'revenue', filters: [{ dimension: 'warehouse', values: ['minsk'] }] },
      { metric: 'revenue', filters: [{ dimension: 'customer', values: ['c1'] }] },
      { metric: 'revenue', filters: [{ dimension: 'region', values: [] }] },
      { metric: 'revenue', filters: [{ dimension: 'region', values: ['west'] }] },
      { metric: 'revenue', filters: [{ dimension: 'region', values: ["' OR 1=1"] }] },
    ]
    for (const input of cases) {
      const result = resolveBiFrame(DEF, input, NOW)
      expect('error' in result, JSON.stringify(input)).toBe(true)
      if ('error' in result) {
        expect(result.error).not.toContain('OR 1=1')
      }
    }
  })

  it('проверяет разрез: только измерение из metric.dimensions; change по разрезу запрещён', () => {
    const frame = frameOf({ metric: 'revenue', groupBy: 'region' })
    expect(frame.groupBy).toBe('region')

    expect('error' in resolveBiFrame(DEF, { metric: 'revenue', groupBy: 'channel' }, NOW)).toBe(
      true,
    )
    expect('error' in resolveBiFrame(DEF, { metric: 'revenue', groupBy: 'customer' }, NOW)).toBe(
      true,
    )
    expect(
      'error' in
        resolveBiFrame(DEF, { metric: 'revenue', groupBy: 'region', action: 'change' }, NOW),
    ).toBe(true)
    expect('error' in resolveBiFrame(DEF, { metric: 'revenue', action: 'change' }, NOW)).toBe(false)
  })

  it('отклоняет идентификаторы реестра вне regex/columns', () => {
    const broken: BiDefinition = {
      ...DEF,
      metrics: [metric({ aggregate: { op: 'sum', column: 'amount" DROP TABLE sales;--' } })],
    }
    expect('error' in resolveBiFrame(broken, { metric: 'revenue' }, NOW)).toBe(true)
    const badTable: BiDefinition = {
      ...DEF,
      sources: [{ ...SOURCE, table: 'sales; DROP TABLE sales' }],
    }
    expect('error' in resolveBiFrame(badTable, { metric: 'revenue' }, NOW)).toBe(true)
    const frame = frameOf({ metric: 'revenue' })
    expect(() => compileBiFrame(broken, frame)).toThrow()
    expect(() => compileBiFrame(badTable, frame)).toThrow()
  })
})

describe('compileBiFrame', () => {
  const resolved7 = resolveBiPeriod({ kind: 'lastDays', days: 7 }, NOW)

  it('scalar sum: CAST(... AS REAL), период и COUNT(*) для честного нуля', () => {
    const frame = frameOf({ metric: 'revenue' })
    const plan = compileBiFrame(DEF, frame, resolved7)
    expect(plan.kind).toBe('scalar')
    expect(plan.queries).toHaveLength(1)
    expect(plan.queries[0]?.sql).toBe(
      'SELECT CAST(SUM("amount") AS REAL) AS value, COUNT(*) AS row_count FROM "sales" WHERE "order_date" >= ? AND "order_date" <= ?',
    )
    expect(plan.queries[0]?.params).toEqual(['2026-12-11', '2026-12-17~'])
  })

  it('детерминизм: одинаковые рамки дают одинаковый SQL и параметры', () => {
    const first = planOf({ metric: 'revenue' })
    const second = planOf({ metric: 'revenue' })
    expect(first).toEqual(second)
  })

  it('count и countDistinct не оборачиваются в CAST', () => {
    const count = planOf({ metric: 'orders', period: { kind: 'today' } })
    expect(count.queries[0]?.sql).toBe(
      'SELECT COUNT(*) AS value, COUNT(*) AS row_count FROM "sales" WHERE "order_date" >= ? AND "order_date" <= ?',
    )
    const distinct = planOf({ metric: 'customers', period: { kind: 'today' } })
    expect(distinct.queries[0]?.sql).toBe(
      'SELECT COUNT(DISTINCT "customer_id") AS value, COUNT(*) AS row_count FROM "sales" WHERE "order_date" >= ? AND "order_date" <= ?',
    )
  })

  it('ratio: множитель scale, деление с NULLIF', () => {
    const plan = planOf({ metric: 'margin', period: { kind: 'today' } })
    expect(plan.queries[0]?.sql).toBe(
      'SELECT 100.0 * CAST(SUM("profit") AS REAL) / NULLIF(CAST(SUM("amount") AS REAL), 0) AS value, COUNT(*) AS row_count FROM "sales" WHERE "order_date" >= ? AND "order_date" <= ?',
    )
  })

  it('фильтры — IN с плейсхолдерами и bind-параметрами, без текста пользователя в SQL', () => {
    const plan = planOf({
      metric: 'revenue',
      period: { kind: 'today' },
      filters: [{ dimension: 'region', values: ['north', 'south'] }],
    })
    const query = plan.queries[0]
    expect(query?.sql).toBe(
      'SELECT CAST(SUM("amount") AS REAL) AS value, COUNT(*) AS row_count FROM "sales" WHERE "order_date" >= ? AND "order_date" <= ? AND "region" IN (?, ?)',
    )
    expect(query?.params).toEqual(['2026-12-17', '2026-12-17~', 'north', 'south'])
    expect(query?.sql).not.toContain('north')
    expect(query?.sql).not.toContain('south')
    expect(query?.sql).not.toContain('2026-12-17')
    expect(query?.sql).not.toContain("'")
  })

  it('прямой обход resolveBiFrame отклоняется компилятором (значение фильтра вне словаря)', () => {
    const frame = {
      ...frameOf({ metric: 'revenue' }),
      filters: [{ dimension: 'region', values: ["' OR 1=1 --"] }],
    }
    expect(() => compileBiFrame(DEF, frame, resolved7)).toThrow()
  })

  it('grouped: порядок, LIMIT bind-параметром, GROUP BY по колонке измерения', () => {
    const asc = planOf(
      { metric: 'revenue', period: { kind: 'today' }, groupBy: 'region' },
      { limit: 3, order: 'asc' },
    )
    expect(asc.kind).toBe('grouped')
    expect(asc.queries).toHaveLength(1)
    expect(asc.queries[0]?.sql).toBe(
      'SELECT "region" AS label, CAST(SUM("amount") AS REAL) AS value, COUNT(*) AS row_count FROM "sales" WHERE "order_date" >= ? AND "order_date" <= ? GROUP BY "region" ORDER BY value ASC LIMIT ?',
    )
    expect(asc.queries[0]?.params).toEqual(['2026-12-17', '2026-12-17~', 3])

    const byDefault = planOf({ metric: 'revenue', period: { kind: 'today' }, groupBy: 'region' })
    expect(byDefault.queries[0]?.sql).toContain('ORDER BY value DESC LIMIT ?')
    expect(byDefault.queries[0]?.params.at(-1)).toBe(5)
  })

  it('change: два скалярных запроса — текущее и предыдущее окно', () => {
    const plan = planOf({ metric: 'revenue', period: { kind: 'today' }, action: 'change' })
    expect(plan.kind).toBe('change')
    expect(plan.queries).toHaveLength(2)
    expect(plan.queries[0]?.sql).toBe(plan.queries[1]?.sql)
    expect(plan.queries[0]?.params).toEqual(['2026-12-17', '2026-12-17~'])
    expect(plan.queries[1]?.params).toEqual(['2026-12-16', '2026-12-16~'])
    expect(describeBiSql(plan)).toBe(`${plan.queries[0]?.sql}; ${plan.queries[1]?.sql}`)
  })

  it('change с фильтром повторяет значения фильтров в обоих окнах', () => {
    const plan = planOf({
      metric: 'revenue',
      period: { kind: 'today' },
      action: 'change',
      filters: [{ dimension: 'region', values: ['north'] }],
    })
    expect(plan.queries[0]?.params).toEqual(['2026-12-17', '2026-12-17~', 'north'])
    expect(plan.queries[1]?.params).toEqual(['2026-12-16', '2026-12-16~', 'north'])
  })

  it('paramsToDisplay приводит параметры к строкам', () => {
    expect(paramsToDisplay(['2026-12-17', 5, null])).toEqual(['2026-12-17', '5', 'null'])
  })
})
