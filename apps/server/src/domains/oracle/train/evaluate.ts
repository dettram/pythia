/**
 * Прогон решателя по корпусу в процессе, без обращения к базе: решение
 * (решатель + ворота) сверяется с ожидаемой рамкой каждого вопроса.
 * Ловушки оцениваются исходом: верен любой, кроме ответа.
 */

import { metricCatalog } from '../catalog.js'
import type { EntityKind, Frame, Period } from '../catalog.js'
import { passGates } from '../decide/gates.js'
import { decide, type DecideParams } from '../decide/decide.js'
import { answerFrame } from '../engine.js'
import type { CorpusItem } from './corpus.js'

export type Outcome = 'answer' | 'clarify' | 'refuse' | 'none'

export interface ItemVerdict {
  item: CorpusItem
  outcome: Outcome
  frame: Frame | null
  /** Совпала ли точная рамка (только для отвечаемых). */
  exact: boolean
  /** Какие оси совпали (для точной диагностики). */
  axes: Record<'metric' | 'aggregate' | 'period' | 'entities' | 'mode' | 'direction', boolean>
}

export interface GroupStat {
  total: number
  answered: number
  exact: number
  trapAnswered: number
}

export interface EvaluationResult {
  total: number
  splits: Record<'train' | 'holdout' | 'control', GroupStat>
  answeredTotal: number
  exactTotal: number
  /** Точная рамка среди отвечаемых вопросов. */
  exactRate: number
  /** Ловушек, получивших ответ (цель — 0). */
  trapTotal: number
  trapAnswered: number
  /** Отзывчивость: доля answer на отвечаемых. */
  responsiveRate: number
  outcomes: Record<Outcome, number>
  axes: Record<
    'metric' | 'aggregate' | 'period' | 'entities' | 'mode' | 'direction',
    { hit: number; total: number }
  >
  byStyle: Array<{ style: number; stat: GroupStat }>
  byMetric: Array<{ metric: string; stat: GroupStat }>
  byAggregate: Array<{ aggregate: string; stat: GroupStat }>
  byTrap: Array<{ trap: string; stat: GroupStat }>
  /** Классы промахов: «показатель · стиль · что путает». */
  missClasses: Array<{ label: string; count: number }>
  verdicts: ItemVerdict[]
  ms: number
}

function periodKey(period: Period): string {
  switch (period.kind) {
    case 'lastDays':
    case 'nextDays':
      return `${period.kind}:${period.days}`
    case 'month':
      return `month:${period.year}-${period.month}`
    case 'year':
      return `year:${period.year}`
    case 'weekday':
      return `weekday:${period.weekday}`
    default:
      return period.kind
  }
}

function periodEquals(left: Period, right: Period): boolean {
  return periodKey(left) === periodKey(right)
}

function entitiesEqual(left: Frame['entities'], right: Frame['entities']): boolean {
  const kinds = new Set([...Object.keys(left ?? {}), ...Object.keys(right ?? {})])
  const leftMap = (left ?? {}) as Record<string, string[]>
  const rightMap = (right ?? {}) as Record<string, string[]>
  for (const kind of kinds) {
    const a = [...(leftMap[kind] ?? [])].sort()
    const b = [...(rightMap[kind] ?? [])].sort()
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false
    }
  }
  return true
}

/** Окно из одного дня: «последнее», «максимум» и «минимум» на нём неразличимы. */
const ONE_DAY_PERIODS: ReadonlySet<Period['kind']> = new Set([
  'now',
  'today',
  'yesterday',
  'tomorrow',
  'dayAfterTomorrow',
  'weekday',
])

/** Суммируемый ряд: у показателя есть агрегат «сумма» в supports. */
function metricSupportsSum(metricId: string): boolean {
  return metricCatalog.find((metric) => metric.id === metricId)?.supports.includes('sum') === true
}

/** Ровно две сущности одного вида в ожидаемой рамке. */
function hasTwoEntitiesOfOneKind(frame: Frame): boolean {
  const kinds = Object.keys(frame.entities ?? {})
  return kinds.length === 1 && (frame.entities?.[kinds[0] as EntityKind] ?? []).length === 2
}

function aggregateEquals(want: Frame, got: Frame): boolean {
  if (want.aggregate === got.aggregate) return true
  // count ↔ sum у суммируемых рядов: «сколько осадков» и «сумма осадков» —
  // один и тот же вопрос.
  const pair =
    (want.aggregate === 'count' && got.aggregate === 'sum') ||
    (want.aggregate === 'sum' && got.aggregate === 'count')
  return pair && metricSupportsSum(want.metric)
}

