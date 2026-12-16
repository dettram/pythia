/**
 * Звено 1 ADR-012 — морфология: клиент словарного анализатора
 * (tools/femida-sidecar: pymorphy3, словарь OpenCorpora) на 127.0.0.1:4010.
 * Лемма, часть речи, падеж, род, число и альтернативные разборы — вместо
 * самодельной нарезки основ там, где она была причиной ошибок.
 *
 * Сервис необязателен: решатель синхронный, поэтому разборы попадают в
 * LRU-кэш до запуска `decide` (примоух в resolveAsk и в тренировке), а без
 * сервиса кэш пуст — решатель идёт прежним путём. Проба доступности
 * кэшируется на 30 секунд: упавший сервис не задерживает вопросы.
 * Клиент и анализатор внедряются зависимостями — юнит-тесты идут с фейками,
 * без сети.
 */

import { SERVICES } from './params.js'

/** Грамемы pymorphy3 по группам (только имеющиеся у разбора). */
export interface MorphTags {
  gender?: string
  number?: string
  case?: string
  animacy?: string
  aspect?: string
  tense?: string
  person?: string
}

/** Один разбор слова: словарный или альтернативный (омонимия). */
export interface MorphParse {
  /** Слово как в тексте, нижний регистр. */
  token: string
  /** Лемма (нижний регистр). */
  lemma: string
  /** Часть речи по разметке pymorphy3. */
  pos: string
  tags: MorphTags
  score: number
  /** До двух прочих разборов с другой частью речи. */
  alt: Array<{ lemma: string; pos: string; tags: MorphTags; score: number }>
}

/** Разборы одного вопроса: по слову в нижнем регистре. */
export interface MorphInfo {
  byWord: Map<string, MorphParse>
}

/** Глагольные части речи: никогда не сущность и не необъяснённое существительное. */
const VERB_POS: ReadonlySet<string> = new Set(['VERB', 'INFN', 'PRTF', 'GRDN'])

/** Ключ вопроса: тот же, что у кэша решения в ask.ts. */
export function normalizeKey(text: string): string {
  return text.toLowerCase().replaceAll('ё', 'е').trim()
}

// ---------- Кэш и доступность ----------

const cache = new Map<string, MorphInfo | null>()
let probedAt = 0
let serviceUp = false

/** Кэш разборов не растёт бесконечно: до 20 000 вопросов. */
function cachePut(key: string, info: MorphInfo | null): void {
  if (cache.size >= SERVICES.morphCacheMax) {
    const oldest = cache.keys().next().value
    if (oldest != null) {
      cache.delete(oldest)
    }
  }
  cache.set(key, info)
}

function cacheGet(key: string): MorphInfo | null | undefined {
  const hit = cache.get(key)
  if (hit === undefined) {
    return undefined
  }
  // LRU: свежий запрос переносится в конец карты.
  cache.delete(key)
  cache.set(key, hit)
  return hit
}

/** Фетч внедряется зависимостями: тесты идут без сети. */
let fetchImpl: typeof fetch = (input, init) => fetch(input, init)

/** Подмена фетча в тестах; null — вернуть глобальный. */
export function setMorphFetch(impl: typeof fetch | null): void {
  fetchImpl = impl ?? ((input, init) => fetch(input, init))
}

function timeoutSignal(ms: number): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  return { signal: controller.signal, done: () => clearTimeout(timer) }
}

export { timeoutSignal }

/** Проба доступности с кэшем на 30 секунд: /health решает всё сразу. */
async function probe(): Promise<boolean> {
  const now = Date.now()
  if (now - probedAt < SERVICES.probeCooldownMs) {
    return serviceUp
  }
  probedAt = now
  const t = timeoutSignal(SERVICES.healthTimeoutMs)
  try {
    const response = await fetchImpl(`${SERVICES.sidecar}/health`, {
      signal: t.signal,
    })
    const body = (await response.json()) as { morph?: boolean }
    serviceUp = response.ok && body.morph === true
  } catch {
    serviceUp = false
  } finally {
    t.done()
  }
  return serviceUp
}

// ---------- Клиент /analyze ----------

interface AnalyzeToken {
  token: string
  lemma: string
  pos: string
  tags: MorphTags
  score: number
  alt?: Array<{ lemma: string; pos: string; tags: MorphTags; score: number }>
}

function toParse(raw: AnalyzeToken): MorphParse {
  return {
    token: raw.token.toLowerCase(),
    lemma: raw.lemma.toLowerCase(),
    pos: raw.pos,
    tags: raw.tags,
    score: raw.score,
    alt: raw.alt ?? [],
  }
}

async function analyzeTexts(texts: string[]): Promise<MorphInfo[] | null> {
  // Пакет растягивает таймаут пропорционально размеру (один текст — 150 мс).
  const budget = SERVICES.morphTimeoutMs * Math.max(1, Math.ceil(texts.length / 64))
  const t = timeoutSignal(budget)
  try {
    const response = await fetchImpl(`${SERVICES.sidecar}/analyze`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ texts }),
      signal: t.signal,
    })
    if (!response.ok) {
      return null
    }
    const body = (await response.json()) as { results?: AnalyzeToken[][] }
    if (body.results == null) {
      return null
    }
    return body.results.map((tokens) => {
      const byWord = new Map<string, MorphParse>()
      for (const raw of tokens) {
        const parse = toParse(raw)
        // Порядок сохраняем: первый разбор — словарный, лучший.
        if (!byWord.has(parse.token)) {
          byWord.set(parse.token, parse)
        }
      }
      return { byWord }
    })
  } catch {
    return null
  } finally {
    t.done()
  }
}

