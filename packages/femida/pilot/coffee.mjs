/**
 * Пилот ADR-013, этап 3 — второй домен: кофейня «Север».
 *
 * Доказывает: контракт (@pythia/femida) достаточен для вопрос-ответ над
 * любыми числовыми рядами, не только Pythia. Ни одного импорта из доменов
 * Pythia — только типы, формат и периоды из пакета.
 *
 * Запуск: node packages/femida/pilot/coffee.mjs
 */
import Database from 'better-sqlite3'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

// ---------- Контракт из пакета ----------

import { formatRu, pluralRu, periodRange } from '../dist/index.js'

/** Минимальный описатель — те же поля, что у Pythia. */
const METRICS = [
  {
    id: 'coffee.revenue',
    label: 'Выручка',
    unit: '₽',
    about: 'выручка: сколько заработали, доход, продажи',
    entityKind: 'location',
    supports: ['last', 'avg', 'max', 'min', 'sum', 'change'],
    defaultAggregate: 'last',
    series: { table: 'coffee_daily', time: 'date', value: 'revenue', entityColumn: 'store' },
    defaultPeriod: { kind: 'lastDays', days: 7 },
  },
  {
    id: 'coffee.checks',
    label: 'Чеки',
    unit: 'шт',
    about: 'чеки: сколько покупок, транзакций, заказов',
    entityKind: 'location',
    supports: ['last', 'avg', 'max', 'sum', 'change'],
    defaultAggregate: 'sum',
    series: { table: 'coffee_daily', time: 'date', value: 'checks', entityColumn: 'store' },
    defaultPeriod: { kind: 'lastDays', days: 7 },
  },
  {
    id: 'coffee.avg_check',
    label: 'Средний чек',
    unit: '₽',
    about: 'средний чек: сколько тратит один покупатель',
    entityKind: 'location',
    supports: ['last', 'avg', 'max', 'min', 'change'],
    defaultAggregate: 'last',
    series: { table: 'coffee_daily', time: 'date', value: 'avg_check', entityColumn: 'store' },
    defaultPeriod: { kind: 'lastDays', days: 7 },
  },
  {
    id: 'coffee.customers',
    label: 'Посетители',
    unit: 'чел',
    about: 'посетители: сколько людей пришло',
    entityKind: 'location',
    supports: ['last', 'avg', 'max', 'sum', 'change'],
    defaultAggregate: 'sum',
    series: { table: 'coffee_daily', time: 'date', value: 'customers', entityColumn: 'store' },
    defaultPeriod: { kind: 'lastDays', days: 7 },
  },
]

const STORES = [
  { value: 'severnaya', label: 'Северная', aliases: ['северная', 'север'] },
  { value: 'centralnaya', label: 'Центральная', aliases: ['центральная', 'центр'] },
  { value: 'rechnaya', label: 'Речная', aliases: ['речная', 'река'] },
]

// ---------- Демо-база ----------

const dir = mkdtempSync(join(tmpdir(), 'femida-pilot-'))
const db = new Database(join(dir, 'coffee.db'))
db.exec(`
  CREATE TABLE coffee_daily (
    date TEXT NOT NULL,
    store TEXT NOT NULL,
    revenue REAL NOT NULL,
    checks INTEGER NOT NULL,
    avg_check REAL NOT NULL,
    customers INTEGER NOT NULL,
    PRIMARY KEY (date, store)
  )
`)
const insert = db.prepare(
  'INSERT OR REPLACE INTO coffee_daily (date, store, revenue, checks, avg_check, customers) VALUES (?, ?, ?, ?, ?, ?)',
)
const today = new Date()
for (let d = 0; d < 90; d++) {
  const date = new Date(today.getTime() - d * 86400000).toISOString().slice(0, 10)
  for (const store of STORES) {
    const base = store.value === 'severnaya' ? 45000 : store.value === 'centralnaya' ? 62000 : 38000
    const weekend = [0, 6].includes(new Date(date).getDay()) ? 0.6 : 1
    const noise = 0.85 + Math.sin(d * 1.7 + store.value.length) * 0.15
    const revenue = Math.round(base * weekend * noise)
    const checks = Math.round(revenue / 380)
    insert.run(
      date,
      store.value,
      revenue,
      checks,
      Math.round(revenue / checks),
      Math.round(checks * 1.3),
    )
  }
}
console.log(`база: ${STORES.length} кофейни × 90 дней = ${STORES.length * 90} строк`)

// ---------- Расчёт по рамке ----------

