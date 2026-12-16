/**
 * Шахта Femida (ADR-014): журнал неотвеченных вопросов → кандидаты в выученный
 * слой. Чистая функция: одни строки журнала — один и тот же список кандидатов.
 *
 * Руда — двух эпох:
 *  - новые строки (с 14.12.2026) несут колонки unexplained и unknown_word /
 *    unknown_kind — их пишет обёртка журнала из решения решателя;
 *  - старые строки молчат про колонки, но причина отказа говорит то же самое
 *    словами: «Не понял, как „месяц“ относится к …», «„биткоина“ — такого
 *    валюты нет в данных оракула». Шахта парсит причины — и копает всю
 *    историю журнала, а не только свежие строки.
 *
 * Честность счёта: один вопрос — один голос. Ночные слепые наборы повторяют
 * одни и те же вопросы каждую ночь; дедупликация по тексту не даёт им
 * накрутить частоту слова.
 *
 * Два рода кандидатов:
 *  - форма сущности: неизвестное слово, близкое (триграммы) к известному
 *    значению словаря;
 *  - слово показателя: неразобранное слово, повторённое в разных вопросах,
 *    приписанное победителю не меньше чем в двух из них.
 *
 * Пороги честности: слово из одного вопроса — не кандидат; служебные слова,
 * слова-области и приветствия не копаются вовсе. Решение о приёме принимает
 * человек (пометка accepted), храповик — гейт femida:learn.
 */
import { ENTITY_VALUES, findMetric, type EntityKind } from '../catalog.js'
import { wordsOf } from '../decide/evidence.js'
import { GREETING_WORDS, isDomainWord, isStopWord } from '../decide/dicts.js'
import { trigramRatio, wordKey } from '../decide/stem.js'
import type { LearnedLayer } from './learned.js'

/** Минимум разных вопросов со словом, чтобы оно стало кандидатом. */
export const MIN_QUESTIONS = 2
/** Минимальная близость триграмм к слову словаря. */
export const MIN_SIMILARITY = 0.45
/** Близость падежной формы к значению сущности вида победителя. */
export const MIN_ENTITY_SIMILARITY = 0.5
/** Сколько примеров вопросов показывать в доказательстве. */
const EXAMPLES = 3
/** Верх списка кандидатов за один прогон шахты. */
export const MAX_CANDIDATES = 50

/** Строка журнала в форме шахты (camelCase). */
export interface MinerRow {
  question: string
  outcome: string
  metric: string | null
  reason?: string | null
  unexplained: string[] | null
  unknownWord: string | null
  unknownKind: string | null
}

export interface CandidateEvidence {
  count: number
  questions: string[]
  similarity: number
  matchedWord: string | null
}

export interface EntityFormCandidate {
  kind: 'entity_form'
  forms: string[]
  entityKind: EntityKind
  value: string
  label: string
  evidence: CandidateEvidence
  accepted: boolean
  applied: 'applied' | 'rejected' | 'duplicate' | null
}

export interface MetricWordCandidate {
  kind: 'metric_word'
  word: string
  metricId: string
  metricLabel: string
  evidence: CandidateEvidence
  accepted: boolean
  applied: 'applied' | 'rejected' | 'duplicate' | null
}

export type LearnCandidate = EntityFormCandidate | MetricWordCandidate

export interface MineResult {
  rows: number
  candidates: LearnCandidate[]
}

const norm = (word: string): string => word.toLowerCase().replaceAll('ё', 'е')

const isEntityKind = (kind: string): kind is EntityKind => kind in ENTITY_VALUES

/** Слово уже известно словарю вида — точным значением, подписью или псевдонимом. */
function knownEntityForm(kind: EntityKind, form: string): boolean {
  return ENTITY_VALUES[kind].some(
    (entry) =>
      entry.value.toLowerCase() === form ||
      entry.label.toLowerCase() === form ||
      (entry.aliases ?? []).some((alias) => alias.toLowerCase() === form),
  )
}

/** «Страны» в причине отказа — вид неоднозначен: страна или экономика. */
const KINDS_OF_PHRASE: Readonly<Record<string, readonly EntityKind[]>> = {
  места: ['location'],
  валюты: ['currency'],
  страны: ['country', 'economy'],
  'вида топлива': ['fuel'],
  проекта: ['project'],
  темы: ['topic'],
}

const UNEXPLAINED_REASON = /^Не понял, как «(.+?)» относится к /
const UNKNOWN_ENTITY_REASON = /^«(.+?)» — так(ого|ой|ую|им) (.+?) нет в данных оракула$/