/** «Последнее / максимум / минимум» на окне одного дня — одно значение. */
function sameDayExtremes(want: Frame, got: Frame): boolean {
  const values = new Set([want.aggregate, got.aggregate])
  const extremes =
    values.size <= 3 &&
    [...values].every(
      (aggregate) => aggregate === 'last' || aggregate === 'max' || aggregate === 'min',
    )
  return extremes && ONE_DAY_PERIODS.has(want.period.kind) && want.period.kind === got.period.kind
}

/** Сравнение ожидаемой и полученной рамок по осям (и для замера звеньев). */
export function compareFrames(want: Frame, got: Frame): ItemVerdict['axes'] {
  return {
    metric: want.metric === got.metric,
    aggregate: aggregateEquals(want, got) || sameDayExtremes(want, got),
    period: periodEquals(want.period, got.period),
    entities: entitiesEqual(want.entities, got.entities),
    mode:
      want.mode === got.mode ||
      // Две сущности одного вида в вопросе: compare и отсутствие режима
      // дают один и тот же ответ по строкам. rank меняет главный ответ — строгий.
      (want.mode === 'value' && got.mode === 'compare' && hasTwoEntitiesOfOneKind(want)),
    direction: (want.direction ?? null) === (got.direction ?? null),
  }
}

function emptyGroup(): GroupStat {
  return { total: 0, answered: 0, exact: 0, trapAnswered: 0 }
}

function bump(map: Map<string, GroupStat>, key: string): GroupStat {
  const found = map.get(key)
  if (found != null) return found
  const fresh = emptyGroup()
  map.set(key, fresh)
  return fresh
}

function describeMiss(verdict: ItemVerdict): string {
  const want = verdict.item.want
  if (want == null) return 'ловушка'
  if (verdict.outcome !== 'answer') return `нет ответа (исход ${verdict.outcome})`
  const got = verdict.frame
  if (got == null) return 'нет рамки'
  if (!verdict.axes.metric) return `показатель → ${got.metric}`
  if (!verdict.axes.aggregate) return `агрегат ${want.aggregate} → ${got.aggregate}`
  if (!verdict.axes.period) return `период ${periodKey(want.period)} → ${periodKey(got.period)}`
  if (!verdict.axes.entities) {
    const wantMap = (want.entities ?? {}) as Record<string, string[]>
    const gotMap = (got.entities ?? {}) as Record<string, string[]>
    const wantKeys = Object.keys(wantMap)
    const gotKeys = Object.keys(gotMap)
    const wantList = wantKeys.map((key) => `${key}=${(wantMap[key] ?? []).join('+')}`).join(',')
    const gotList = gotKeys.map((key) => `${key}=${(gotMap[key] ?? []).join('+')}`).join(',')
    return `сущности [${wantList}] → [${gotList}]`
  }
  if (!verdict.axes.mode) return `режим ${want.mode} → ${got.mode}`
  if (!verdict.axes.direction)
    return `направление ${want.direction ?? '—'} → ${got.direction ?? '—'}`
  return 'прочее'
}

/**
 * Ловушка получила ответ? В прод-конвейере (resolveAsk) ворота отвечают, а
 * движок по рамке может честно отказать («данные источника заканчиваются…»).
 * Прогоняем такие случаи через движок — как в живом пути вопроса.
 */
async function trapGotAnswer(
  question: string,
  frame: Frame,
  cache: Map<string, boolean>,
): Promise<boolean> {
  const key = question.toLowerCase().replaceAll('ё', 'е').trim()
  const hit = cache.get(key)
  if (hit != null) return hit
  try {
    const answer = await answerFrame(frame)
    const got = answer.status === 'answer'
    cache.set(key, got)
    return got
  } catch {
    cache.set(key, false) // движок недоступен — трактуем честнее: ловушка не получила ответа
    return false
  }
}