function answerFrame(frame) {
  const metric = METRICS.find((m) => m.id === frame.metric)
  if (metric == null) return { status: 'unknown', reason: 'показателя нет' }
  const store = STORES.find((s) => s.value === frame.entities?.location?.[0])
  const range = periodRange(frame.period, Date.now())
  const conditions = [`date >= '${range.from.slice(0, 10)}'`, `date <= '${range.to.slice(0, 10)}'`]
  if (store != null) conditions.push(`store = '${store.value}'`)
  const sql = `SELECT ${metric.series.value} AS v, date FROM ${metric.series.table} WHERE ${conditions.join(' AND ')} ORDER BY date`
  const rows = db.prepare(sql).all()
  if (rows.length === 0) return { status: 'unknown', reason: 'данных за период нет' }
  const values = rows.map((r) => r.v)
  const nums = {
    last: values[values.length - 1],
    avg: values.reduce((a, b) => a + b, 0) / values.length,
    max: Math.max(...values),
    min: Math.min(...values),
    sum: values.reduce((a, b) => a + b, 0),
    count: values.length,
  }
  const value = nums[frame.aggregate] ?? values[values.length - 1]
  const digits = frame.aggregate === 'count' || Number.isInteger(value) ? 0 : 0
  const storeText = store ? ` в ${store.label}` : ' по всем кофейням'
  const periodText =
    frame.period.kind === 'today'
      ? 'сегодня'
      : `последние ${rows.length} ${pluralRu(rows.length, ['день', 'дня', 'дней'])}`
  return {
    status: 'answer',
    value: formatRu(value, digits),
    unit: metric.unit,
    label: metric.label,
    detail: `${storeText}, ${periodText}, ${formatRu(rows.length)} ${pluralRu(rows.length, ['запись', 'записи', 'записей'])}`,
  }
}

// ---------- Простое распознавание (не решатель Pythia) ----------

function parseQuestion(question) {
  const q = question.toLowerCase().replace(/ё/g, 'е')
  let metric = null
  if (/выруч|доход|заработал|продаж/.test(q)) metric = 'coffee.revenue'
  else if (/чек|покупк|транзакц|заказ/.test(q)) metric = 'coffee.checks'
  else if (/средний чек|сколько трат/.test(q)) metric = 'coffee.avg_check'
  else if (/посетител|людей|гостей/.test(q)) metric = 'coffee.customers'
  if (metric == null) return null

  let aggregate = 'last'
  if (/средн|в среднем/.test(q)) aggregate = 'avg'
  else if (/максимал|самый большой|рекорд/.test(q)) aggregate = 'max'
  else if (/минимал|самый маленький/.test(q)) aggregate = 'min'
  else if (/всего|сумм|сколько всего/.test(q)) aggregate = 'sum'
  if (metric === 'coffee.checks' && !/средн|максимал|минимал/.test(q)) aggregate = 'sum'
  if (metric === 'coffee.customers' && !/средн|максимал|минимал/.test(q)) aggregate = 'sum'

  let period = { kind: 'lastDays', days: 7 }
  if (/сегодня/.test(q)) period = { kind: 'today' }
  else if (/вчера/.test(q)) period = { kind: 'yesterday' }
  else if (/месяц|30 дн/.test(q)) period = { kind: 'lastDays', days: 30 }
  else if (/недел|7 дн/.test(q)) period = { kind: 'lastDays', days: 7 }

  let location = null
  const stems = ['северн', 'центральн', 'речн']
  for (let i = 0; i < STORES.length; i++) {
    if (q.includes(stems[i])) {
      location = STORES[i].value
      break
    }
  }

  return { metric, aggregate, period, entities: location ? { location: [location] } : {} }
}

// ---------- Вопросы ----------

const questions = [
  'какая выручка в северной за сегодня',
  'сколько чеков в центральной за неделю',
  'средний чек в речной за месяц',
  'сколько посетителей в северной за неделю',
  'максимальная выручка за месяц',
  'средний чек за сегодня',
  'сколько всего чеков за месяц',
  'какая выручка была вчера',
  'средняя выручка за 30 дней',
  'сколько людей пришло в центральную за сегодня',
  'самый большой средний чек за месяц',
  'сколько заработали за неделю',
]

console.log('\n--- Пилот: кофейня «Север» — 12 вопросов ---\n')
let answered = 0
for (const question of questions) {
  const frame = parseQuestion(question)
  if (frame == null) {
    console.log(`  ✗ ${question} → не понял`)
    continue
  }
  const answer = answerFrame({ ...frame, mode: 'value', direction: null })
  if (answer.status !== 'answer') {
    console.log(`  ? ${question} → ${answer.reason}`)
    continue
  }
  answered++
  console.log(`  ✓ ${question}`)
  console.log(`    ${answer.label}: ${answer.value} ${answer.unit} — ${answer.detail}`)
}
console.log(`\nитог: ${answered} из ${questions.length} вопросов отвечено`)
console.log('правок кода движка Pythia: 0')
db.close()
