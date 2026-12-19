import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { BiSourceError } from './connectors.js'
import { drillBiQuery } from './drill.js'
import type {
  BiDefinition,
  BiDimensionDefinition,
  BiMetricDefinition,
  BiQueryInput,
  BiSourceDefinition,
  BiSourceHandle,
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
    customer_id: 'text',
    amount: 'real',
    cost: 'real',
  },
  columnLabels: {
    region: 'Регион',
    amount: 'Сумма',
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
    defaultPeriod: { kind: 'lastDays', days: 2 },
    dimensions: ['region', 'product'],
    version: 3,
    ...overrides,
  }
}

const DEF: BiDefinition = {
  version: 2,
  name: 'Продажи',
  sources: [SOURCE],
  dimensions: DIMENSIONS,
  metrics: [metric({})],
}

interface Row {
  order_date: string
  region: string
  product: string
  customer_id: string | null
  amount: number
  cost: number
}

const ROWS: Row[] = [
  // Вне периода lastDays 2 (16–17 дек)
  {
    order_date: '2026-12-15',
    region: 'north',
    product: 'alpha',
    customer_id: 'c1',
    amount: 100,
    cost: 41,
  },
  // Внутри периода
  {
    order_date: '2026-12-16',
    region: 'north',
    product: 'alpha',
    customer_id: 'c1',
    amount: 200,
    cost: 82,
  },
  {
    order_date: '2026-12-16',
    region: 'south',
    product: 'beta',
    customer_id: 'c2',
    amount: 150,
    cost: 61,
  },
  {
    order_date: '2026-12-17',
    region: 'north',
    product: 'beta',
    customer_id: 'c3',
    amount: 300,
    cost: 101,
  },
  {
    order_date: '2026-12-17',
    region: 'north',
    product: 'alpha',
    customer_id: null,
    amount: 50,
    cost: 20,
  },
]

function createDb(): Database.Database {
  const db = new Database(':memory:')
  db.exec(`
    CREATE TABLE sales (
      order_date TEXT,
      region TEXT,
      product TEXT,
      customer_id TEXT,
      amount REAL,
      cost REAL
    )
  `)
  const insert = db.prepare(`
    INSERT INTO sales (order_date, region, product, customer_id, amount, cost)
    VALUES (?, ?, ?, ?, ?, ?)
  `)
  for (const row of ROWS) {
    insert.run(row.order_date, row.region, row.product, row.customer_id, row.amount, row.cost)
  }
  return db
}

function makeHandle(
  db: Database.Database,
  definition: BiSourceDefinition = SOURCE,
): BiSourceHandle {
  return {
    definition,
    all<T extends Record<string, unknown>>(sql: string, params: readonly unknown[]): T[] {
      return db.prepare(sql).all(...params) as T[]
    },
    get<T extends Record<string, unknown>>(sql: string, params: readonly unknown[]): T | undefined {
      return db.prepare(sql).get(...params) as T | undefined
    },
    bounds() {
      const row = db
        .prepare('SELECT MIN("order_date") AS min, MAX("order_date") AS max FROM "sales"')
        .get() as { min: string | null; max: string | null } | undefined
      if (row == null || row.min == null || row.max == null) {
        return null
      }
      return { min: row.min.slice(0, 10), max: row.max.slice(0, 10) }
    },
    close() {
      // тест закрывает базу после каждого кейса
    },
  }
}

let db: Database.Database
let handle: BiSourceHandle

beforeEach(() => {
  db = createDb()
  handle = makeHandle(db)
})

afterEach(() => {
  db.close()
})

function drill(
  input: BiQueryInput,
  options: { nowMs?: number; limit?: number; hiddenColumns?: string[] } = {},
  customHandle: BiSourceHandle = handle,
) {
  return drillBiQuery(DEF, input, customHandle, { nowMs: NOW, ...options })
}

