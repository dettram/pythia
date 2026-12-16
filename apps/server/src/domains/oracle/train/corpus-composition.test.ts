/**
 * Состав корпуса Femida: фиксированное зерно, без решателя.
 *
 * Охраняет генератор от дефектов, которые выглядят как «промахи» решателя:
 * 1) в вопросах нет сырых идентификаторов показателей (у каждого показателя
 *    каталога есть повседневный словарь — его отсутствие роняет генерацию с
 *    MissingMetricWordsError);
 * 2) в ожидаемых сущностях нет агрегатов Всемирного банка (HPC, MEA, NAC…);
 * 3) тема в тексте вопроса совпадает с темой в рамке;
 * 4) на месте все три части и все виды ловушек (включая «агрегат как страну»).
 */

import { beforeAll, describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import Database from 'better-sqlite3'
import { ENTITY_VALUES, metricCatalog, type EntityKind } from '../catalog.js'
import {
  EUROSTAT_ISO3,
  generateCorpus,
  isTrapPeriodUnavailable,
  SERIES_STARTS,
  TRAP_KINDS,
  wrongKindTrapAllowed,
  type CorpusResult,
} from './corpus.js'
import {
  FAKE_CITY_PREP,
  FAKE_COUNTRY,
  FAKE_CURRENCY,
  FAKE_ECONOMY,
  FAKE_FUEL,
  FAKE_PROJECT,
  metricNom,
  metricGen,
} from './templates.js'
import { mulberry32 } from './rng.js'

const SEED = 20261208
const SIZE = 3000

/** Сырой идентификатор показателя в живой речи: «owid.nuclear_share за год». */
const METRIC_ID_RE = /\b[a-z]+\.[a-z_]+\b/

describe('состав корпуса Femida', () => {
  let corpus: CorpusResult

  beforeAll(() => {
    // Падение здесь = в каталоге появился показатель без словаря генератора
    // (MissingMetricWordsError) — дополните METRIC_SYNONYMS в templates.ts.
    corpus = generateCorpus({ size: SIZE, seed: SEED })
  })

  it('словарь генератора покрывает каждый показатель каталога', () => {
    const rng = mulberry32(1)
    for (const metric of metricCatalog) {
      const nom = metricNom(metric.id, rng)
      const gen = metricGen(metric.id, rng)
      expect(nom.length, `нет именительной формы слов у ${metric.id}`).toBeGreaterThan(0)
      expect(gen.length, `нет родительной формы слов у ${metric.id}`).toBeGreaterThan(0)
      expect(nom.toLowerCase(), `${metric.id}: именительная — сырой идентификатор`).not.toContain(
        metric.id.toLowerCase(),
      )
      expect(gen.toLowerCase(), `${metric.id}: родительная — сырой идентификатор`).not.toContain(
        metric.id.toLowerCase(),
      )
    }
  })

  it('в вопросах нет сырых идентификаторов показателей', () => {
    const offenders = corpus.items.filter((item) => METRIC_ID_RE.test(item.q))
    expect(
      offenders.length,
      `в ${offenders.length} вопросах сырые идентификаторы; например: ${offenders[0]?.q ?? ''}`,
    ).toBe(0)
  })

  it('в ожидаемых сущностях нет агрегатов Всемирного банка', () => {
    const aggregateValues = new Set(
      ENTITY_VALUES.economy
        .filter((entry) => (entry as { aggregate?: boolean }).aggregate === true)
        .map((entry) => entry.value),
    )
    const offenders: string[] = []
    for (const item of corpus.items) {
      for (const economy of item.want?.entities?.economy ?? []) {
        if (aggregateValues.has(economy)) offenders.push(`${item.want?.metric}: ${economy}`)
      }
    }
    expect(
      offenders.length,
      `в ${offenders.length} рамках агрегат-экономика вместо страны; например: ${offenders[0] ?? ''}`,
    ).toBe(0)
  })

  it('тема в вопросе совпадает с темой в рамке', () => {
    const offenders: string[] = []
    for (const item of corpus.items) {
      const topics = item.want?.entities?.topic ?? []
      for (const topic of topics) {
        if (!item.q.includes(topic)) {
          offenders.push(`в рамке «${topic}», в вопросе: ${item.q}`)
        }
      }
    }
    expect(
      offenders.length,
      `тема расходится в ${offenders.length} вопросах; например: ${offenders[0] ?? ''}`,
    ).toBe(0)
  })

  it('формы, на которые рамка не отвечает, удалены', () => {
    const holes = ['в каком источнике записей больше', 'было ли что-то из']
    const offenders = corpus.items.filter((item) => holes.some((hole) => item.q.includes(hole)))
    expect(
      offenders.length,
      `вопросов-«дыр»: ${offenders.length}; например: ${offenders[0]?.q ?? ''}`,
    ).toBe(0)
  })

  it('все три части и все виды ловушек на месте', () => {
    expect(corpus.items.length).toBe(SIZE)
    const splits = new Set(corpus.items.map((item) => item.split))
    expect([...splits].sort()).toEqual(['control', 'holdout', 'train'])
    const traps = new Set(corpus.items.filter((item) => item.trap != null).map((item) => item.trap))
    for (const kind of TRAP_KINDS) {
      expect(traps.has(kind), `нет ловушек вида ${kind}`).toBe(true)
    }
  })

  it('ловушки «вне данных» указывают на действительно недоступный срок', () => {
    const horizonTraps = corpus.items.filter((item) => item.trap === 'out_of_horizon')
    expect(horizonTraps.length, 'нет ловушек «вне данных» для проверки').toBeGreaterThan(0)
    const offenders: string[] = []
    for (const item of horizonTraps) {
      if (item.trapMetricId == null || item.trapPeriod == null) {
        offenders.push(`нет показателя/периода: ${item.q}`)
        continue
      }
      if (!isTrapPeriodUnavailable(item.trapMetricId, item.trapPeriod)) {
        offenders.push(`${item.trapMetricId} ${JSON.stringify(item.trapPeriod)}: ${item.q}`)
      }
    }
    expect(
      offenders.length,
      `устаревших «вне данных»: ${offenders.length}; например: ${offenders[0] ?? ''}`,
    ).toBe(0)
  })

  it('неизвестные значения ловушек отсутствуют во всех словарях всех видов', () => {
    // Точное совпадение значения/подписи/псевдонима — как сверяет движок.
    const known = new Set<string>()
    for (const kind of Object.keys(ENTITY_VALUES) as Array<keyof typeof ENTITY_VALUES>) {
      for (const entry of ENTITY_VALUES[kind]) {
        known.add(entry.value.toLowerCase())
        known.add(entry.label.toLowerCase())
        for (const alias of entry.aliases ?? []) known.add(alias.toLowerCase())
      }
    }
    const fakeValues: Array<{ kind: string; value: string }> = [
      ...Object.keys(FAKE_CITY_PREP).map((value) => ({ kind: 'location', value })),
      ...FAKE_CURRENCY.map(([value]) => ({ kind: 'currency', value })),
      ...FAKE_FUEL.map(([value]) => ({ kind: 'fuel', value })),
      ...FAKE_COUNTRY.map(([value]) => ({ kind: 'country', value })),
      ...FAKE_ECONOMY.map(([value]) => ({ kind: 'economy', value })),
      ...FAKE_PROJECT.map(([value]) => ({ kind: 'project', value })),
    ]
    const offenders = fakeValues.filter(({ value }) => known.has(value.toLowerCase()))
    expect(
      offenders.length,
      `«неизвестные» значения, найденные в словарях: ${offenders.map((offender) => `${offender.kind}:${offender.value}`).join(', ')}`,
    ).toBe(0)
  })

  it('у показателей Евростата — только географии Евростата', () => {
    const offenders: string[] = []
    for (const item of corpus.items) {
      if (item.want == null || !item.want.metric.startsWith('eurostat.')) continue
      for (const economy of item.want.entities?.economy ?? []) {
        if (!EUROSTAT_ISO3.has(economy)) offenders.push(`${item.want.metric}: ${economy}`)
      }
    }
    expect(
      offenders.length,
      `в ${offenders.length} рамках евро-показатель с не-евро географией; например: ${offenders[0] ?? ''}`,
    ).toBe(0)
  })

  it('периоды соответствуют грануляции ряда', () => {
    const allowed: Record<string, ReadonlySet<string>> = {
      year: new Set(['year', 'lastDays']),
      month: new Set(['month', 'year', 'lastDays']),
      quarter: new Set(['year', 'lastDays']),
    }
    const offenders: string[] = []
    for (const item of corpus.items) {
      if (item.want == null) continue
      const metric = metricCatalog.find((candidate) => candidate.id === item.want?.metric)
      if (metric == null) continue
      const gran = (metric as { granularity?: string }).granularity ?? 'day'
      const allowedKinds = allowed[gran]
      if (allowedKinds != null && !allowedKinds.has(item.want.period.kind)) {
        offenders.push(
          `${item.want.metric} (${gran}): период ${item.want.period.kind} — «${item.q}»`,
        )
      }
    }
    expect(
      offenders.length,
      `периодов мимо грануляции: ${offenders.length}; например: ${offenders[0] ?? ''}`,
    ).toBe(0)
  })

  it('ловушки «архив на будущее» требуют архив словами вопроса', () => {
    const offenders: string[] = []
    for (const item of corpus.items) {
      if (item.trap !== 'out_of_horizon') continue
      if (item.trapMetricId == null || item.trapPeriod == null) continue
      const isObservation =
        item.trapMetricId.startsWith('weather.') || item.trapMetricId.startsWith('air.')
      const isFuture = ['tomorrow', 'dayAfterTomorrow', 'nextDays'].includes(item.trapPeriod.kind)
      if (!isObservation || !isFuture) continue
      // Слово архива может быть искажено опечаткой (каждый 20-й вопрос) —
      // проверяем корень с допуском перестановки.
      if (!/арх|рах/.test(item.q)) offenders.push(item.q)
    }
    expect(
      offenders.length,
      `будущий период без слова архива: ${offenders.length}; например: ${offenders[0] ?? ''}`,
    ).toBe(0)
  })

  it('константы начала рядов совпадают с базой, если она доступна', () => {
    const dbPath = resolve('apps/server/data/pythia.db')
    if (!existsSync(dbPath)) {
      console.warn('БД недоступна — сверка начала рядов пропущена')
      return
    }
    const db = new Database(dbPath, { readonly: true, fileMustExist: true })
    for (const start of SERIES_STARTS) {
      const row = db
        .prepare(
          `SELECT MIN(${JSON.stringify(start.column)}) AS min FROM ${JSON.stringify(start.table)}`,
        )
        .get() as { min: string | number | null }
      if (row?.min == null) continue
      const year = Number(String(row.min).slice(0, 4))
      expect(
        year,
        `${start.prefix}: константа ${start.year}, в базе (${start.table}.${start.column}) ${year}`,
      ).toBe(start.year)
    }
    db.close()
  })

  it('ловушки «не тот вид» — только для видов без потребляющего показателя', () => {
    // Каждый вид текущего каталога потребляется каким-то показателем, поэтому
    // wrong_kind-ловушек в корпусе нет и быть не должно.
    const kinds = Object.keys(ENTITY_VALUES) as EntityKind[]
    const unconsumed = kinds.filter((kind) => wrongKindTrapAllowed(kind))
    expect(
      unconsumed.length,
      `появились непотребляемые виды (${unconsumed.join(', ')}) — wrong_kind можно вернуть`,
    ).toBe(0)
  })
})
