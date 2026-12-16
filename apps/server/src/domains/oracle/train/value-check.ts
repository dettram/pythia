/**
 * Проверка движка на живых данных: каждый показатель × каждый агрегат из
 * supports с рамкой по умолчанию — исключений нет. Инварианты: max ≥ avg ≥ min
 * на одном окне; счёт за 7 дней не больше счёта за 30; сумма долей топлива
 * ≈ 100 %; обратный курс ≈ 1; первый пункт рейтинга с max совпадает с
 * максимумом; у answer всегда есть значение и пояснение.
 */

import { ENTITY_VALUES, metricCatalog } from '../catalog.js'
import type { Aggregate, MetricDescriptor, OracleAnswer, Period } from '../catalog.js'
import { answerFrame } from '../engine.js'

export interface CheckRow {
  check: string
  status: 'ok' | 'unknown' | 'fail'
  numbers: string
}

export interface ValueCheckResult {
  rows: CheckRow[]
  ok: number
  unknown: number
  fail: number
  ms: number
}

/** Число из форматированного значения («−3,2», «1 485 767», «1,199», «93,4 млрд $»). */
export function parseValue(raw: string): number | null {
  let text = raw
    .replaceAll(/\u00A0|\u202F/g, '')
    .replaceAll(' ', '')
    .replace('%', '')
    .replace('°C', '')
    .replace('км/с', '')
    .replace('м/с', '')
    .replace('км', '')
    .replace('мм', '')
    .replace('$', '')
  let multiplier = 1
  for (const [token, mult] of [
    ['млрд', 1e9],
    ['млн', 1e6],
    ['тыс.', 1e3],
  ] as const) {
    if (text.includes(token)) {
      multiplier = mult
      text = text.replace(token, '')
      break
    }
  }
  text = text.replace('чел.', '').replace('года', '').trim()
  // Групповые разделители («1,199» = 1199); «0,922» — десятичное, не трогаем.
  text = text.replace(/([1-9])[,.](\d{3})(?=[^\d,.]|$)/g, '$1$2')
  text = text.replace(/([1-9])[,.](\d{3})(?=[^\d,.]|$)/g, '$1$2')
  // Курс «0,922» — целая часть 0: ровно три знака после разделителя — десятичное.
  const rateLike = text.match(/^0[,.]\d+$/)
  if (rateLike != null) {
    const value = Number(text.replace(',', '.'))
    return Number.isFinite(value) ? value * multiplier : null
  }
  const match = text.match(/^-?[0-9]+(?:[,.][0-9]+)?$/)
  if (match == null) return null
  const normalized = match[0].replace(',', '.').replace('−', '-')
  const value = Number(normalized)
  return Number.isFinite(value) ? value * multiplier : null
}

function frameOf(metric: MetricDescriptor, aggregate: Aggregate, period: Period) {
  return {
    metric: metric.id,
    aggregate,
    period,
    entities: {},
    mode: 'value' as const,
    direction: null,
  }
}

async function ask(
  metric: MetricDescriptor,
  aggregate: Aggregate,
  period: Period,
): Promise<OracleAnswer> {
  return answerFrame(frameOf(metric, aggregate, period))
}

function fmt(value: number | null): string {
  return value == null ? '—' : String(Math.round(value * 1000) / 1000)
}

