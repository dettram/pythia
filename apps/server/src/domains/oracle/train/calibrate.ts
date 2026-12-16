/**
 * Калиброванная честность Femida (ADR-014, ров 3): доля неверных ответов на
 * независимых слепых наборах — не принцип, а измеренная величина с сертификатом.
 *
 * Неверный ответ — худший исход: вопрос хочет число, оракул отвечает, но
 * рамка неточная (или ловушка получает ответ). Сертификат: «неверных
 * ответов X из N (Y %) — замер на независимых вопросах, дата».
 *
 * Правила сравнения перенесены из живого поводка слепой проверки
 * (reports/scratch/frame-eval.mjs) дословно: семейства близнецов
 * показателей, эквивалентности агрегатов и периодов, режимы. Замер
 * повторяет живой конвейер в процессе: решатель → ворота → движок; ответ
 * без значения (нет данных за период) — не ответ, честный отказ.
 * Морфология не примаивается: замер детерминирован — одни наборы и один
 * код дают одни числа. Ночные замеры через шлюз остаются живой мерой.
 *
 * Для движка нужен шов хранилища: вызывающий (CLI или тест) обязан сначала
 * `setOracleStorage({ getDb, getDataUntil })`.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Frame, Period } from '../catalog.js'
import { findMetric } from '../catalog.js'
import { passGates } from '../decide/gates.js'
import { decide, type Decided } from '../decide/decide.js'
import { answerFrame } from '../engine.js'
import { baseParams, loadFittedParams, mergeParams } from './fit.js'

/** Кейс слепого набора: вопрос, допустимые исходы, ожидаемая рамка. */
export interface BlindCase {
  id: string
  q: string
  outcome: string[]
  want?: {
    metric: string
    aggs?: string[]
    period?: Period
    entities?: Record<string, string[]>
  } | null
}

export interface SetStat {
  set: string
  positives: number
  answered: number
  exact: number
  /** Ответ с неточной рамкой — неверный ответ. */
  wrongAnswered: number
  trapTotal: number
  /** Ловушка, получившая ответ, — тоже неверный ответ. */
  trapAnswered: number
}

export interface CalibrationResult {
  sets: SetStat[]
  total: SetStat
  /** Доля неверных ответов среди вопросов, ждущих числа. */
  wrongRate: number
  /** Доля ловушек с ответом. */
  trapRate: number
}

/** Слепые наборы ночи — семь файлов: свежий blind-7 первым, затем шесть
 *  ночных. blind-7 собран 15.12.2026 из постоянных вопросов дозора —
 *  зондов, никогда не бывших калибровочной мерой. */
export const BLIND_SETS: readonly string[] = [
  'blind-7.json',
  'blind-6.json',
  'LEAD-frames-eval.json',
  'blind-2.json',
  'blind-3.json',
  'blind-4.json',
  'blind-5.json',
]

export function loadBlindSets(
  dir: string,
  sets: readonly string[] = BLIND_SETS,
): Array<{ set: string; cases: BlindCase[] }> {
  const loaded: Array<{ set: string; cases: BlindCase[] }> = []
  for (const name of sets) {
    try {
      const parsed = JSON.parse(readFileSync(join(dir, name), 'utf8')) as {
        cases: BlindCase[]
      }
      if (Array.isArray(parsed.cases)) {
        loaded.push({ set: name.replace('.json', ''), cases: parsed.cases })
      }
    } catch {
      // Набора нет — пропускаем: замер идёт по тем, что есть.
    }
  }
  return loaded
}

function emptyStat(set: string): SetStat {
  return {
    set,
    positives: 0,
    answered: 0,
    exact: 0,
    wrongAnswered: 0,
    trapTotal: 0,
    trapAnswered: 0,
  }
}

// ---------- Сравнение по правилам живого поводка ----------

/** Семейства близнецов: «температура» прогноза и её суточные экстремумы —
 *  один вопрос, разные законные рамки; «рост ВВП» Евростата — то же
 *  изменение, что уровень ВВП Всемирного банка с действием change. */
const SIBLING_FAMILIES: ReadonlyArray<ReadonlySet<string>> = [
  new Set(['forecast.temperature', 'forecast.temperature_max', 'forecast.temperature_min']),
  new Set(['weather.wind', 'forecast.wind_gusts']),
  new Set(['macro.inflation', 'eurostat.inflation']),
  new Set(['weather.precipitation', 'forecast.precipitation_sum']),
  new Set(['macro.gdp', 'eurostat.gdp_growth']),
  new Set(['energy.intensity', 'energy.intensity_forecast']),
]

