/**
 * Независимый замер значений: набор вопросов, у которых правильный ответ
 * посчитан отдельным SQL прямо из данных (не сверкой рамок, как слепые
 * наборы). Период — «вчера» (замкнутый календарный день UTC), поэтому
 * значение стабильно в течение дня замера.
 *
 * Набор строится на замороженном снимке базы (ADR-018, решение владельца
 * 16.12): снимок снимается/переиспользуется (FEMIDA_SNAPSHOT) и его путь,
 * sha256 и дата пишутся в набор — проверка (`pnpm femida:values`) идёт на
 * том же снимке, числа воспроизводимы.
 *
 * Запуск: `pnpm femida:values:make` — пишет reports/blind-values.json.
 * Проверка: `pnpm femida:values` (value-cli.ts) — движок отвечает, значение
 * сравнивается с эталоном с допуском на округление витрины.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { snapshotForCertificate } from './snapshot.js'

const repoRoot = fileURLToPath(new URL('../../../../../..', import.meta.url))
const DAY_MS = 86_400_000

/** Вчерашний день по UTC — тот же срез, что у периода «вчера» в движке. */
function yesterdayUtc(nowMs: number = Date.now()): string {
  return new Date(nowMs - DAY_MS).toISOString().slice(0, 10)
}

interface ValueCase {
  id: string
  q: string
  metric: string
  aggregate: string
  period: 'yesterday'
  entity?: string
  expected: number
  tolerance: number
  unit: string
  rows: number
}

interface Spec {
  q: string
  metric: string
  aggregate: string
  entity?: string
  tolerance: number
  unit: string
}

const CITIES = ['minsk', 'warsaw', 'vilnius', 'riga', 'berlin', 'prague', 'vienna', 'kyiv']
const CURRENCIES: Array<[string, string]> = [
  ['USD', 'доллару'],
  ['PLN', 'злотому'],
  ['GBP', 'фунту'],
  ['CHF', 'франку'],
]