describe('drillBiQuery: строки и колонки', () => {
  it('возвращает детальные строки периода в объявленном порядке колонок и подписями', () => {
    const result = drill({ metric: 'revenue' })
    expect(result.status).toBe('answer')
    expect(result.columns).toEqual([
      { id: 'order_date', label: 'order_date' },
      { id: 'region', label: 'Регион' },
      { id: 'product', label: 'product' },
      { id: 'customer_id', label: 'customer_id' },
      { id: 'amount', label: 'Сумма' },
      { id: 'cost', label: 'cost' },
    ])
    expect(result.total).toBe(4)
    expect(result.truncated).toBe(false)
    expect(result.rows).toHaveLength(4)
    expect(result.rows.every((row) => row.length === 6)).toBe(true)
    // порядок — по колонке времени (новые сверху)
    expect(result.rows.map((row) => row[0])).toEqual([
      '2026-12-17',
      '2026-12-17',
      '2026-12-16',
      '2026-12-16',
    ])
  })

  it('пустое значение колонки превращается в пустую строку', () => {
    const result = drill({
      metric: 'revenue',
      filters: [{ dimension: 'product', values: ['alpha'] }],
    })
    expect(result.status).toBe('answer')
    // 17 дек: north/alpha без клиента, 16 дек: north/alpha c1
    expect(result.rows[0]?.[0]).toBe('2026-12-17')
    expect(result.rows[0]?.[3]).toBe('')
    expect(result.rows[1]?.[0]).toBe('2026-12-16')
    expect(result.rows[1]?.[3]).toBe('c1')
  })

  it('период «сегодня» ограничивает выборку одним днём', () => {
    const result = drill({ metric: 'revenue', period: { kind: 'today' } })
    expect(result.status).toBe('answer')
    expect(result.total).toBe(2)
    expect(result.rows.map((row) => row[0])).toEqual(['2026-12-17', '2026-12-17'])
  })

  it('фильтры измерений применяются через bind-параметры', () => {
    const result = drill({
      metric: 'revenue',
      period: { kind: 'lastDays', days: 2 },
      filters: [
        { dimension: 'region', values: ['north'] },
        { dimension: 'product', values: ['alpha'] },
      ],
    })
    expect(result.status).toBe('answer')
    expect(result.total).toBe(2)
    expect(result.rows.map((row) => row[0])).toEqual(['2026-12-17', '2026-12-16'])
    expect(result.rows.map((row) => row[1])).toEqual(['Север', 'Север'])
    expect(result.rows.map((row) => row[2])).toEqual(['Альфа', 'Альфа'])
  })
})

describe('drillBiQuery: лимит и секретность', () => {
  it('limit обрезает строки, total остаётся полным, truncated = true', () => {
    const result = drill({ metric: 'revenue' }, { limit: 2 })
    expect(result.status).toBe('answer')
    expect(result.rows).toHaveLength(2)
    expect(result.total).toBe(4)
    expect(result.truncated).toBe(true)
  })

  it('limit клампится 1..200, по умолчанию 50', () => {
    const zero = drill({ metric: 'revenue' }, { limit: 0 })
    expect(zero.rows).toHaveLength(1)
    expect(zero.provenance.params[zero.provenance.params.length - 1]).toBe('1')

    const huge = drill({ metric: 'revenue' }, { limit: 999 })
    expect(huge.provenance.params[huge.provenance.params.length - 1]).toBe('200')

    const byDefault = drill({ metric: 'revenue' })
    expect(byDefault.provenance.params[byDefault.provenance.params.length - 1]).toBe('50')
  })

  it('скрытые колонки (case-insensitive) не попадают ни в колонки, ни в строки, ни в SQL', () => {
    const result = drill({ metric: 'revenue' }, { hiddenColumns: ['CoSt'] })
    expect(result.status).toBe('answer')
    expect(result.columns.map((column) => column.id)).toEqual([
      'order_date',
      'region',
      'product',
      'customer_id',
      'amount',
    ])
    expect(result.rows.every((row) => row.length === 5)).toBe(true)
    expect(result.provenance.sql).not.toContain('"cost"')
    expect(result.columns.some((column) => column.id.toLowerCase() === 'cost')).toBe(false)
    // значения cost (41, 82, 61, 101) не утекают в строки
    const flat = result.rows.flat()
    expect(flat).not.toContain('101')
    expect(flat).not.toContain('82')
  })

  it('provenance содержит SQL с плейсхолдерами, bind-параметры, родословную, свежесть, владельца и мету', () => {
    const result = drill({
      metric: 'revenue',
      filters: [{ dimension: 'region', values: ['north'] }],
    })
    expect(result.status).toBe('answer')
    expect(result.provenance.sql).toBe(
      'SELECT "order_date", "region", "product", "customer_id", "amount", "cost" ' +
        'FROM "sales" WHERE "order_date" >= ? AND "order_date" <= ? AND "region" IN (?) ' +
        'ORDER BY "order_date" DESC LIMIT ?',
    )
    expect(result.provenance.sql).not.toContain('north')
    expect(result.provenance.sql).not.toContain('2026-12-16')
    expect(result.provenance.params).toEqual(['2026-12-16', '2026-12-17~', 'north', '50'])
    expect(result.provenance.lineage).toEqual([
      'реестр v2',
      'источник Витрина продаж',
      'таблица sales',
      'метрика revenue v3',
    ])
    expect(result.provenance.freshness).toBe('ежедневно до 06:00')
    expect(result.provenance.owner).toBe('Финансы')
    expect(result.meta).toBe('Продажи · Витрина продаж · ежедневно до 06:00 · владелец: Финансы')
  })
})

