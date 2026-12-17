import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { resolveBiFrame } from './compiler.js'
import { answerBiFrame, formatBiValue } from './engine.js'
import type {
  BiDefinition,
  BiDimensionDefinition,
  BiMetricDefinition,
  BiQueryInput,
  BiRankOrder,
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
    metric({}),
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

interface Row {
  order_date: string
  region: string
  product: string
  channel: string
  customer_id: string
  quantity: number
  amount: number
  discount: number
  cost: number
  profit: number
}

const ROWS: Row[] = [
  // 12-17: сумма 3000, прибыль 1200, 3 строки, клиенты c1/c2
  {
    order_date: '2026-12-17',
    region: 'north',
    product: 'alpha',
    channel: 'web',
    customer_id: 'c1',
    quantity: 2,
    amount: 1200,
    discount: 0,
    cost: 720,
    profit: 480,
  },
  {
    order_date: '2026-12-17',
    region: 'north',
    product: 'beta',
    channel: 'shop',
    customer_id: 'c2',
    quantity: 1,
    amount: 800,
    discount: 0,
    cost: 480,
    profit: 320,
  },
  {
    order_date: '2026-12-17',
    region: 'south',
    product: 'alpha',
    channel: 'web',
    customer_id: 'c1',
    quantity: 1,
    amount: 1000,
    discount: 0,
    cost: 600,
    profit: 400,
  },
  // 12-16: сумма 2100, прибыль 700, 2 строки
  {
    order_date: '2026-12-16',
    region: 'north',
    product: 'alpha',
    channel: 'web',
    customer_id: 'c1',
    quantity: 1,
    amount: 600,
    discount: 0,
    cost: 400,
    profit: 200,
  },
  {
    order_date: '2026-12-16',
    region: 'south',
    product: 'beta',
    channel: 'shop',
    customer_id: 'c3',
    quantity: 1,
    amount: 1500,
    discount: 0,
    cost: 1000,
    profit: 500,
  },
  // 12-10: расширяет покрытие, чтобы 12-15 был внутри, но пустым
  {
    order_date: '2026-12-10',
    region: 'north',
    product: 'alpha',
    channel: 'web',
    customer_id: 'c4',
    quantity: 1,
    amount: 100,
    discount: 0,
    cost: 50,
    profit: 50,
  },
]

function createDb(): Database.Database {
  const db = new Database(':memory:')
  db.exec(`
    CREATE TABLE sales (
      order_date TEXT,
      region TEXT,
      product TEXT,
      channel TEXT,
      customer_id TEXT,
      quantity INTEGER,
      amount REAL,
      discount REAL,
      cost REAL,
      profit REAL
    )
  `)
  const insert = db.prepare(`
    INSERT INTO sales (
      order_date, region, product, channel, customer_id,
      quantity, amount, discount, cost, profit
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  for (const row of ROWS) {
    insert.run(
      row.order_date,
      row.region,
      row.product,
      row.channel,
      row.customer_id,
      row.quantity,
      row.amount,
      row.discount,
      row.cost,
      row.profit,
    )
  }
  return db
}

function makeHandle(
  db: Database.Database,
  boundsOverride?: { min: string; max: string } | null,
): BiSourceHandle {
  return {
    definition: SOURCE,
    all<T extends Record<string, unknown>>(sql: string, params: readonly unknown[]): T[] {
      return db.prepare(sql).all(...params) as T[]
    },
    get<T extends Record<string, unknown>>(sql: string, params: readonly unknown[]): T | undefined {
      return db.prepare(sql).get(...params) as T | undefined
    },
    bounds() {
      if (boundsOverride !== undefined) {
        return boundsOverride
      }
      const row = db
        .prepare('SELECT MIN("order_date") AS min, MAX("order_date") AS max FROM "sales"')
        .get() as { min: string | null; max: string | null } | undefined
      if (row == null || row.min == null || row.max == null) {
        return null
      }
      return { min: row.min.slice(0, 10), max: row.max.slice(0, 10) }
    },
    close() {
      // закрывает тест через afterEach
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

function ask(
  input: BiQueryInput,
  options: { nowMs?: number; limit?: number; order?: BiRankOrder } = {},
  customHandle: BiSourceHandle = handle,
) {
  const resolved = resolveBiFrame(DEF, input, NOW)
  if ('error' in resolved) {
    throw new Error(resolved.error)
  }
  return answerBiFrame(DEF, resolved.frame, customHandle, { nowMs: NOW, ...options })
}

describe('formatBiValue', () => {
  it('целое, дробное и проценты по-русски', () => {
    expect(formatBiValue(3000, '₽')).toBe('3 000')
    expect(formatBiValue(1234.5)).toBe('1 234,50')
    expect(formatBiValue(-42.6)).toBe('−42,60')
    expect(formatBiValue(12.5, '%')).toBe('12,5')
    expect(formatBiValue(12.34, '%')).toBe('12,34')
    expect(formatBiValue(50, '%')).toBe('50,0')
  })
})

describe('answerBiFrame: скаляр', () => {
  it('sum: значение, период, provenance и мета', () => {
    const answer = ask({ metric: 'revenue', period: { kind: 'today' } })
    expect(answer.status).toBe('answer')
    expect(answer.value).toBe('3 000 ₽')
    expect(answer.rawValue).toBe(3000)
    expect(answer.unit).toBe('₽')
    expect(answer.label).toBe('Выручка')
    expect(answer.detail).toBe('за сегодня: Выручка')
    expect(answer.items).toEqual([])
    expect(answer.meta).toBe('Продажи · Витрина продаж · ежедневно до 06:00 · владелец: Финансы')
    expect(answer.provenance.params).toEqual(['2026-12-17', '2026-12-17~'])
    expect(answer.provenance.lineage).toEqual([
      'реестр v1',
      'источник Витрина продаж',
      'таблица sales',
      'метрика revenue v1',
    ])
    expect(answer.provenance.owner).toBe('Финансы')
    expect(answer.provenance.freshness).toBe('ежедневно до 06:00')
    expect(answer.provenance.sql).toContain('?')
    expect(answer.provenance.sql).not.toContain('2026-12-17')
  })

  it('count, avg, ratio и countDistinct', () => {
    const count = ask({ metric: 'orders', period: { kind: 'today' } })
    expect(count.value).toBe('3 шт.')
    expect(count.rawValue).toBe(3)

    const avg = ask({ metric: 'avg_check', period: { kind: 'today' } })
    expect(avg.value).toBe('1 000 ₽')
    expect(avg.rawValue).toBe(1000)

    const ratio = ask({ metric: 'margin', period: { kind: 'today' } })
    expect(ratio.value).toBe('40,0 %')
    expect(ratio.rawValue).toBe(40)
    expect(ratio.unit).toBe('%')

    const distinct = ask({ metric: 'customers', period: { kind: 'today' } })
    expect(distinct.value).toBe('2 чел.')
    expect(distinct.rawValue).toBe(2)
  })

  it('фильтр по измерению: подпись словаря в detail, значение — bind-параметр', () => {
    const answer = ask({
      metric: 'revenue',
      period: { kind: 'today' },
      filters: [{ dimension: 'region', values: ['north'] }],
    })
    expect(answer.value).toBe('2 000 ₽')
    expect(answer.rawValue).toBe(2000)
    expect(answer.detail).toBe('за сегодня (Регион: Север): Выручка')
    expect(answer.provenance.params).toEqual(['2026-12-17', '2026-12-17~', 'north'])
    expect(answer.provenance.sql).not.toContain('north')
    expect(answer.provenance.sql).not.toContain('Север')
  })

  it('без свежести в реестре meta говорит об этом прямо', () => {
    const bare: BiDefinition = {
      ...DEF,
      sources: [{ ...SOURCE, freshness: undefined }],
    }
    const resolved = resolveBiFrame(bare, { metric: 'revenue', period: { kind: 'today' } }, NOW)
    if ('error' in resolved) throw new Error(resolved.error)
    const answer = answerBiFrame(bare, resolved.frame, handle, { nowMs: NOW })
    expect(answer.meta).toContain('свежесть не задана')
  })
})

describe('answerBiFrame: рейтинг по разрезу', () => {
  it('grouped desc: подписи из словаря, значения с единицей, detail с измерением', () => {
    const answer = ask({
      metric: 'revenue',
      period: { kind: 'today' },
      groupBy: 'region',
    })
    expect(answer.status).toBe('answer')
    expect(answer.value).toBe('2 000 ₽')
    expect(answer.rawValue).toBe(2000)
    expect(answer.label).toBe('Выручка')
    expect(answer.unit).toBe('₽')
    expect(answer.detail).toBe('за сегодня · Выручка по измерению «Регион»')
    expect(answer.items).toEqual([
      { label: 'Север', value: '2 000 ₽', rawValue: 2000 },
      { label: 'Юг', value: '1 000 ₽', rawValue: 1000 },
    ])
  })

  it('asc и limit работают и в SQL, и в порядке ответа', () => {
    const asc = ask(
      { metric: 'revenue', period: { kind: 'today' }, groupBy: 'region' },
      { order: 'asc' },
    )
    expect(asc.items.map((item) => item.label)).toEqual(['Юг', 'Север'])
    expect(asc.value).toBe('1 000 ₽')

    const top = ask(
      { metric: 'revenue', period: { kind: 'today' }, groupBy: 'region' },
      { limit: 1 },
    )
    expect(top.items).toEqual([{ label: 'Север', value: '2 000 ₽', rawValue: 2000 }])
  })

  it('пустой разрез внутри покрытия — честный unknown', () => {
    const answer = ask({
      metric: 'revenue',
      period: { kind: 'today' },
      groupBy: 'region',
      filters: [{ dimension: 'product', values: ['gamma'] }],
    })
    expect(answer.status).toBe('unknown')
    expect(answer.reason).toBe('за этот период нет данных по разрезу')
    expect(answer.detail).toBe('')
    expect(answer.items).toEqual([])
  })
})

describe('answerBiFrame: изменение', () => {
  it('рост: (стало − было) / |было| × 100, оба периода в detail и provenance', () => {
    const answer = ask({
      metric: 'revenue',
      period: { kind: 'today' },
      action: 'change',
    })
    expect(answer.status).toBe('answer')
    expect(answer.unit).toBe('%')
    expect(answer.label).toBe('Выручка')
    expect(answer.rawValue).toBeCloseTo(((3000 - 2100) / 2100) * 100, 9)
    expect(answer.value).toBe('42,86 %')
    expect(answer.detail).toBe(
      'за сегодня: Выручка — предыдущий период (16 дек): было 2 100 ₽, стало 3 000 ₽, изменение 42,86 %',
    )
    expect(answer.provenance.params).toEqual([
      '2026-12-17',
      '2026-12-17~',
      '2026-12-16',
      '2026-12-16~',
    ])
    expect(answer.provenance.sql.split('; ')).toHaveLength(2)
  })

  it('падение по фильтру региона даёт отрицательное изменение', () => {
    const answer = ask({
      metric: 'revenue',
      period: { kind: 'today' },
      action: 'change',
      filters: [{ dimension: 'region', values: ['south'] }],
    })
    expect(answer.status).toBe('answer')
    expect(answer.rawValue).toBeCloseTo(-100 / 3, 9)
    expect(answer.value).toBe('−33,33 %')
    expect(answer.detail).toContain('было 1 500 ₽, стало 1 000 ₽')
    expect(answer.provenance.params).toEqual([
      '2026-12-17',
      '2026-12-17~',
      'south',
      '2026-12-16',
      '2026-12-16~',
      'south',
    ])
  })

  it('change счётной метрики форматирует процент с одним знаком', () => {
    const answer = ask({ metric: 'orders', period: { kind: 'today' }, action: 'change' })
    expect(answer.value).toBe('50,0 %')
    expect(answer.detail).toBe(
      'за сегодня: Заказы — предыдущий период (16 дек): было 2 шт., стало 3 шт., изменение 50,0 %',
    )
  })

  it('пустой предыдущий период внутри покрытия — честный отказ', () => {
    const answer = ask({ metric: 'revenue', period: { kind: 'yesterday' }, action: 'change' })
    expect(answer.status).toBe('unknown')
    expect(answer.reason).toBe('предыдущий период пуст — изменение не посчитать')
    expect(answer.detail).toBe('')
    expect(answer.value).toBeUndefined()
  })
})

describe('answerBiFrame: покрытие и честный ноль', () => {
  it('период до начала данных — unknown с датой начала', () => {
    const answer = ask({
      metric: 'revenue',
      period: { kind: 'month', year: 2026, month: 11 },
    })
    expect(answer.status).toBe('unknown')
    expect(answer.reason).toBe('за этот период данных нет — данные начинаются 10 дек')
    expect(answer.detail).toBe('')
    expect(answer.items).toEqual([])
  })

  it('период после конца данных — unknown с датой конца', () => {
    const answer = ask({ metric: 'revenue', period: { kind: 'year', year: 2027 } })
    expect(answer.status).toBe('unknown')
    expect(answer.reason).toBe('за этот период данных нет — данные заканчиваются 17 дек')
  })

  it('нет данных в источнике — unknown', () => {
    const emptyHandle = makeHandle(db, null)
    const answer = ask({ metric: 'revenue', period: { kind: 'today' } }, {}, emptyHandle)
    expect(answer.status).toBe('unknown')
    expect(answer.reason).toBe('в источнике нет данных')
  })

  it('change проверяет и предыдущее окно на покрытие', () => {
    const answer = ask({
      metric: 'revenue',
      period: { kind: 'month', year: 2026, month: 12 },
      action: 'change',
    })
    expect(answer.status).toBe('unknown')
    expect(answer.reason).toBe('за предыдущий период данных нет — данные начинаются 10 дек')
  })

  it('нулевая выборка в покрытии: sum/count — честный 0, avg/ratio — unknown', () => {
    const filter = [{ dimension: 'product', values: ['gamma'] }]

    const sum = ask({ metric: 'revenue', filters: filter })
    expect(sum.status).toBe('answer')
    expect(sum.rawValue).toBe(0)
    expect(sum.value).toBe('0 ₽')

    const count = ask({ metric: 'orders', filters: filter })
    expect(count.status).toBe('answer')
    expect(count.rawValue).toBe(0)
    expect(count.value).toBe('0 шт.')

    const avg = ask({ metric: 'avg_check', filters: filter })
    expect(avg.status).toBe('unknown')
    expect(avg.reason).toBe('за этот период нет записей')
    expect(avg.detail).toBe('')

    const ratio = ask({ metric: 'margin', filters: filter })
    expect(ratio.status).toBe('unknown')
    expect(ratio.reason).toBe('за этот период нет записей')
  })
})