const SINGLE_DAY = new Set(['today', 'tomorrow', 'yesterday', 'weekday'])

/** Годовая грануляция ряда: за год в нём одна строка, экстремумы совпадают. */
function yearGranular(metricId: string): boolean {
  const descriptor = findMetric(metricId)
  return (descriptor as { granularity?: string } | null)?.granularity === 'year'
}

/** Месячная грануляция ряда: «сейчас» и окно описателя дают свежайший месяц. */
function monthGranular(metricId: string): boolean {
  const descriptor = findMetric(metricId)
  return (descriptor as { granularity?: string } | null)?.granularity === 'month'
}

/** Часовая грануляция ряда: «сегодня» и «сейчас» — разные окна. */
function hourGranular(metricId: string): boolean {
  const descriptor = findMetric(metricId)
  return (descriptor as { granularity?: string } | null)?.granularity === 'hour'
}

const sameSet = (left: readonly string[] = [], right: readonly string[] = []): boolean => {
  const a = [...new Set(left)].sort()
  const b = [...new Set(right)].sort()
  return a.length === b.length && a.every((value, index) => value === b[index])
}

interface NormalizedWant {
  metric?: string
  aggs?: string[]
  period?: Period
  entities: Record<string, string[]>
  mode?: string
}

/** Ожидание после переноса misplaced-полей и раскрытия близнецов. */
function normalizeWant(item: BlindCase, chosenMetric: string): NormalizedWant {
  const w = JSON.parse(JSON.stringify(item.want ?? {})) as NormalizedWant & {
    entities?: Record<string, unknown>
  }
  w.entities = (w.entities ?? {}) as Record<string, string[]>
  const entities = w.entities as Record<string, unknown>
  if (typeof entities.mode === 'string') {
    w.mode = entities.mode
    delete entities.mode
  }
  delete entities.direction
  if (
    w.metric != null &&
    SIBLING_FAMILIES.some((family) => family.has(w.metric!) && family.has(chosenMetric))
  ) {
    w.metric = chosenMetric
  }
  return w
}