describe('drillBiQuery: честные отказы', () => {
  it('неизвестная метрика — unknown с пустым provenance и meta реестра', () => {
    const result = drill({ metric: 'nope' })
    expect(result.status).toBe('unknown')
    expect(result.reason).toContain('не найден')
    expect(result.columns).toEqual([])
    expect(result.rows).toEqual([])
    expect(result.total).toBe(0)
    expect(result.truncated).toBe(false)
    expect(result.provenance).toEqual({
      sql: '',
      params: [],
      lineage: [],
      freshness: null,
      owner: '',
    })
    expect(result.meta).toBe('Продажи')
  })

  it('неизвестное измерение фильтра — unknown, владелец берётся из найденной метрики', () => {
    const result = drill({
      metric: 'revenue',
      filters: [{ dimension: 'nope', values: ['x'] }],
    })
    expect(result.status).toBe('unknown')
    expect(result.reason).toContain('не найдено')
    expect(result.columns).toEqual([])
    expect(result.rows).toEqual([])
    expect(result.total).toBe(0)
    expect(result.provenance.sql).toBe('')
    expect(result.provenance.owner).toBe('Финансы')
    expect(result.meta).toBe('Продажи')
  })

  it('инъекция в значение фильтра вне реестра отклоняется рамкой до SQL', () => {
    const result = drill({
      metric: 'revenue',
      filters: [{ dimension: 'region', values: ["north' OR 1=1 --"] }],
    })
    expect(result.status).toBe('unknown')
    expect(result.reason).toContain('не входит в допустимые значения')
    expect(result.provenance.sql).toBe('')
    expect(result.rows).toEqual([])
    expect(result.total).toBe(0)
  })

  it('ошибка источника превращается в unknown с русской причиной', () => {
    const failing: BiSourceHandle = {
      definition: SOURCE,
      all() {
        throw new BiSourceError('SOURCE_CLOSED', 'Источник уже закрыт')
      },
      get() {
        throw new BiSourceError('SOURCE_CLOSED', 'Источник уже закрыт')
      },
      bounds() {
        return null
      },
      close() {
        // ничего
      },
    }
    const result = drill({ metric: 'revenue' }, {}, failing)
    expect(result.status).toBe('unknown')
    expect(result.reason).toBe('Источник уже закрыт')
    expect(result.rows).toEqual([])
    expect(result.total).toBe(0)
    expect(result.provenance.owner).toBe('Финансы')
    expect(result.meta).toBe('Продажи')
  })

  it('неожиданная ошибка источника без путей в причине', () => {
    const failing: BiSourceHandle = {
      definition: SOURCE,
      all() {
        throw new Error('SQLITE_ERROR: C:\\secret\\sales.db повреждён')
      },
      get() {
        throw new Error('SQLITE_ERROR: C:\\secret\\sales.db повреждён')
      },
      bounds() {
        return null
      },
      close() {
        // ничего
      },
    }
    const result = drill({ metric: 'revenue' }, {}, failing)
    expect(result.status).toBe('unknown')
    expect(result.reason).toBe('SQLITE_ERROR: повреждён')
    expect(result.reason).not.toContain('secret')
  })
})
