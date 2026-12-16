/**
 * Звено 3 ADR-012 — модель как второе мнение: llama.cpp с Qwen3-4B на
 * 127.0.0.1:8010 подключается только там, где правилный решатель уточняет
 * или молчит (CLARIFY или NONE; REFUSE модель не отменяет — отказ за чужую
 * сущность или срок вне данных остаётся).
 *
 * Выход ограничен JSON-схемой: перечисление идентификаторов каталога и
 * действий, свободного текста модель не пишет. Температура 0, фиксированное
 * зерно. Рамка модели проходит те же проверки кодом: показатель существует,
 * действие поддерживается, период допустим, сущности разрешаются словарём
 * (неразрешённая — отказ), вид сущности потребляется показателем; затем
 * движок. Кэш ответов по вопросу; недоступна — как сейчас.
 */

import {
  ENTITY_VALUES,
  findMetric,
  metricCatalog,
  type Aggregate,
  type EntityKind,
  type Frame,
  type Period,
} from '../catalog.js'
import { UNDERSTOOD_AGGREGATE } from './decide.js'
import { GREETING_WORDS, isDomainWord, isFillerWord, isStopWord } from './dicts.js'
import { findEntities, isAmbiguousEntityPhrase } from './entities.js'
import { matchesMetricWord } from './evidence.js'
import { isVerbMorph, morphOf, timeoutSignal } from './morph.js'
import { scanAggregates } from './aggregates.js'
import { parsePeriod } from './periods.js'
import { FEATURES, SERVICES } from './params.js'
import { normalizeQuestion } from './text.js'

/** Рамка, как её отдаёт модель. */
export interface LlmFrameRaw {
  metric: string
  aggregate: string
  period: {
    kind: string
    days: number | null
    weekday: number | null
    year: number | null
    month: number | null
  }
  entities: string[]
}

/** Итог второго мнения: ответная рамка или честный отказ. */
export type LlmProposal =
  | { kind: 'refuse'; reason: string; known: string[] }
  | { kind: 'frame'; frame: Frame; understood: string[] }

const AGGREGATES: ReadonlyArray<Aggregate> = Object.keys(UNDERSTOOD_AGGREGATE) as Aggregate[]

const PERIOD_KINDS: ReadonlyArray<string> = [
  'now',
  'today',
  'yesterday',
  'tomorrow',
  'dayAfterTomorrow',
  'lastDays',
  'nextDays',
  'weekday',
  'weekend',
  'month',
  'year',
]

// ---------- Подсказка и схема ----------

/** Каталог строками «id — подпись: описание-вариант». */
function catalogLines(): string {
  return metricCatalog
    .map((descriptor) => `${descriptor.id} — ${descriptor.label}: ${descriptor.about}`)
    .join('\n')
}

function frameSchema(): Record<string, unknown> {
  return {
    type: 'json_schema',
    json_schema: {
      name: 'femida_frame',
      strict: true,
      schema: {
        type: 'object',
        properties: {
          metric: { type: 'string', enum: [...metricCatalog.map((item) => item.id), 'unknown'] },
          aggregate: { type: 'string', enum: [...AGGREGATES] },
          period: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: [...PERIOD_KINDS] },
              days: { type: ['integer', 'null'] },
              weekday: { type: ['integer', 'null'] },
              year: { type: ['integer', 'null'] },
              month: { type: ['integer', 'null'] },
            },
            required: ['kind', 'days', 'weekday', 'year', 'month'],
            additionalProperties: false,
          },
          entities: { type: 'array', items: { type: 'string' } },
        },
        required: ['metric', 'aggregate', 'period', 'entities'],
        additionalProperties: false,
      },
    },
  }
}

function systemPrompt(): string {
  return [
    'Ты — второе мнение решателя данных Femida: по вопросу на русском выбираешь рамку ответа — показатель, действие, период и сущности.',
    'Каталог показателей:',
    catalogLines(),
    'Действия: ' + AGGREGATES.join(', ') + '.',
    'Правила: сущности пиши словами вопроса (например «Минск», «франк»); если показателя нет в списке или вопрос не о данных — metric: unknown; период и действие бери из вопроса; ничего кроме JSON не пиши.',
  ].join('\n')
}

// ---------- Клиент ----------

let fetchImpl: typeof fetch = (input, init) => fetch(input, init)

/** Подмена фетча в тестах; null — вернуть глобальный. */
export function setLlmFetch(impl: typeof fetch | null): void {
  fetchImpl = impl ?? ((input, init) => fetch(input, init))
}

let upAt = 0
let up = false

/** Проба доступности с кэшем на 30 секунд. */
async function probe(): Promise<boolean> {
  const now = Date.now()
  if (now - upAt < SERVICES.probeCooldownMs) {
    return up
  }
  upAt = now
  const t = timeoutSignal(SERVICES.healthTimeoutMs)
  try {
    const response = await fetchImpl(`${SERVICES.llm}/health`, { signal: t.signal })
    up = response.ok
  } catch {
    up = false
  } finally {
    t.done()
  }
  return up
}