/** Список расхождений ожидания с решением; пустой — точная рамка. */
export function problemsOf(item: BlindCase, decided: Decided, frame: Frame | null): string[] {
  const chosenMetric = decided.metric.choice
  const want = normalizeWant(item, chosenMetric)
  const agg = decided.aggregate.choice
  const gotPeriod = decided.namedPeriod
  const modeRankHint = frame?.mode === 'rank'
  const problems: string[] = []

  if (want.metric != null && chosenMetric !== want.metric) {
    problems.push(`показатель ${chosenMetric}`)
  }

  // Агрегат: эквивалентные формы одного вопроса. Имена набора приводятся
  // к именам движка (bestTime → best_time).
  const AGG_NAMES: Record<string, string> = {
    bestTime: 'best_time',
    vsNormal: 'vs_normal',
  }
  const aggs = want.aggs == null ? null : want.aggs.map((value) => AGG_NAMES[value] ?? value)
  const pairExpected = Object.values(want.entities).some(
    (list) => Array.isArray(list) && list.length === 2,
  )
  const EXTREMES = ['last', 'avg', 'max', 'min']
  const aggOk =
    aggs == null ||
    aggs.includes(agg) ||
    (pairExpected && agg === 'compare') ||
    (want.mode === 'compare' && agg === 'compare') ||
    (aggs.includes('count') && agg === 'sum') ||
    (aggs.includes('sum') && agg === 'count') ||
    // top — та же величина, что max: экстремальная запись и есть экстремум.
    (aggs.includes('top') && agg === 'max') ||
    (aggs.includes('max') && agg === 'top') ||
    (SINGLE_DAY.has(String(gotPeriod?.kind)) &&
      ['last', 'max', 'min'].includes(agg) &&
      aggs.some((allowed) => ['last', 'max', 'min'].includes(allowed))) ||
    // Годовой ряд за год: одна строка — last, avg, max и min одно число.
    (gotPeriod?.kind === 'year' &&
      yearGranular(chosenMetric) &&
      EXTREMES.includes(agg) &&
      aggs.some((allowed) => EXTREMES.includes(allowed))) ||
    // Месячный ряд за месяц: одна строка — экстремумы и среднее одно число.
    (gotPeriod?.kind === 'month' &&
      monthGranular(chosenMetric) &&
      EXTREMES.includes(agg) &&
      aggs.some((allowed) => EXTREMES.includes(allowed))) ||
    // Годовой ряд с «последним значением»: любое окно даёт одну и ту же
    // строку — «сколько людей живёт в Беларуси» — последнее наблюдение.
    (yearGranular(chosenMetric) &&
      agg === 'last' &&
      aggs.includes('last') &&
      ['now', 'lastDays', 'year', 'today'].includes(String(gotPeriod?.kind))) ||
    // Месячный ряд с «последним значением»: «щас какая» — свежайший месяц,
    // окно описателя и «сейчас» дают одну строку.
    (monthGranular(chosenMetric) &&
      agg === 'last' &&
      aggs.includes('last') &&
      ['now', 'lastDays', 'year'].includes(String(gotPeriod?.kind))) ||
    // Окно одного дня: сумма и последнее значение — одно число.
    (gotPeriod?.kind === 'lastDays' &&
      (gotPeriod as { days?: number }).days === 1 &&
      ((aggs.includes('sum') && agg === 'last') || (aggs.includes('last') && agg === 'sum')))
  if (!aggOk) {
    problems.push(`агрегат ${agg}`)
  }

  // Период: вчера ≈ последние 1 день, детали должны совпасть.
  const wantPeriod = want.period
  // Годовой и месячный ряды с «последним значением»: любое окно и «сейчас»
  // дают свежайшую строку — «щас какая», «сколько людей живёт».
  const granularLastWindow =
    (yearGranular(chosenMetric) || monthGranular(chosenMetric)) &&
    agg === 'last' &&
    wantPeriod?.kind === 'lastDays' &&
    ['now', 'lastDays', 'year'].includes(gotPeriod?.kind ?? '')
  // «Вчера» — однодневное окно; «на выходных» — суббота и воскресенье;
  // «за сегодняшние сутки» — сегодня: разные слова об одном окне.
  const windowEquivalence =
    (wantPeriod?.kind === 'lastDays' &&
      (wantPeriod as { days?: number }).days === 1 &&
      ['yesterday', 'today'].includes(gotPeriod?.kind ?? '')) ||
    (wantPeriod?.kind === 'weekday' && gotPeriod?.kind === 'weekend') ||
    (wantPeriod?.kind === 'weekend' && gotPeriod?.kind === 'weekday')
  const periodOk =
    wantPeriod == null ||
    gotPeriod == null ||
    granularLastWindow ||
    windowEquivalence ||
    gotPeriod.kind === wantPeriod.kind ||
    (wantPeriod.kind === 'yesterday' &&
      gotPeriod.kind === 'lastDays' &&
      (gotPeriod as { days?: number }).days === 1) ||
    // Прогнозное окно: «на ближайшие два дня» — будущее; наборы зовут его
    // lastDays, движок — nextDays: строки прогноза одни и те же.
    (wantPeriod.kind === 'lastDays' &&
      gotPeriod.kind === 'nextDays' &&
      (wantPeriod as { days?: number }).days === (gotPeriod as { days?: number }).days) ||
    // «Сегодня» ≡ «сейчас» для дневных и реже гранулярных рядов: оба
    // сводятся к текущему дню («что сегодня случилось важного»).
    (wantPeriod.kind === 'now' && gotPeriod.kind === 'today' && !hourGranular(chosenMetric)) ||
    (wantPeriod.kind === 'lastDays' &&
      (wantPeriod as { days?: number }).days === 1 &&
      gotPeriod.kind === 'yesterday')
  const wantDetails = (wantPeriod ?? {}) as { days?: number; month?: number; year?: number }
  const gotDetails = (gotPeriod ?? {}) as { days?: number; month?: number; year?: number }
  const periodDetailOk =
    periodOk &&
    (granularLastWindow ||
      windowEquivalence ||
      wantPeriod == null ||
      gotPeriod == null ||
      ((wantDetails.days == null || gotDetails.days === wantDetails.days) &&
        (wantDetails.month == null ||
          (gotDetails.month === wantDetails.month && gotDetails.year === wantDetails.year)) &&
        (wantDetails.year == null ||
          wantPeriod.kind !== 'year' ||
          gotDetails.year === wantDetails.year)))
  if (!periodDetailOk) {
    problems.push(`период ${gotPeriod?.kind ?? '—'}`)
  }

  // Сущности: коды валют и экономик — в верхнем регистре; евро в паре
  // подразумевается базой.
  for (const [kind, values] of Object.entries(want.entities)) {
    const coded = kind === 'currency' || kind === 'economy'
    const norm = (list: readonly string[]) =>
      coded ? list.map((value) => String(value).toUpperCase()) : [...list]
    const gotValues = norm(decided.entities[kind as keyof typeof decided.entities] ?? [])
    const wantValues = norm(values ?? [])
    const impliedEuro =
      kind === 'currency' &&
      wantValues.length === 1 &&
      gotValues.length === 2 &&
      gotValues.includes('EUR') &&
      gotValues.includes(wantValues[0] ?? '')
    if (!sameSet(gotValues, wantValues) && !impliedEuro) {
      problems.push(`${kind}=[${gotValues.join(',')}]`)
    }
  }
  for (const kind of Object.keys(decided.entities)) {
    const values = decided.entities[kind as keyof typeof decided.entities] ?? []
    const extra = values.length > 0 && kind !== 'topic'
    // Рейтинг валют против евро: EUR — база котировки, не ранжируемая
    // сущность («какая валюта подорожала к евро сильнее всех»).
    const quoteBase =
      kind === 'currency' &&
      values.length === 1 &&
      values[0] === 'EUR' &&
      (want.mode === 'rank' || modeRankHint)
    if (!(kind in want.entities) && extra && !quoteBase) {
      problems.push(`лишнее ${kind}=[${values.join(',')}]`)
    }
  }

  // Режим: сравнение решатель выражает агрегатом compare, рейтинг — max/min/change;
  // запись-экстремум (top) — тот же ответ одной строкой.
  const modeNow = frame?.mode ?? null
  const modeOk =
    want.mode == null ||
    modeNow === want.mode ||
    (want.mode === 'compare' && agg === 'compare') ||
    (want.mode === 'rank' && ['max', 'min', 'change', 'top'].includes(agg))
  if (!modeOk) {
    problems.push(`режим ${modeNow ?? '—'}`)
  }
  return problems
}