/** Руда одной строки: сперва колонки, для старых строк — разбор причины. */
export function extractOre(row: MinerRow): {
  unexplained: string[]
  unknown: Array<{ word: string; kind: EntityKind }>
} {
  const unexplained: string[] = []
  const unknown: Array<{ word: string; kind: EntityKind }> = []
  if (row.unexplained != null) {
    unexplained.push(...row.unexplained.map(norm))
  } else {
    const match = UNEXPLAINED_REASON.exec(reasonOf(row))
    if (match != null) {
      for (const word of match[1]!.split(/\s+/)) {
        unexplained.push(norm(word))
      }
    }
  }
  if (row.unknownWord != null && row.unknownKind != null && isEntityKind(row.unknownKind)) {
    unknown.push({ word: norm(row.unknownWord), kind: row.unknownKind })
  } else {
    const match = UNKNOWN_ENTITY_REASON.exec(reasonOf(row))
    if (match != null) {
      const kinds = KINDS_OF_PHRASE[match[3]!]
      if (kinds != null) {
        for (const kind of kinds) {
          unknown.push({ word: norm(match[1]!), kind })
        }
      }
    }
  }
  return { unexplained, unknown }
}

/** Причина отказа из строки журнала; пустая строка — причины не было. */
function reasonOf(row: MinerRow): string {
  return row.reason ?? ''
}

interface UnknownGroup {
  kind: EntityKind
  words: Set<string>
  questions: string[]
}

interface UnexplainedGroup {
  words: Map<string, number>
  metricQuestions: Map<string, string[]>
  questions: string[]
}

