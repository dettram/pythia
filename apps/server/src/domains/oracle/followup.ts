/**
 * Follow-up вопросы: «а за месяц?», «а в Варшаве?», «а в среднем?».
 *
 * Детерминированно патчим прошлую рамку, только если новый вопрос состоит
 * исключительно из одного слота (период, сущность, действие) после ведущей
 * частицы «а / и / ну». Любое лишнее слово — не follow-up: вопрос уходит
 * обычному решателю, чтобы не гадать.
 */

import {
  ENTITY_VALUES,
  findMetric,
  type Aggregate,
  type EntityKind,
  type Frame,
  type Period,
} from './catalog.js'
import { isFillerWord, isStopWord } from './decide/dicts.js'
import { findEntities } from './decide/entities.js'
import { parsePeriod } from './decide/periods.js'
import { normalizeQuestion, type Token } from './decide/text.js'
import { nowMs as clockNow } from '../../clock.js'
import { localNowMs, locationTimeZone } from '../location-timezone.js'
import { periodText } from './period.js'

export type FollowUpKind = 'period' | 'entity' | 'aggregate'

export interface FollowUpResult {
  frame: Frame
  kind: FollowUpKind
  understood: string[]
}

const LEAD_WORDS = new Set(['а', 'и', 'ну', 'же', 'тогда', 'ещё', 'еще', 'вот', 'так'])

const SLOT_PREPOSITIONS = new Set(['в', 'во', 'на', 'за', 'по', 'с', 'со', 'из', 'от', 'до', 'к'])

/** Оставшиеся слова после ведущих частиц; пунктуация уже срезана токенами. */
function cleanQuestion(question: string): string {
  const tokens = normalizeQuestion(question).tokens
  let start = 0
  while (start < tokens.length && LEAD_WORDS.has(tokens[start]?.word ?? '')) {
    start += 1
  }
  return tokens
    .slice(start)
    .map((token) => token.raw)
    .join(' ')
}

function allCovered(tokens: readonly Token[], covered: ReadonlySet<number>): boolean {
  return tokens.every(
    (token) => covered.has(token.index) || isStopWord(token.word) || isFillerWord(token.word),
  )
}

const AGGREGATE_WORD: Record<Aggregate, string> = {
  last: 'последнее значение',
  avg: 'среднее',
  max: 'максимум',
  min: 'минимум',
  count: 'число',
  sum: 'сумма',
  top: 'запись-рекорд',
  change: 'изменение',
  vs_normal: 'сравнение с обычным',
  best_time: 'лучшее время',
  compare: 'сравнение',
}

/** Момент для подписи периода: у местных рядов с одним городом — его пояс, как в ответе. */
function periodNow(frame: Frame, nowMs: number): number {
  const descriptor = findMetric(frame.metric)
  if (descriptor?.localTime === true) {
    const locations = frame.entities.location ?? []
    if (locations.length === 1) {
      const zone = locationTimeZone(locations[0] ?? '')
      if (zone != null) {
        return localNowMs(zone, nowMs)
      }
    }
  }
  return nowMs
}

/** Описание понятой рамки для строки «Понято: …» в карточке. */
export function followUpUnderstood(frame: Frame, nowMs: number = clockNow()): string[] {
  const descriptor = findMetric(frame.metric)
  const parts: string[] = []
  if (descriptor != null) {
    parts.push(descriptor.label)
  }
  for (const kind of Object.keys(frame.entities).sort() as EntityKind[]) {
    const values = frame.entities[kind] ?? []
    if (values.length === 0) {
      continue
    }
    const labels = values.map(
      (value) => ENTITY_VALUES[kind].find((entry) => entry.value === value)?.label ?? value,
    )
    parts.push(labels.join(', '))
  }
  parts.push(periodText(frame.period, periodNow(frame, nowMs)))
  parts.push(AGGREGATE_WORD[frame.aggregate])
  return parts
}

/** Период: весь вопрос — одна фраза периода («за месяц», «вчера», «за 2023 год»). */
function periodFollowUp(question: string): Period | null {
  const parsed = parsePeriod(normalizeQuestion(question))
  if (parsed.period == null || parsed.consumed.length === 0) {
    return null
  }
  const tokens = normalizeQuestion(question).tokens
  const covered = new Set(parsed.consumed)
  if (!allCovered(tokens, covered)) {
    return null
  }
  if (parsed.outOfRange != null) {
    return null
  }
  return parsed.period
}