interface ChatResponse {
  choices?: Array<{ message?: { content?: string } }>
}

async function requestFrame(question: string): Promise<LlmFrameRaw | null> {
  const t = timeoutSignal(SERVICES.llmTimeoutMs)
  try {
    const response = await fetchImpl(`${SERVICES.llm}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        messages: [
          { role: 'system', content: systemPrompt() },
          { role: 'user', content: question },
        ],
        temperature: 0,
        seed: SERVICES.llmSeed,
        max_tokens: SERVICES.llmMaxTokens,
        response_format: frameSchema(),
      }),
      signal: t.signal,
    })
    if (!response.ok) {
      return null
    }
    const body = (await response.json()) as ChatResponse
    const content = body.choices?.[0]?.message?.content ?? ''
    const start = content.indexOf('{')
    if (start < 0) {
      return null
    }
    const parsed = JSON.parse(content.slice(start)) as Partial<LlmFrameRaw>
    if (
      typeof parsed.metric !== 'string' ||
      typeof parsed.aggregate !== 'string' ||
      parsed.period == null ||
      typeof parsed.period.kind !== 'string' ||
      !Array.isArray(parsed.entities)
    ) {
      return null
    }
    return {
      metric: parsed.metric,
      aggregate: parsed.aggregate,
      period: {
        kind: parsed.period.kind,
        days: typeof parsed.period.days === 'number' ? parsed.period.days : null,
        weekday: typeof parsed.period.weekday === 'number' ? parsed.period.weekday : null,
        year: typeof parsed.period.year === 'number' ? parsed.period.year : null,
        month: typeof parsed.period.month === 'number' ? parsed.period.month : null,
      },
      entities: parsed.entities.filter((item): item is string => typeof item === 'string'),
    }
  } catch {
    return null
  } finally {
    t.done()
  }
}

// ---------- Проверки рамки кодом ----------

const decap = (text: string): string =>
  text.length === 0 ? text : text[0]!.toLowerCase() + text.slice(1)

/** Период допустим: вид из списка, параметры в границах. */
function periodOf(raw: LlmFrameRaw): Period | null {
  switch (raw.period.kind) {
    case 'now':
    case 'today':
    case 'yesterday':
    case 'tomorrow':
    case 'dayAfterTomorrow':
    case 'weekend':
      return { kind: raw.period.kind }
    case 'lastDays':
    case 'nextDays': {
      const days = raw.period.days
      return days != null && Number.isInteger(days) && days >= 1 && days <= 3650
        ? { kind: raw.period.kind, days }
        : null
    }
    case 'weekday': {
      const weekday = raw.period.weekday
      return weekday != null && Number.isInteger(weekday) && weekday >= 0 && weekday <= 6
        ? { kind: 'weekday', weekday }
        : null
    }
    case 'month': {
      const { year, month } = raw.period
      return year != null &&
        month != null &&
        Number.isInteger(year) &&
        year >= 2000 &&
        year <= 2100 &&
        Number.isInteger(month) &&
        month >= 1 &&
        month <= 12
        ? { kind: 'month', year, month }
        : null
    }
    case 'year': {
      const { year } = raw.period
      return year != null && Number.isInteger(year) && year >= 2000 && year <= 2100
        ? { kind: 'year', year }
        : null
    }
    default:
      return null
  }
}

/** Слова сущностей, которых словарь не знает (наполнители и рамки — не в счёт). */
export function unresolvedEntityWords(rawEntities: string[]): string[] {
  const pseudo = normalizeQuestion(rawEntities.join(' '))
  const free = pseudo.tokens.map(() => false)
  const { found, consumed } = findEntities(pseudo, free)
  const consumedSet = new Set([...consumed, ...found.map((entity) => entity.index)])
  const unresolved: string[] = []
  for (const token of pseudo.tokens) {
    if (
      consumedSet.has(token.index) ||
      isStopWord(token.word) ||
      isDomainWord(token.word) ||
      GREETING_WORDS.has(token.word) ||
      token.word.length < 3 ||
      /^\d+$/.test(token.word)
    ) {
      continue
    }
    unresolved.push(token.raw)
  }
  return unresolved
}

const decapLabel = (label: string): string => decap(label)

/**
 * Ограждение рамки модели: рамка обязана объяснять вопрос — каждое
 * содержательное слово вопроса должно быть словом описания предложенного
 * показателя (сущности, период и слова действия в счёт не идут). Без этого
 * «какая музыка сейчас популярна» получила бы ответ чужого показателя.
 * Морфология объясняет глаголы («пополз»), когда примох сделан.
 */
function frameExplainsQuestion(metricId: string, question: string): boolean {
  const parsed = normalizeQuestion(question)
  const morph = FEATURES.morph ? morphOf(question) : null
  const consumed = new Set<number>([
    ...parsePeriod(parsed).consumed,
    ...scanAggregates(parsed, isStopWord).hits.flatMap((hit) =>
      Array.from({ length: hit.length }, (_, k) => hit.index + k),
    ),
    ...findEntities(
      parsed,
      parsed.tokens.map(() => false),
    ).found.map((entity) => entity.index),
  ])
  for (const token of parsed.tokens) {
    if (
      consumed.has(token.index) ||
      isStopWord(token.word) ||
      isDomainWord(token.word) ||
      GREETING_WORDS.has(token.word) ||
      isFillerWord(token.word) ||
      /^\d+$/.test(token.word) ||
      token.word.length < 3
    ) {
      continue
    }
    if (isVerbMorph(morph, token.word) === true) {
      continue
    }
    if (matchesMetricWord(metricId, token.word)) {
      continue
    }
    return false
  }
  return true
}

/** Рамка модели проходит проверки кодом: null — рамка отброшена. */
export function validateProposal(raw: LlmFrameRaw, question = ''): LlmProposal | null {
  if (raw.metric === 'unknown') {
    // Модель сама сказала: показателя нет или вопрос не о данных — как сейчас.
    return null
  }
  const descriptor = findMetric(raw.metric)
  if (descriptor == null) {
    return null
  }
  // Ограждение: рамка объясняет вопрос целиком.
  if (!frameExplainsQuestion(raw.metric, question)) {
    return null
  }
  const aggregate = AGGREGATES.find((item) => item === raw.aggregate)
  if (aggregate == null) {
    return null
  }
  const actionOk = descriptor.custom != null || descriptor.supports.includes(aggregate)
  if (!actionOk) {
    return null
  }
  const period = periodOf(raw)
  if (period == null) {
    return null
  }
  const unresolved = unresolvedEntityWords(raw.entities)
  if (unresolved.length > 0) {
    // Неразрешённая сущность — честный отказ, как у ворот.
    return {
      kind: 'refuse',
      reason: `«${unresolved[0] ?? ''}» — такой сущности нет в данных оракула`,
      known: [...ENTITY_VALUES.location, ...ENTITY_VALUES.currency].map((entry) => entry.label),
    }
  }
  // Слово сущности с несколькими владельцами («крона», «доллар») модель не
  // угадывает: рамка отбрасывается, остаётся уточнение правил. Полная
  // подпись («норвежская крона») однозначна и проходит.
  const morph = FEATURES.morph ? morphOf(question) : null
  for (const phrase of raw.entities) {
    if (isAmbiguousEntityPhrase(phrase, morph)) {
      return null
    }
  }
  const pseudo = normalizeQuestion(raw.entities.join(' '))
  const { found } = findEntities(
    pseudo,
    pseudo.tokens.map(() => false),
  )
  const grouped: Partial<Record<EntityKind, string[]>> = {}
  for (const entity of found) {
    const values = grouped[entity.kind] ?? []
    values.push(entity.value)
    grouped[entity.kind] = values
  }
  // Вид сущности потребляется показателем; у показателя без сущностей сущностей быть не должно.
  const kinds = Object.keys(grouped) as EntityKind[]
  if (descriptor.entityKind == null) {
    if (kinds.length > 0) {
      return null
    }
  } else if (!kinds.every((kind) => kind === descriptor.entityKind)) {
    return null
  }
  const sameKindPair = (grouped[descriptor.entityKind ?? 'topic']?.length ?? 0) >= 2
  const mode =
    sameKindPair && descriptor.supports.includes('compare') ? 'compare' : ('value' as const)
  const frame: Frame = {
    metric: descriptor.id,
    aggregate,
    period,
    entities: grouped,
    mode,
    direction: null,
  }
  const labels = found.map((entity) => entity.label)
  const understood = [decapLabel(descriptor.label), ...labels, UNDERSTOOD_AGGREGATE[aggregate]]
  return { kind: 'frame', frame, understood }
}

// ---------- Кэш и вход ----------

const proposalCache = new Map<string, LlmProposal | null>()

function cachePut(key: string, proposal: LlmProposal | null): void {
  if (proposal == null) {
    return
  }
  if (proposalCache.size >= SERVICES.llmCacheMax) {
    const oldest = proposalCache.keys().next().value
    if (oldest != null) {
      proposalCache.delete(oldest)
    }
  }
  proposalCache.set(key, proposal)
}

/**
 * Второе мнение по вопросу: рамка модели после проверок кодом или null
 * (модель недоступна, сама не знает показателя или рамка не прошла) —
 * тогда решатель остаётся на прежнем исходе.
 */
export async function llmSecondOpinion(question: string): Promise<LlmProposal | null> {
  const key = question.toLowerCase().replaceAll('ё', 'е').trim()
  const hit = proposalCache.get(key)
  if (hit !== undefined) {
    return hit
  }
  if (!(await probe())) {
    return null
  }
  const raw = await requestFrame(question)
  if (raw == null) {
    return null
  }
  const proposal = validateProposal(raw, question)
  cachePut(key, proposal)
  return proposal
}

/** Сброс состояния звена (тесты). */
export function resetLlm(): void {
  proposalCache.clear()
  upAt = 0
  up = false
  fetchImpl = (input, init) => fetch(input, init)
}