/**
 * Примох одного вопроса: разбор попадает в LRU-кэш, `decide` читает его
 * синхронно. Сервис недоступен — null и кэш-пусто, вопрос идёт как раньше.
 */
export async function primeMorphology(question: string): Promise<void> {
  const key = normalizeKey(question)
  if (cacheGet(key) !== undefined) {
    return
  }
  if (!(await probe())) {
    return
  }
  const infos = await analyzeTexts([question])
  if (infos == null || infos[0] == null) {
    serviceUp = false
    probedAt = Date.now()
    return
  }
  cachePut(key, infos[0])
}

/** Пакетный примох для тренировки: один /analyze на группу вопросов. */
export async function primeMorphologyBatch(questions: string[]): Promise<void> {
  const pending: string[] = []
  for (const question of questions) {
    if (cacheGet(normalizeKey(question)) === undefined) {
      pending.push(question)
    }
  }
  if (pending.length === 0 || !(await probe())) {
    return
  }
  const chunkSize = 256
  for (let i = 0; i < pending.length; i += chunkSize) {
    const chunk = pending.slice(i, i + chunkSize)
    const infos = await analyzeTexts(chunk)
    if (infos == null) {
      serviceUp = false
      probedAt = Date.now()
      return
    }
    chunk.forEach((question, index) => {
      cachePut(normalizeKey(question), infos[index] ?? null)
    })
  }
}

/** Разборы вопроса синхронно: null — морфологии нет (примох не делался). */
export function morphOf(questionText: string): MorphInfo | null {
  const key = normalizeKey(questionText)
  // Фейк тестов — раньше кэша: разбор без сети.
  const fake = fakes.get(key)
  if (fake != null) {
    return fake
  }
  const hit = cache.get(key)
  return hit === undefined ? null : hit
}

// ---------- Фейк для тестов ----------

const fakes = new Map<string, MorphInfo>()

/** Подмена анализатора в тестах: разборы по ключу вопроса, без сети. */
export function installMorphFake(question: string, parses: MorphParse[] | null): void {
  if (parses == null) {
    fakes.delete(normalizeKey(question))
    return
  }
  const byWord = new Map<string, MorphParse>()
  for (const parse of parses) {
    if (!byWord.has(parse.token.toLowerCase())) {
      byWord.set(parse.token.toLowerCase(), parse)
    }
  }
  fakes.set(normalizeKey(question), { byWord })
}

export function resetMorphology(): void {
  cache.clear()
  fakes.clear()
  probedAt = 0
  serviceUp = false
}

// ---------- Синхронные обращения решателя ----------

/** Разбор слова вопроса; null — морфологии для этого вопроса нет. */
export function morphParseOf(morph: MorphInfo | null, word: string): MorphParse | null {
  if (morph == null) {
    return null
  }
  const direct = morph.byWord.get(word.toLowerCase())
  if (direct != null) {
    return direct
  }
  // «сегодня» после WORD_FIXES и прочие расхождения: поиск по началу.
  for (const [key, parse] of morph.byWord) {
    if (key.startsWith(word.toLowerCase()) || word.toLowerCase().startsWith(key)) {
      return parse
    }
  }
  return null
}

/** Слово — глагол по словарю? true/false; null — морфологии нет. */
export function isVerbMorph(morph: MorphInfo | null, word: string): boolean | null {
  const parse = morphParseOf(morph, word)
  if (parse == null) {
    return null
  }
  if (VERB_POS.has(parse.pos)) {
    return true
  }
  // Омонимия: глагольный альтернативный разбор не спасает, словарный главнее,
  // но чисто глагольных омонимий («лило» NOUN/VERB) учитываем вторым разбором.
  if (parse.pos === 'NOUN' || parse.pos === 'ADJF') {
    return false
  }
  return parse.alt.some((variant) => VERB_POS.has(variant.pos)) ? null : VERB_POS.has(parse.pos)
}

/** Лемма слова вопроса; null — морфологии нет. */
export function lemmaOf(morph: MorphInfo | null, word: string): string | null {
  const parse = morphParseOf(morph, word)
  return parse == null ? null : parse.lemma
}

/** Падеж существительного; null — морфологии нет или слово не существительное. */
export function nounCaseOf(morph: MorphInfo | null, word: string): string | null {
  const parse = morphParseOf(morph, word)
  if (parse == null || parse.pos !== 'NOUN') {
    return null
  }
  return parse.tags.case ?? null
}

/** Часть речи слова; null — морфологии нет. */
export function posOf(morph: MorphInfo | null, word: string): string | null {
  const parse = morphParseOf(morph, word)
  return parse == null ? null : parse.pos
}