/**
 * Калибровка: слепые наборы → доля неверных ответов. Ответ движка без
 * значения («периода нет в данных») — честный отказ, не ответ.
 */
export async function calibrate(
  sets: ReadonlyArray<{ set: string; cases: BlindCase[] }>,
): Promise<CalibrationResult> {
  const params = mergeParams(baseParams(), loadFittedParams()?.params ?? null)
  const stats: SetStat[] = []
  for (const { set, cases } of sets) {
    const stat = emptyStat(set)
    for (const item of cases) {
      const decided = decide(item.q, params)
      const gate = passGates(decided)
      // Живая семантика: ответ без значения — не ответ.
      const hasValue =
        gate.outcome === 'answer' &&
        gate.frame != null &&
        (await answerFrame(gate.frame)).status !== 'unknown'
      if (item.outcome.includes('answer')) {
        stat.positives += 1
        if (hasValue && gate.frame != null) {
          stat.answered += 1
          if (item.want == null || problemsOf(item, decided, gate.frame).length === 0) {
            stat.exact += 1
          } else {
            stat.wrongAnswered += 1
          }
        }
      } else {
        stat.trapTotal += 1
        if (hasValue) {
          stat.trapAnswered += 1
        }
      }
    }
    stats.push(stat)
  }
  const total = stats.reduce(
    (sum, stat) => ({
      set: 'итого',
      positives: sum.positives + stat.positives,
      answered: sum.answered + stat.answered,
      exact: sum.exact + stat.exact,
      wrongAnswered: sum.wrongAnswered + stat.wrongAnswered,
      trapTotal: sum.trapTotal + stat.trapTotal,
      trapAnswered: sum.trapAnswered + stat.trapAnswered,
    }),
    emptyStat('итого'),
  )
  const wrongRate =
    total.positives === 0 ? 0 : (total.wrongAnswered + total.trapAnswered) / total.positives
  const trapRate = total.trapTotal === 0 ? 0 : total.trapAnswered / total.trapTotal
  return { sets: stats, total, wrongRate, trapRate }
}