/** Сущность вида показателя для рамки-значения: «в Варшаве», «доллар». */
function entityFollowUp(question: string, previous: Frame): Record<string, string[]> | null {
  const descriptor = findMetric(previous.metric)
  const kind = descriptor?.entityKind ?? null
  if (descriptor == null || kind == null || kind === 'topic' || previous.mode !== 'value') {
    return null
  }
  const existing = previous.entities[kind] ?? []
  if (existing.length > 1) {
    return null
  }
  const normalized = normalizeQuestion(question)
  const consumed = new Array<boolean>(normalized.tokens.length).fill(false)
  const found = findEntities(normalized, consumed, null)
  if (found.found.length === 0 || found.found.some((entity) => entity.kind !== kind)) {
    return null
  }
  const covered = new Set(found.consumed)
  if (!allCovered(normalized.tokens, covered)) {
    return null
  }
  const values = [
    ...new Set(found.found.filter((entity) => entity.kind === kind).map((entity) => entity.value)),
  ]
  if (values.length === 0) {
    return null
  }
  return { ...previous.entities, [kind]: values }
}

interface AggregateSlot {
  aggregate: Aggregate
  direction?: 'up' | 'down' | null
}

function aggregateFollowUp(question: string, previous: Frame): AggregateSlot | null {
  const descriptor = findMetric(previous.metric)
  if (descriptor == null) {
    return null
  }
  const words = normalizeQuestion(question)
    .tokens.map((token) => token.word)
    .filter((word) => !SLOT_PREPOSITIONS.has(word) && !isFillerWord(word) && !isStopWord(word))
  if (words.length === 0 || words.length > 2) {
    return null
  }
  const single = words.length === 1 ? words[0]! : ''
  const has = (stems: readonly string[]): boolean =>
    words.some((word) => stems.some((stem) => word.startsWith(stem)))
  let aggregate: Aggregate | null = null
  let direction: 'up' | 'down' | null = null
  if (words.every((word) => word.startsWith('средн'))) {
    aggregate = 'avg'
  } else if (has(['максимум', 'максимальн', 'наибольш']) || single === 'пик') {
    aggregate = 'max'
  } else if (has(['минимум', 'минимальн', 'наименьш'])) {
    aggregate = 'min'
  } else if (has(['сумм'])) {
    aggregate = 'sum'
  } else if (has(['сколько', 'числ', 'количеств']) || single === 'число') {
    aggregate = 'count'
  } else if (
    has([
      'изменен',
      'изменил',
      'вырос',
      'упал',
      'рост',
      'паден',
      'снизил',
      'увелич',
      'уменьш',
      'динамик',
    ])
  ) {
    aggregate = 'change'
    if (has(['вырос', 'рост', 'увелич', 'поднял', 'подорожал'])) {
      direction = 'up'
    } else if (has(['упал', 'паден', 'снизил', 'уменьш', 'подешевел'])) {
      direction = 'down'
    }
  } else if (has(['последн', 'текущ', 'свеж'])) {
    aggregate = 'last'
  }
  if (aggregate == null) {
    return null
  }
  if (descriptor.custom == null && !descriptor.supports.includes(aggregate)) {
    return null
  }
  const wordCount = words.filter((word) => !/^(?:же|ли)$/.test(word)).length
  if (wordCount > 2) {
    return null
  }
  return { aggregate, direction }
}

/** Follow-up поверх прошлой рамки; null — вопрос не является чистым уточнением. */
export function applyFollowUp(question: string, previous: Frame): FollowUpResult | null {
  const clean = cleanQuestion(question)
  if (clean.length === 0) {
    return null
  }
  const period = periodFollowUp(clean)
  if (period != null) {
    const frame: Frame = { ...previous, period }
    return { frame, kind: 'period', understood: followUpUnderstood(frame) }
  }
  const entities = entityFollowUp(clean, previous)
  if (entities != null) {
    const frame: Frame = { ...previous, entities }
    return { frame, kind: 'entity', understood: followUpUnderstood(frame) }
  }
  const aggregate = aggregateFollowUp(clean, previous)
  if (aggregate != null) {
    const frame: Frame = {
      ...previous,
      aggregate: aggregate.aggregate,
      ...(aggregate.direction == null ? {} : { direction: aggregate.direction }),
    }
    return { frame, kind: 'aggregate', understood: followUpUnderstood(frame) }
  }
  return null
}