/** Прогон всех проверок по живому хранилищу. */
export async function runValueCheck(): Promise<ValueCheckResult> {
  const started = performance.now()
  const rows: CheckRow[] = []
  let ok = 0
  let unknown = 0
  let fail = 0
  const done = (check: string, status: CheckRow['status'], numbers: string): void => {
    rows.push({ check, status, numbers })
    if (status === 'ok') ok += 1
    else if (status === 'unknown') unknown += 1
    else fail += 1
  }

  // 1. Каждый показатель × каждый агрегат: ответ или честное «не знает».
  for (const metric of metricCatalog) {
    for (const aggregate of metric.supports) {
      const answer = await ask(metric, aggregate, metric.defaultPeriod)
      if (answer.status === 'answer') {
        const hasValue = answer.value.trim().length > 0
        const hasDetail = answer.detail.trim().length > 0
        done(
          `${metric.id} · ${aggregate}`,
          hasValue && hasDetail ? 'ok' : 'fail',
          hasValue ? `значение: ${answer.value} ${answer.unit ?? ''}`.trim() : 'значение пустое',
        )
      } else {
        done(
          `${metric.id} · ${aggregate}`,
          'unknown',
          `честный отказ: ${answer.reason ?? ''}`.trim(),
        )
      }
    }
  }

  // 2. Инвариант max ≥ avg ≥ min на одном окне (дефолтный период показателя).
  for (const metric of metricCatalog) {
    const window = metric.defaultPeriod
    const needed: Aggregate[] = ['max', 'avg', 'min']
    if (!needed.every((aggregate) => metric.supports.includes(aggregate))) continue
    const answers = await Promise.all(needed.map((aggregate) => ask(metric, aggregate, window)))
    const values = answers.map((answer) =>
      answer.status === 'answer' ? parseValue(answer.value) : null,
    )
    if (values.some((value) => value == null)) {
      done(
        `инвариант max≥avg≥min · ${metric.id}`,
        'unknown',
        answers
          .map((answer) => (answer.status === 'answer' ? answer.value : 'не знает'))
          .join(' / '),
      )
      continue
    }
    const [max, avg, min] = values as [number, number, number]
    const epsilon = 1e-6
    const passed = max >= avg - epsilon && avg >= min - epsilon
    done(
      `инвариант max≥avg≥min · ${metric.id}`,
      passed ? 'ok' : 'fail',
      `max=${fmt(max)} avg=${fmt(avg)} min=${fmt(min)}`,
    )
  }

  // 3. Счёт за 7 дней не больше счёта за 30.
  for (const metric of metricCatalog) {
    if (!metric.supports.includes('count')) continue
    const seven = await ask(metric, 'count', { kind: 'lastDays', days: 7 })
    const thirty = await ask(metric, 'count', { kind: 'lastDays', days: 30 })
    if (seven.status !== 'answer' || thirty.status !== 'answer') {
      done(
        `инвариант count7≤count30 · ${metric.id}`,
        'unknown',
        `${seven.status === 'answer' ? seven.value : 'не знает'} / ${thirty.status === 'answer' ? thirty.value : 'не знает'}`,
      )
      continue
    }
    const a = parseValue(seven.value)
    const b = parseValue(thirty.value)
    if (a == null || b == null) {
      done(
        `инвариант count7≤count30 · ${metric.id}`,
        'fail',
        `не разобрать числа: ${seven.value} / ${thirty.value}`,
      )
      continue
    }
    done(
      `инвариант count7≤count30 · ${metric.id}`,
      a <= b ? 'ok' : 'fail',
      `7 дней=${fmt(a)} ≤ 30 дней=${fmt(b)}`,
    )
  }

  // 4. Сумма долей топлива на последнюю метку ≈ 100 %.
  {
    const fuelMetric = metricCatalog.find((m) => m.id === 'energy.fuel_share') as MetricDescriptor
    const fuelPeriod: Period = { kind: 'lastDays', days: 7 }
    const fuelValues = ENTITY_VALUES.fuel
    const answers = await Promise.all(
      fuelValues.map(async (entry) => ({
        entry,
        answer: await answerFrame({
          ...frameOf(fuelMetric, 'last', fuelPeriod),
          entities: { fuel: [entry.value] },
        }),
      })),
    )
    let sum = 0
    let parts = 0
    let allAnswered = true
    for (const { answer } of answers) {
      if (answer.status !== 'answer') {
        allAnswered = false
        continue
      }
      const value = parseValue(answer.value)
      if (value == null) {
        allAnswered = false
        continue
      }
      sum += value
      parts += 1
    }
    if (!allAnswered || parts === 0) {
      done(
        'инвариант сумма долей топлива ≈ 100 %',
        'unknown',
        `сложилось ${parts} из ${fuelValues.length}`,
      )
    } else {
      const passed = Math.abs(sum - 100) <= 2
      done(
        'инвариант сумма долей топлива ≈ 100 %',
        passed ? 'ok' : 'fail',
        `сумма ${fmt(sum)} % по ${parts} видам`,
      )
    }
  }

  // 5. Обратный курс: «X → евро» × «евро → X» ≈ 1.
  {
    const fx = metricCatalog.find((m) => m.id === 'fx.rate') as MetricDescriptor
    const period: Period = { kind: 'lastDays', days: 7 }
    const codes = ['USD', 'GBP', 'CHF', 'PLN', 'CNY', 'TRY', 'JPY', 'SEK', 'BRL', 'KRW']
    let worst = 0
    let worstPair = ''
    let answered = 0
    for (const code of codes) {
      const forward = await answerFrame({
        ...frameOf(fx, 'last', period),
        entities: { currency: [code, 'EUR'] },
      })
      const back = await answerFrame({
        ...frameOf(fx, 'last', period),
        entities: { currency: ['EUR', code] },
      })
      if (forward.status !== 'answer' || back.status !== 'answer') continue
      const a = parseValue(forward.value)
      const b = parseValue(back.value)
      if (a == null || b == null || a === 0) continue
      answered += 1
      const product = a * b
      const deviation = Math.abs(product - 1)
      if (deviation > worst) {
        worst = deviation
        worstPair = `${code}: ${fmt(a)} × ${fmt(b)} = ${fmt(product)}`
      }
    }
    if (answered === 0) {
      done('инвариант обратный курс ≈ 1', 'unknown', 'нет пар с ответами')
    } else {
      done(
        'инвариант обратный курс ≈ 1',
        worst <= 0.01 ? 'ok' : 'fail',
        `пар ${answered}, худшее отклонение ${fmt(worst)} (${worstPair})`,
      )
    }
  }

  // 6. Первый пункт рейтинга с max совпадает с максимумом.
  // У экономик ряд содержит агрегаты-регионы («Европа и Центральная Азия»),
  // а рейтинг идёт по странам — вселенные строк разные, инвариант неприменим.
  for (const metric of metricCatalog) {
    if (
      metric.entityKind == null ||
      metric.entityKind === 'topic' ||
      metric.entityKind === 'economy'
    )
      continue
    if (!metric.supports.includes('max')) continue
    const period = metric.defaultPeriod
    const maxAnswer = await ask(metric, 'max', period)
    const rankAnswer = await answerFrame({
      metric: metric.id,
      aggregate: 'max',
      period,
      entities: {},
      mode: 'rank',
      direction: null,
    })
    if (maxAnswer.status !== 'answer' || rankAnswer.status !== 'answer') {
      done(
        `инвариант rank(max)[0]=max · ${metric.id}`,
        'unknown',
        `${maxAnswer.status === 'answer' ? maxAnswer.value : 'не знает'} / ${rankAnswer.status === 'answer' ? String(rankAnswer.items?.length ?? 0) + ' строк' : 'не знает'}`,
      )
      continue
    }
    const maxValue = parseValue(maxAnswer.value)
    const topValue = parseValue(rankAnswer.items?.[0]?.value ?? '')
    if (maxValue == null || topValue == null) {
      done(
        `инвариант rank(max)[0]=max · ${metric.id}`,
        'fail',
        `не разобрать: max=${maxAnswer.value}, rank[0]=${rankAnswer.items?.[0]?.value ?? ''}`,
      )
      continue
    }
    const passed = Math.abs(maxValue - topValue) <= Math.max(0.01, Math.abs(maxValue) * 1e-6)
    done(
      `инвариант rank(max)[0]=max · ${metric.id}`,
      passed ? 'ok' : 'fail',
      `max=${fmt(maxValue)} rank[0]=${fmt(topValue)} (${rankAnswer.items?.[0]?.label ?? ''})`,
    )
  }

  return { rows, ok, unknown, fail, ms: Math.round(performance.now() - started) }
}
