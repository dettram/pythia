/**
 * Демонстрационный набор B0: продажи. Синтетические заказы в SQLite
 * (read-only для коннектора), даты с 2026-09-01 по сегодняшний день UTC.
 * Генератор детерминирован по дате: строки прошлых дней не меняются при
 * следующих запусках. Реестр метрик — JSON-совместимый объект (metrics-as-code).
 */

import { existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import Database from 'better-sqlite3'

import type { BiDefinition, BiPeriodInput } from './types.js'

export const DEMO_SALES_TABLE = 'sales'
export const DEMO_SALES_FILE = 'bi-demo.sqlite'
export const DEMO_START_DAY = '2026-09-01'

const DAY_MS = 86_400_000
const COLUMNS = [
  'order_id',
  'order_date',
  'customer_id',
  'region',
  'product',
  'channel',
  'quantity',
  'amount',
  'discount',
  'cost',
  'profit',
] as const

const REGIONS = [
  { value: 'moscow', label: 'Москва', synonyms: ['москва', 'москве', 'москву', 'мск'] },
  {
    value: 'spb',
    label: 'Санкт-Петербург',
    synonyms: ['санкт-петербург', 'петербург', 'спб', 'питер'],
  },
  { value: 'ural', label: 'Урал', synonyms: ['урал', 'урале', 'урала', 'уралу'] },
  { value: 'siberia', label: 'Сибирь', synonyms: ['сибирь', 'сибири'] },
]

const PRODUCTS = [
  {
    value: 'laptop',
    label: 'Ноутбук',
    synonyms: ['ноутбук', 'ноутбуки', 'ноутбуков', 'лаптоп'],
    price: 55_000,
    costRate: 0.68,
  },
  {
    value: 'monitor',
    label: 'Монитор',
    synonyms: ['монитор', 'мониторы', 'мониторов'],
    price: 18_000,
    costRate: 0.62,
  },
  {
    value: 'keyboard',
    label: 'Клавиатура',
    synonyms: ['клавиатура', 'клавиатуры', 'клавиатур'],
    price: 3_500,
    costRate: 0.55,
  },
  {
    value: 'printer',
    label: 'Принтер',
    synonyms: ['принтер', 'принтеры', 'принтеров'],
    price: 12_000,
    costRate: 0.6,
  },
]

const CHANNELS = [
  { value: 'online', label: 'Онлайн', synonyms: ['онлайн', 'интернет', 'веб', 'сайт'] },
  {
    value: 'retail',
    label: 'Розница',
    synonyms: ['розница', 'розницу', 'розницы', 'розничные', 'магазин'],
  },
  {
    value: 'partners',
    label: 'Партнёры',
    synonyms: ['партнеры', 'партнёры', 'партнер', 'партнёров', 'партнеров', 'партнёрам'],
  },
]

const DEFAULT_PERIOD: BiPeriodInput = { kind: 'lastDays', days: 30 }
const ALL_DIMENSIONS = ['region', 'product', 'channel']

/** Реестр демо-набора (тот же контракт, что JSON-файл клиента). */
export function demoBiRegistry(databaseFile: string = DEMO_SALES_FILE): BiDefinition {
  return {
    version: 1,
    name: 'Демо-продажи',
    description:
      'Синтетический набор заказов для пилота B0: регионы, товары и каналы продаж; даты с 01.09.2026 по сегодня.',
    sources: [
      {
        id: 'sales',
        label: 'Витрина демо-продаж',
        kind: 'sqlite',
        path: databaseFile,
        table: DEMO_SALES_TABLE,
        timeColumn: 'order_date',
        freshness: 'демо-набор, генерируется по дату запуска',
        columns: {
          order_id: 'text',
          order_date: 'date',
          customer_id: 'text',
          region: 'text',
          product: 'text',
          channel: 'text',
          quantity: 'integer',
          amount: 'real',
          discount: 'real',
          cost: 'real',
          profit: 'real',
        },
        columnLabels: {
          order_id: 'Номер заказа',
          order_date: 'Дата заказа',
          customer_id: 'Клиент',
          region: 'Регион',
          product: 'Товар',
          channel: 'Канал',
          quantity: 'Количество',
          amount: 'Сумма',
          discount: 'Скидка',
          cost: 'Себестоимость',
          profit: 'Прибыль',
        },
      },
    ],
    dimensions: [
      {
        id: 'region',
        source: 'sales',
        label: 'Регион',
        column: 'region',
        synonyms: ['регион', 'регионы', 'региона', 'регионам', 'регионах', 'область', 'области'],
        values: REGIONS,
      },
      {
        id: 'product',
        source: 'sales',
        label: 'Товар',
        column: 'product',
        synonyms: ['товар', 'товары', 'товара', 'товаров', 'товарам', 'продукт', 'продукты'],
        values: PRODUCTS.map(({ value, label, synonyms }) => ({ value, label, synonyms })),
      },
      {
        id: 'channel',
        source: 'sales',
        label: 'Канал',
        column: 'channel',
        synonyms: ['канал', 'каналы', 'канала', 'каналам', 'каналах', 'продажи по каналам'],
        values: CHANNELS,
      },
    ],
    metrics: [
      {
        id: 'sales.revenue',
        label: 'Выручка',
        description: 'Сумма выручки от заказов в рублях за период',
        owner: 'Отдел продаж',
        source: 'sales',
        unit: '₽',
        synonyms: ['выручк', 'выручка', 'оборот', 'обороты', 'реализац', 'продаж'],
        aggregate: { op: 'sum', column: 'amount' },
        defaultPeriod: DEFAULT_PERIOD,
        dimensions: ALL_DIMENSIONS,
        version: 1,
        goal: { target: 7_000_000, direction: 'up' },
        certified: true,
        history: [
          {
            version: 1,
            date: '2026-12-17',
            note: 'Первый выпуск показателя: сумма продаж по всем регионам и каналам.',
          },
        ],
      },
      {
        id: 'sales.orders',
        label: 'Заказы',
        description: 'Количество заказов за период',
        owner: 'Отдел продаж',
        source: 'sales',
        unit: 'шт.',
        synonyms: ['заказ', 'заказы', 'заказов', 'заказа', 'заказам', 'заявк'],
        aggregate: { op: 'count' },
        defaultPeriod: DEFAULT_PERIOD,
        dimensions: ALL_DIMENSIONS,
        version: 1,
      },
      {
        id: 'sales.units',
        label: 'Продано товаров',
        description: 'Суммарное количество проданных единиц товара',
        owner: 'Отдел продаж',
        source: 'sales',
        unit: 'шт.',
        synonyms: [
          'продано товаров',
          'проданных товаров',
          'количество товаров',
          'штук',
          'единиц',
          'единицы товара',
        ],
        aggregate: { op: 'sum', column: 'quantity' },
        defaultPeriod: DEFAULT_PERIOD,
        dimensions: ALL_DIMENSIONS,
        version: 1,
      },
      {
        id: 'sales.avg_check',
        label: 'Средний чек',
        description: 'Средняя сумма одного заказа',
        owner: 'Отдел продаж',
        source: 'sales',
        unit: '₽',
        synonyms: ['средний чек', 'среднего чека', 'среднему чеку', 'средним чеком', 'чек'],
        aggregate: { op: 'avg', column: 'amount' },
        defaultPeriod: DEFAULT_PERIOD,
        dimensions: ALL_DIMENSIONS,
        version: 1,
      },
      {
        id: 'sales.profit',
        label: 'Прибыль',
        description: 'Суммарная прибыль по заказам',
        owner: 'Финансы',
        source: 'sales',
        unit: '₽',
        synonyms: ['прибыл', 'прибыль', 'прибыли', 'прибылью'],
        aggregate: { op: 'sum', column: 'profit' },
        defaultPeriod: DEFAULT_PERIOD,
        dimensions: ALL_DIMENSIONS,
        version: 1,
      },
      {
        id: 'sales.margin',
        label: 'Маржинальность',
        description: 'Доля прибыли в выручке, в процентах',
        owner: 'Финансы',
        source: 'sales',
        unit: '%',
        synonyms: ['марж', 'маржа', 'маржи', 'маржинальность', 'маржинальности', 'рентабельн'],
        ratio: {
          numerator: { op: 'sum', column: 'profit' },
          denominator: { op: 'sum', column: 'amount' },
          scale: 100,
        },
        defaultPeriod: DEFAULT_PERIOD,
        dimensions: ALL_DIMENSIONS,
        version: 1,
      },
      {
        id: 'sales.discount',
        label: 'Скидки',
        description: 'Сумма предоставленных скидок',
        owner: 'Отдел продаж',
        source: 'sales',
        unit: '₽',
        synonyms: ['скидк', 'скидка', 'скидки', 'скидок', 'скидками'],
        aggregate: { op: 'sum', column: 'discount' },
        defaultPeriod: DEFAULT_PERIOD,
        dimensions: ALL_DIMENSIONS,
        version: 1,
      },
      {
        id: 'sales.customers',
        label: 'Клиенты',
        description: 'Количество уникальных клиентов с заказами',
        owner: 'Отдел продаж',
        source: 'sales',
        unit: 'чел.',
        synonyms: ['клиент', 'клиенты', 'клиентов', 'клиентам', 'покупател', 'покупатели'],
        aggregate: { op: 'countDistinct', column: 'customer_id' },
        defaultPeriod: DEFAULT_PERIOD,
        dimensions: ALL_DIMENSIONS,
        version: 1,
      },
      {
        id: 'sales.avg_units',
        label: 'Среднее количество в заказе',
        description: 'Среднее число единиц товара в одном заказе',
        owner: 'Отдел продаж',
        source: 'sales',
        unit: 'шт.',
        synonyms: [
          'среднее количество',
          'среднего количества',
          'среднее количество товаров в заказе',
          'среднее число товаров',
          'среднее количество товаров',
          'товаров в заказе',
          'единиц в заказе',
        ],
        aggregate: { op: 'avg', column: 'quantity' },
        defaultPeriod: DEFAULT_PERIOD,
        dimensions: ALL_DIMENSIONS,
        version: 1,
      },
      {
        id: 'sales.avg_price',
        label: 'Средняя цена единицы',
        description: 'Средняя цена одной проданной единицы товара',
        owner: 'Отдел продаж',
        source: 'sales',
        unit: '₽',
        synonyms: [
          'средняя цена',
          'средней цены',
          'среднюю цену',
          'средняя стоимость',
          'средняя цена единицы',
          'цену единицы',
        ],
        ratio: {
          numerator: { op: 'sum', column: 'amount' },
          denominator: { op: 'sum', column: 'quantity' },
        },
        defaultPeriod: DEFAULT_PERIOD,
        dimensions: ALL_DIMENSIONS,
        version: 1,
      },
    ],
  }
}

function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

function shiftDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

/** LCG — простой детерминированный генератор для демо-строк. */
function nextRandom(state: number): { state: number; value: number } {
  const next = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
  return { state: next, value: next / 0x1_0000_0000 }
}

function seedForDay(day: string): number {
  let hash = 2_166_136_261
  for (let index = 0; index < day.length; index += 1) {
    hash ^= day.charCodeAt(index)
    hash = Math.imul(hash, 16_777_619) >>> 0
  }
  return hash >>> 0
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/**
 * Создаёт (перезаписывает) SQLite-файл с демо-заказами по дату nowMs.
 * Детерминирован: один и тот же nowMs и путь дают одинаковые строки.
 */
export function createDemoSalesDatabase(path: string, nowMs: number = Date.now()): void {
  mkdirSync(dirname(path), { recursive: true })
  if (existsSync(path)) {
    const existing = new Database(path)
    existing.close()
  }
  const db = new Database(path)
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS ${DEMO_SALES_TABLE} (
        order_id    TEXT PRIMARY KEY,
        order_date  TEXT NOT NULL,
        customer_id TEXT NOT NULL,
        region      TEXT NOT NULL,
        product     TEXT NOT NULL,
        channel     TEXT NOT NULL,
        quantity    INTEGER NOT NULL,
        amount      REAL NOT NULL,
        discount    REAL NOT NULL,
        cost        REAL NOT NULL,
        profit      REAL NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_bi_demo_sales_date ON ${DEMO_SALES_TABLE} (order_date);
      CREATE INDEX IF NOT EXISTS idx_bi_demo_sales_region ON ${DEMO_SALES_TABLE} (region, order_date);
      CREATE INDEX IF NOT EXISTS idx_bi_demo_sales_product ON ${DEMO_SALES_TABLE} (product, order_date);
      CREATE INDEX IF NOT EXISTS idx_bi_demo_sales_channel ON ${DEMO_SALES_TABLE} (channel, order_date);
      DELETE FROM ${DEMO_SALES_TABLE};
    `)
    const insert = db.prepare(`
      INSERT INTO ${DEMO_SALES_TABLE}
        (order_id, order_date, customer_id, region, product, channel, quantity, amount, discount, cost, profit)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const today = utcDay(nowMs)
    const write = db.transaction(() => {
      for (let day = DEMO_START_DAY; day <= today; day = shiftDay(day, 1)) {
        let rng = seedForDay(day)
        const dayIndex = Math.round(
          (Date.parse(`${day}T00:00:00.000Z`) - Date.parse(`${DEMO_START_DAY}T00:00:00.000Z`)) /
            DAY_MS,
        )
        const orderCount = 2 + (dayIndex % 3)
        for (let index = 0; index < orderCount; index += 1) {
          const pick = (count: number): number => {
            rng = nextRandom(rng).state
            return Math.floor((rng / 0x1_0000_0000) * count)
          }
          const region = REGIONS[pick(REGIONS.length)] ?? REGIONS[0]!
          const product = PRODUCTS[pick(PRODUCTS.length)] ?? PRODUCTS[0]!
          const channel = CHANNELS[pick(CHANNELS.length)] ?? CHANNELS[0]!
          const customerNumber = 1 + (rng % 40)
          rng = nextRandom(rng).state
          const quantity = 1 + pick(5)
          const gross = product.price * quantity
          const discountRate = pick(10) < 2 ? 0.1 : pick(10) < 4 ? 0.05 : 0
          const discount = round2(gross * discountRate)
          const amount = round2(gross - discount)
          const cost = round2(gross * product.costRate)
          const profit = round2(amount - cost)
          insert.run(
            `ORD-${day.replaceAll('-', '')}-${String(index + 1).padStart(2, '0')}`,
            day,
            `C${String(customerNumber).padStart(3, '0')}`,
            region.value,
            product.value,
            channel.value,
            quantity,
            amount,
            discount,
            cost,
            profit,
          )
        }
      }
    })
    write()
  } finally {
    db.close()
  }
}

/**
 * Гарантирует наличие демо-базы для запуска сервера: если файла нет или она
 * устарела (последняя дата старше вчерашнего дня), пересоздаёт по nowMs.
 */
export function ensureDemoSalesDatabase(path: string, nowMs: number = Date.now()): void {
  if (existsSync(path)) {
    try {
      const db = new Database(path, { readonly: true })
      const row = db.prepare(`SELECT max(order_date) AS maxDate FROM ${DEMO_SALES_TABLE}`).get() as
        { maxDate: string | null } | undefined
      db.close()
      const yesterday = shiftDay(utcDay(nowMs), -1)
      if (row?.maxDate != null && row.maxDate >= yesterday) {
        return
      }
    } catch {
      // Битый файл демо-набора пересоздаём ниже.
    }
  }
  createDemoSalesDatabase(path, nowMs)
}

export const DEMO_COLUMNS = COLUMNS