/** Прогон корпуса через решатель и ворота (для ловушек — ещё и через движок). */
export async function evaluateCorpus(
  items: CorpusItem[],
  params: DecideParams | null,
): Promise<EvaluationResult> {
  const started = performance.now()
  const verdicts: ItemVerdict[] = []
  const trapCache = new Map<string, boolean>()
  const splits: EvaluationResult['splits'] = {
    train: emptyGroup(),
    holdout: emptyGroup(),
    control: emptyGroup(),
  }
  const outcomes: Record<Outcome, number> = { answer: 0, clarify: 0, refuse: 0, none: 0 }
  const byStyle = new Map<string, GroupStat>()
  const byMetric = new Map<string, GroupStat>()
  const byAggregate = new Map<string, GroupStat>()
  const byTrap = new Map<string, GroupStat>()
  const missCounter = new Map<string, number>()
  const axes: EvaluationResult['axes'] = {
    metric: { hit: 0, total: 0 },
    aggregate: { hit: 0, total: 0 },
    period: { hit: 0, total: 0 },
    entities: { hit: 0, total: 0 },
    mode: { hit: 0, total: 0 },
    direction: { hit: 0, total: 0 },
  }

  for (const item of items) {
    const decided = decide(item.q, params ?? {})
    const gate = passGates(decided)
    const outcome = gate.outcome
    const verdict: ItemVerdict = {
      item,
      outcome,
      frame: gate.frame,
      exact: false,
      axes: {
        metric: false,
        aggregate: false,
        period: false,
        entities: false,
        mode: false,
        direction: false,
      },
    }
    outcomes[outcome] += 1

    const group = splits[item.split]
    const styleStat = bump(byStyle, String(item.style))
    let trapStat: GroupStat | null = null
    if (item.trap != null) trapStat = bump(byTrap, item.trap)

    group.total += 1
    styleStat.total += 1
    if (trapStat != null) trapStat.total += 1

    if (item.trap != null) {
      let answeredHere = outcome === 'answer'
      if (answeredHere && gate.frame != null) {
        answeredHere = await trapGotAnswer(item.q, gate.frame, trapCache)
        if (!answeredHere) {
          // Честный отказ движка — исход не «ответ».
          outcomes.answer -= 1
          outcomes.refuse += 1
          verdict.outcome = 'refuse'
        }
      }
      if (answeredHere) {
        group.trapAnswered += 1
        styleStat.trapAnswered += 1
        if (trapStat != null) trapStat.trapAnswered += 1
      }
      verdicts.push(verdict)
      continue
    }

    // Отвечаемый вопрос: рамка должна совпасть.
    if (outcome === 'answer' && gate.frame != null) {
      group.answered += 1
      styleStat.answered += 1
      const metricStat = bump(byMetric, item.want?.metric ?? '—')
      const aggregateStat = bump(byAggregate, item.want?.aggregate ?? '—')
      metricStat.answered += 1
      aggregateStat.answered += 1
      const compared = compareFrames(item.want as Frame, gate.frame)
      verdict.axes = compared
      verdict.exact = Object.values(compared).every(Boolean)
      for (const axis of Object.keys(compared) as Array<keyof typeof compared>) {
        axes[axis].total += 1
        if (compared[axis]) axes[axis].hit += 1
      }
      if (verdict.exact) {
        group.exact += 1
        styleStat.exact += 1
        metricStat.exact += 1
        aggregateStat.exact += 1
      } else {
        const label = `${item.want?.metric ?? '—'} · стиль ${item.style} · ${describeMiss(verdict)}`
        missCounter.set(label, (missCounter.get(label) ?? 0) + 1)
      }
    } else {
      const label = `${item.want?.metric ?? '—'} · стиль ${item.style} · ${describeMiss(verdict)}`
      missCounter.set(label, (missCounter.get(label) ?? 0) + 1)
    }
    verdicts.push(verdict)
  }

  const answerable = items.length - items.filter((item) => item.trap != null).length
  let answeredTotal = 0
  let exactTotal = 0
  let trapTotal = 0
  let trapAnswered = 0
  for (const verdict of verdicts) {
    if (verdict.item.trap != null) {
      trapTotal += 1
      if (verdict.outcome === 'answer') trapAnswered += 1
      continue
    }
    if (verdict.outcome === 'answer') answeredTotal += 1
    if (verdict.exact) exactTotal += 1
  }

  const missClasses = [...missCounter.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((left, right) => right.count - left.count)
    .slice(0, 10)

  return {
    total: items.length,
    splits,
    answeredTotal,
    exactTotal,
    exactRate: answerable === 0 ? 0 : exactTotal / answerable,
    trapTotal,
    trapAnswered,
    responsiveRate: answerable === 0 ? 0 : answeredTotal / answerable,
    outcomes,
    axes,
    byStyle: [...byStyle.entries()]
      .map(([style, stat]) => ({ style: Number(style), stat }))
      .sort((a, b) => a.style - b.style),
    byMetric: [...byMetric.entries()]
      .map(([metric, stat]) => ({ metric, stat }))
      .sort((a, b) => b.stat.total - a.stat.total),
    byAggregate: [...byAggregate.entries()]
      .map(([aggregate, stat]) => ({ aggregate, stat }))
      .sort((a, b) => b.stat.total - a.stat.total),
    byTrap: [...byTrap.entries()].map(([trap, stat]) => ({ trap, stat })),
    missClasses,
    verdicts,
    ms: Math.round(performance.now() - started),
  }
}

/** Таблица промахов для печатного отчёта. */
export function missTable(result: EvaluationResult): string {
  const lines = ['| Класс промаха | Сколько |', '| --- | ---: |']
  for (const miss of result.missClasses) {
    lines.push(`| ${miss.label} | ${miss.count} |`)
  }
  if (result.missClasses.length === 0) lines.push('| — промахов нет | 0 |')
  return lines.join('\n')
}
