/**
 * Выученный слой Femida (ADR-014): псевдонимы, которые движок принял через
 * контур «отказ → кандидат → ловушки → храповик». Файл данных рядом с кодом,
 * в git: что машина выучила и что принял человек — видно в истории коммитов.
 *
 * Пишет слой только гейт `pnpm femida:learn` — после зелёного храповика;
 * читают решатель (entities.ts, evidence.ts) при старте модуля. Пустой или
 * битый файл не ломает движок: слой отбрасывается, решатель идёт ручными
 * словарями.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ENTITY_VALUES, findMetric } from '../catalog.js'
import type { EntityKind } from '../catalog.js'

/** Выученная форма сущности: слово вопроса → значение словаря. */
export interface LearnedEntityForm {
  forms: string[]
  kind: EntityKind
  value: string
}

/** Выученное слово показателя: слово вопроса → в лексикон описателя. */
export interface LearnedMetricWord {
  word: string
  metricId: string
}

export interface LearnedLayer {
  version: 1
  entityForms: LearnedEntityForm[]
  metricWords: LearnedMetricWord[]
}

export const EMPTY_LEARNED: LearnedLayer = { version: 1, entityForms: [], metricWords: [] }

const DEFAULT_LEARNED_URL = new URL('./learned.json', import.meta.url)

/** Путь слоя: по умолчанию файл рядом с модулем; тесты и гейт — свой путь. */
export function learnedPath(): string {
  return process.env.FEMIDA_LEARNED_JSON ?? fileURLToPath(DEFAULT_LEARNED_URL)
}

const isEntityKind = (kind: unknown): kind is EntityKind =>
  typeof kind === 'string' && kind in ENTITY_VALUES

/** Форма валидна, когда значение существует в словаре этого вида. */
export function isValidEntityForm(entry: unknown): entry is LearnedEntityForm {
  if (typeof entry !== 'object' || entry == null) {
    return false
  }
  const candidate = entry as Partial<LearnedEntityForm>
  return (
    Array.isArray(candidate.forms) &&
    candidate.forms.length > 0 &&
    candidate.forms.every((form) => typeof form === 'string' && form.trim().length > 0) &&
    isEntityKind(candidate.kind) &&
    typeof candidate.value === 'string' &&
    ENTITY_VALUES[candidate.kind].some((item) => item.value === candidate.value)
  )
}

/** Слово показателя валидно, когда показатель существует и слово не мусор. */
export function isValidMetricWord(entry: unknown): entry is LearnedMetricWord {
  if (typeof entry !== 'object' || entry == null) {
    return false
  }
  const candidate = entry as Partial<LearnedMetricWord>
  return (
    typeof candidate.word === 'string' &&
    candidate.word.trim().length >= 4 &&
    typeof candidate.metricId === 'string' &&
    findMetric(candidate.metricId) != null
  )
}

/**
 * Читает слой с диска: битые записи отбрасываются (движок обязан грузиться
 * всегда), полностью битый файл — пустой слой. Детерминизм: один файл —
 * один результат.
 */
export function loadLearnedLayer(path: string = learnedPath()): LearnedLayer {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return EMPTY_LEARNED
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    console.error('[femida] выученный слой не читается, работаю без него:', path)
    return EMPTY_LEARNED
  }
  const layer = parsed as Partial<LearnedLayer>
  if (layer.version !== 1) {
    console.error('[femida] выученный слой неизвестной версии, работаю без него')
    return EMPTY_LEARNED
  }
  const rawForms = Array.isArray(layer.entityForms) ? layer.entityForms : []
  const entityForms = rawForms.filter(isValidEntityForm)
  const droppedForms = rawForms.length - entityForms.length
  const rawWords = Array.isArray(layer.metricWords) ? layer.metricWords : []
  const metricWords = rawWords.filter(isValidMetricWord)
  const droppedWords = rawWords.length - metricWords.length
  if (droppedForms > 0 || droppedWords > 0) {
    console.error(
      `[femida] выученный слой: отброшено битых записей ${droppedForms} форм, ${droppedWords} слов`,
    )
  }
  return { version: 1, entityForms, metricWords }
}

/** Пишет слой на диск — только гейт, человек видит дифф в git. */
export function writeLearnedLayer(path: string, layer: LearnedLayer): void {
  const text = `${JSON.stringify(layer, null, 2)}\n`
  writeFileSync(path, text, 'utf8')
}

/** Формы сущностей слоя — в том же формате, что ручные EXTRA_ENTITY_FORMS. */
export function learnedEntityForms(layer: LearnedLayer = loadLearnedLayer()): LearnedEntityForm[] {
  return layer.entityForms
}

/** Слова показателей слоя, сгруппированные по идентификатору показателя. */
export function learnedMetricWordMap(
  layer: LearnedLayer = loadLearnedLayer(),
): Map<string, string[]> {
  const map = new Map<string, string[]>()
  for (const entry of layer.metricWords) {
    const words = map.get(entry.metricId) ?? []
    if (!words.includes(entry.word)) {
      words.push(entry.word)
    }
    map.set(entry.metricId, words)
  }
  return map
}