/** Журнал → кандидаты. Детерминированно: сортировка по счёту, потом по алфавиту. */
export function mineCandidates(rows: readonly MinerRow[], current: LearnedLayer): MineResult {
  // Один вопрос — один голос: повторы ночных наборов не накручивают счёт.
  const seen = new Set<string>()
  const unanswered: MinerRow[] = []
  for (const row of rows) {
    if (row.outcome === 'ANSWER') {
      continue
    }
    const key = norm(row.question)
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
    if (key.length === 0 || seen.has(key)) {
      continue
    }
    seen.add(key)
    unanswered.push(row)
  }

  // 1. Неизвестные сущности: группы по основе слова и виду.
  const unknownGroups = new Map<string, UnknownGroup>()
  // 2. Неразобранные слова: группы по основе, с голосованием показателя.
  const unexplainedGroups = new Map<string, UnexplainedGroup>()
  for (const row of unanswered) {
    const ore = extractOre(row)
    for (const { word, kind } of ore.unknown) {
      if (word.length < 3 || knownEntityForm(kind, word)) {
        continue
      }
      const key = `${kind}:${wordKey(word)}`
      const group = unknownGroups.get(key) ?? { kind, words: new Set(), questions: [] }
      group.words.add(word)
      group.questions.push(row.question)
      unknownGroups.set(key, group)
    }
    for (const raw of ore.unexplained) {
      if (raw.length < 4 || isStopWord(raw) || isDomainWord(raw) || GREETING_WORDS.has(raw)) {
        continue
      }
      const key = wordKey(raw)
      const group = unexplainedGroups.get(key) ?? {
        words: new Map<string, number>(),
        metricQuestions: new Map<string, string[]>(),
        questions: [],
      }
      group.words.set(raw, (group.words.get(raw) ?? 0) + 1)
      if (row.metric != null) {
        const list = group.metricQuestions.get(row.metric) ?? []
        list.push(row.question)
        group.metricQuestions.set(row.metric, list)
      }
      group.questions.push(row.question)
      unexplainedGroups.set(key, group)
    }
  }

  const candidates: LearnCandidate[] = []

  // 3. Кандидаты-формы: группа ≥ 2 вопросов, лучшая близость к словарю вида.
  for (const group of unknownGroups.values()) {
    if (group.questions.length < MIN_QUESTIONS) {
      continue
    }
    let best: { value: string; label: string; ratio: number; matched: string } | null = null
    for (const entry of ENTITY_VALUES[group.kind]) {
      for (const probe of [entry.label, ...(entry.aliases ?? [])]) {
        const probeNorm = norm(probe)
        for (const form of group.words) {
          const ratio = trigramRatio(form, probeNorm)
          if (best == null || ratio > best.ratio) {
            best = { value: entry.value, label: entry.label, ratio, matched: probeNorm }
          }
        }
      }
    }
    if (best == null || best.ratio < MIN_SIMILARITY) {
      continue
    }
    const forms = [...group.words].filter((form) => form !== best!.matched).sort()
    if (forms.length === 0) {
      continue
    }
    const duplicate = current.entityForms.some(
      (entry) =>
        entry.kind === group.kind &&
        entry.value === best!.value &&
        forms.every((form) => entry.forms.includes(form)),
    )
    candidates.push({
      kind: 'entity_form',
      forms,
      entityKind: group.kind,
      value: best.value,
      label: best.label,
      evidence: {
        count: group.questions.length,
        questions: group.questions.slice(0, EXAMPLES),
        similarity: Math.round(best.ratio * 1000) / 1000,
        matchedWord: best.matched,
      },
      accepted: false,
      applied: duplicate ? 'duplicate' : null,
    })
  }

  // 4. Кандидаты-слова: группа ≥ 2 вопросов, и у группы есть опора — либо
  //    доминирующий показатель (минимум два вопроса с ним), либо консенсус
  //    вида сущности: победители разных вопросов потребляют один вид, и
  //    слово — падежная форма значения этого вида («дании» при доле
  //    возобновляемой энергетики, цене электричества и ВВП на душу — это
  //    Дания, DNK). Сущность важнее слова: словарь вида объясняет слово
  //    при любом победителе. Без опоры близость сама по себе не приписывает
  //    слово никому: слово остаётся человеку.
  for (const group of unexplainedGroups.values()) {
    if (group.questions.length < MIN_QUESTIONS) {
      continue
    }
    const word = [...group.words.entries()].sort((left, right) => right[1] - left[1])[0]?.[0]
    if (word == null) {
      continue
    }

    // 4а. Консенсус вида: победители группы потребляют один вид ≥ 2 вопросов.
    const kindQuestions = new Map<EntityKind, number>()
    let dominantMetric: string | null = null
    let dominantCount = 0
    for (const [metricId, questions] of group.metricQuestions) {
      if (questions.length > dominantCount) {
        dominantMetric = metricId
        dominantCount = questions.length
      }
      const kind = findMetric(metricId)?.entityKind
      if (kind != null) {
        kindQuestions.set(kind, (kindQuestions.get(kind) ?? 0) + questions.length)
      }
    }
    const consensusKinds = [...kindQuestions.entries()]
      .filter(([, count]) => count >= MIN_QUESTIONS)
      .map(([kind]) => kind)
      .sort()
    let entityFound = false
    for (const kind of consensusKinds) {
      let best: { value: string; label: string; ratio: number; matched: string } | null = null
      for (const entry of ENTITY_VALUES[kind]) {
        for (const probe of [entry.label, ...(entry.aliases ?? [])]) {
          const probeNorm = norm(probe)
          const ratio = trigramRatio(word, probeNorm)
          if (best == null || ratio > best.ratio) {
            best = { value: entry.value, label: entry.label, ratio, matched: probeNorm }
          }
        }
      }
      if (best == null || best.ratio < MIN_ENTITY_SIMILARITY || knownEntityForm(kind, word)) {
        continue
      }
      const duplicate = current.entityForms.some(
        (entry) => entry.kind === kind && entry.value === best!.value && entry.forms.includes(word),
      )
      candidates.push({
        kind: 'entity_form',
        forms: [word],
        entityKind: kind,
        value: best.value,
        label: best.label,
        evidence: {
          count: group.questions.length,
          questions: group.questions.slice(0, EXAMPLES),
          similarity: Math.round(best.ratio * 1000) / 1000,
          matchedWord: best.matched,
        },
        accepted: false,
        applied: duplicate ? 'duplicate' : null,
      })
      entityFound = true
    }
    if (entityFound) {
      continue
    }

    // 4б. Слово показателя: доминирующий победитель ≥ 2 вопросов.
    if (dominantMetric == null || dominantCount < MIN_QUESTIONS) {
      continue
    }
    const descriptor = findMetric(dominantMetric)
    if (descriptor == null) {
      continue
    }
    const lexiconWords = [...new Set([...wordsOf(descriptor.label), ...wordsOf(descriptor.about)])]
    let bestRatio = 0
    let matched: string | null = null
    for (const lexiconWord of lexiconWords) {
      for (const form of group.words.keys()) {
        const ratio = trigramRatio(form, lexiconWord)
        if (ratio > bestRatio) {
          bestRatio = ratio
          matched = lexiconWord
        }
      }
    }
    if (bestRatio < MIN_SIMILARITY) {
      continue
    }
    if (lexiconWords.some((lexiconWord) => wordKey(lexiconWord) === wordKey(word))) {
      continue
    }
    const duplicate = current.metricWords.some(
      (entry) => entry.metricId === dominantMetric && entry.word === word,
    )
    candidates.push({
      kind: 'metric_word',
      word,
      metricId: dominantMetric,
      metricLabel: descriptor.label,
      evidence: {
        count: group.questions.length,
        questions: group.questions.slice(0, EXAMPLES),
        similarity: Math.round(bestRatio * 1000) / 1000,
        matchedWord: matched,
      },
      accepted: false,
      applied: duplicate ? 'duplicate' : null,
    })
  }

  candidates.sort((left, right) => {
    if (left.evidence.count !== right.evidence.count) {
      return right.evidence.count - left.evidence.count
    }
    return left.kind < right.kind ? -1 : left.kind > right.kind ? 1 : 0
  })

  return { rows: unanswered.length, candidates: candidates.slice(0, MAX_CANDIDATES) }
}

/**
 * Прогон шахты не должен стирать решение человека: пометки accepted и
 * applied переносятся со старого списка на свежий по ключу кандидата.
 */
export function carryStatuses(
  previous: readonly LearnCandidate[],
  fresh: readonly LearnCandidate[],
): LearnCandidate[] {
  return fresh.map((candidate) => {
    const prior = previous.find((item) => {
      if (item.kind !== candidate.kind) {
        return false
      }
      if (item.kind === 'entity_form' && candidate.kind === 'entity_form') {
        return item.value === candidate.value && item.entityKind === candidate.entityKind
      }
      if (item.kind === 'metric_word' && candidate.kind === 'metric_word') {
        return item.word === candidate.word && item.metricId === candidate.metricId
      }
      return false
    })
    if (prior == null) {
      return candidate
    }
    return { ...candidate, accepted: prior.accepted, applied: prior.applied }
  })
}