async function main(): Promise<void> {
  // Живая база — из PYTHIA_DB_PATH (как у db.ts) или по умолчанию; снимок
  // снимается (или переиспользуется FEMIDA_SNAPSHOT) до подключения движка.
  const livePath = resolve(
    process.env.PYTHIA_DB_PATH ?? resolve(repoRoot, 'apps/server/data/pythia.db'),
  )
  const snapshot = await snapshotForCertificate(livePath)
  process.env.PYTHIA_DB_PATH = snapshot.path

  const { getDb } = await import('../../../db.js')
  const { ENTITY_VALUES, metricCatalog } = await import('../catalog.js')

  const labelOf = (kind: string, value: string): string => {
    const list =
      (ENTITY_VALUES as Record<string, Array<{ value: string; label: string }>>)[kind] ?? []
    return list.find((item) => item.value === value)?.label ?? value
  }

  const buildSpecs = (): Spec[] => {
    const specs: Spec[] = []
    for (const city of CITIES) {
      const name = labelOf('location', city)
      specs.push(
        {
          q: `какая средняя температура в ${name} была вчера`,
          metric: 'weather.temperature',
          aggregate: 'avg',
          entity: city,
          tolerance: 0.15,
          unit: '°C',
        },
        {
          q: `какой максимум температуры в ${name} был вчера`,
          metric: 'weather.temperature',
          aggregate: 'max',
          entity: city,
          tolerance: 0.15,
          unit: '°C',
        },
      )
    }
    for (const city of CITIES.slice(0, 5)) {
      const name = labelOf('location', city)
      specs.push(
        {
          q: `какой минимум температуры в ${name} был вчера`,
          metric: 'weather.temperature',
          aggregate: 'min',
          entity: city,
          tolerance: 0.15,
          unit: '°C',
        },
        {
          q: `сколько осадков выпало в ${name} вчера`,
          metric: 'weather.precipitation',
          aggregate: 'sum',
          entity: city,
          tolerance: 0.15,
          unit: 'мм',
        },
        {
          q: `какая средняя скорость ветра в ${name} была вчера`,
          metric: 'weather.wind',
          aggregate: 'avg',
          entity: city,
          tolerance: 0.15,
          unit: 'м/с',
        },
        {
          q: `какой средний индекс качества воздуха в ${name} был вчера`,
          metric: 'air.aqi',
          aggregate: 'avg',
          entity: city,
          tolerance: 0.6,
          unit: '—',
        },
      )
    }
    for (const [currency, dative] of CURRENCIES) {
      specs.push({
        // Ставка БД — «единиц валюты за евро»; вопрос «евро к валюте» читается
        // так же (сколько валюты за евро), поэтому эталон — сырая ставка.
        q: `какой курс евро к ${dative} был вчера`,
        metric: 'fx.rate',
        aggregate: 'last',
        entity: currency,
        tolerance: 0.00015,
        unit: '—',
      })
    }
    specs.push({
      q: 'сколько новых историй вышло на hacker news вчера',
      metric: 'hn.stories',
      aggregate: 'count',
      tolerance: 0,
      unit: '—',
    })
    return specs
  }

  /** Эталон: агрегат ряда описателя за вчерашний день по меткам источника. */
  const expectedOf = (spec: Spec, day: string): { value: number; rows: number } | null => {
    const descriptor = metricCatalog.find((metric: { id: string }) => metric.id === spec.metric)
    const series = descriptor?.series as
      | {
          table: string
          time: string
          value: string
          entityColumn?: string
          where?: string
        }
      | undefined
    if (series == null) {
      return null
    }
    const db = getDb()
    const params: unknown[] = [day, `${day}~`]
    let entitySql = ''
    if (series.entityColumn != null && spec.entity != null) {
      entitySql = ` AND ${series.entityColumn} = ?`
      params.push(spec.entity)
    }
    const whereSql = series.where != null ? ` AND (${series.where})` : ''
    const aggregateSql =
      spec.aggregate === 'last'
        ? `SELECT ${series.value} AS v FROM ${series.table} WHERE ${series.time} >= ? AND ${series.time} <= ?${entitySql}${whereSql} ORDER BY ${series.time} DESC LIMIT 1`
        : spec.aggregate === 'count'
          ? `SELECT count(*) AS v FROM ${series.table} WHERE ${series.time} >= ? AND ${series.time} <= ?${entitySql}${whereSql}`
          : `SELECT ${spec.aggregate}(${series.value}) AS v FROM ${series.table} WHERE ${series.time} >= ? AND ${series.time} <= ?${entitySql}${whereSql}`
    const row = db.prepare(aggregateSql).get(...params) as { v: number | null } | undefined
    if (row?.v == null || !Number.isFinite(Number(row.v))) {
      return null
    }
    return { value: Number(row.v), rows: 1 }
  }

  const day = yesterdayUtc()
  const cases: ValueCase[] = []
  let index = 0
  for (const spec of buildSpecs()) {
    const expected = expectedOf(spec, day)
    if (expected == null) {
      continue
    }
    index += 1
    cases.push({
      id: `V${String(index).padStart(3, '0')}`,
      q: spec.q,
      metric: spec.metric,
      aggregate: spec.aggregate,
      period: 'yesterday',
      entity: spec.entity,
      expected: Math.round(expected.value * 1e6) / 1e6,
      tolerance: spec.tolerance,
      unit: spec.unit,
      rows: expected.rows,
    })
  }
  const set = {
    created: new Date().toISOString().slice(0, 10),
    day,
    convention:
      'вчера — календарный день UTC по меткам источника; значение — агрегат ряда описателя показателя',
    snapshot: {
      path: snapshot.path,
      sha256: snapshot.sha256,
      takenAt: snapshot.takenAt,
    },
    cases,
  }
  const dir = resolve(repoRoot, 'reports')
  mkdirSync(dir, { recursive: true })
  const path = resolve(dir, 'blind-values.json')
  writeFileSync(path, `${JSON.stringify(set, null, 2)}\n`, 'utf8')
  console.log(
    `[femida:values] набор: ${cases.length} вопросов за ${day} на снимке ${snapshot.path} (sha256 ${snapshot.sha256.slice(0, 16)}…) → ${path}`,
  )
}

main().catch((error) => {
  console.error(
    '[femida:values:make] не отработал:',
    error instanceof Error ? error.message : error,
  )
  process.exitCode = 1
})
