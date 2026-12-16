/**
 * Звено 2 ADR-012 — смысловая близость: векторные представления предложений
 * (intfloat/multilingual-e5-base, MIT) из того же sidecar-сервиса на
 * 127.0.0.1:4010. Необъяснённые словарём слова вопроса сравниваются по
 * косинусу с описаниями-вариантами показателей; свидетельство добавляется
 * уровнем к существующим и подчиняется воротам — это не замена ворот.
 *
 * Описания векторизуются один раз как `passage` и кэшируются на диске
 * (apps/server/data/femida-embeddings-<модель>.json, ключ — хеш текста;
 * папка в gitignore). Абсолютные косинусы e5 высоки (0,8+ у чужих пар) —
 * свидетельство засчитывается только с запасом первого над вторым.
 * Векторизатор внедряется зависимостью — тесты идут с фейками, без сети.
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { metricCatalog } from '../catalog.js'
import { SEMANTIC, SERVICES } from './params.js'
import { timeoutSignal } from './morph.js'

/** Смысловое свидетельство: лучший показатель, его отрыв и уровень. */
export interface SemanticEvidence {
  metricId: string
  /** Косинус лучшего текста вопроса с описанием победителя. */
  cos: number
  /** Запас над вторым показателем. */
  margin: number
  /** 1 — сильное, 2 — среднее (только без словарных свидетельств), 0 — нет. */
  level: 0 | 1 | 2
  /** Слова вопроса, голосовавшие за победителя (объясняются сильным уровнем). */
  words: string[]
}

// ---------- Описания-варианты как passage ----------

export interface Passage {
  metricId: string
  text: string
  vector: number[]
}

/** Тексты описаний: подпись + фразы описания-варианта (по запятой и двоеточию). */
export function passageTexts(): Array<{ metricId: string; text: string }> {
  const texts: Array<{ metricId: string; text: string }> = []
  for (const descriptor of metricCatalog) {
    texts.push({ metricId: descriptor.id, text: descriptor.label })
    for (const phrase of descriptor.about.split(/[,;:]/)) {
      const clean = phrase.trim()
      if (clean.length >= 3) {
        texts.push({ metricId: descriptor.id, text: clean })
      }
    }
  }
  return texts
}

// ---------- Клиент /embed ----------

type EmbedResult = { model: string; vectors: number[][] } | null
type EmbedFn = (texts: string[], role: 'query' | 'passage') => Promise<EmbedResult>

let embedImpl: EmbedFn | null = null

async function serviceEmbed(texts: string[], role: 'query' | 'passage'): Promise<EmbedResult> {
  const t = timeoutSignal(SERVICES.embedTimeoutMs)
  try {
    const response = await fetch(`${SERVICES.sidecar}/embed`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ texts, role }),
      signal: t.signal,
    })
    if (!response.ok) {
      return null
    }
    const body = (await response.json()) as { model?: string; vectors?: number[][] }
    if (body.vectors == null) {
      return null
    }
    return { model: body.model ?? 'intfloat/multilingual-e5-base', vectors: body.vectors }
  } catch {
    return null
  } finally {
    t.done()
  }
}

/** Подмена векторизатора в тестах; null — вернуть сетевой клиент. */
export function injectEmbedder(impl: EmbedFn | null): void {
  embedImpl = impl
}

async function embed(
  texts: string[],
  role: 'query' | 'passage',
): Promise<{ model: string; vectors: number[][] } | null> {
  if (embedImpl != null) {
    return embedImpl(texts, role)
  }
  return serviceEmbed(texts, role)
}

// ---------- Дисковый кэш passage-векторов ----------

interface DiskCache {
  model: string
  entries: Record<string, number[]>
}

let diskCache: DiskCache | null = null
let diskModel = ''

export const textHash = (text: string): string =>
  createHash('sha256').update(text).digest('hex').slice(0, 24)

const dataDir = new URL('../../../../data/', import.meta.url)

function diskFile(model: string): string {
  const safe = model.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()
  return fileURLToPath(new URL(`femida-embeddings-${safe}.json`, dataDir))
}

function loadDisk(model: string): DiskCache {
  // Тестовый режим (фейк-векторизатор): дисковый кэш не читается и не пишется.
  if (embedImpl != null) {
    diskModel = model
    diskCache = { model, entries: {} }
    return diskCache
  }
  if (diskCache != null && diskModel === model) {
    return diskCache
  }
  diskModel = model
  const path = diskFile(model)
  try {
    if (existsSync(path)) {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as DiskCache
      if (parsed.model === model && parsed.entries != null) {
        diskCache = parsed
        return diskCache
      }
    }
  } catch {
    // Битый кэш — пересобираем и перезаписываем.
  }
  diskCache = { model, entries: {} }
  return diskCache
}

function saveDisk(cache: DiskCache): void {
  // Тестовый режим: фейковые векторы на диск не попадают.
  if (embedImpl != null) {
    return
  }
  try {
    mkdirSync(dataDir, { recursive: true })
    writeFileSync(diskFile(cache.model), JSON.stringify(cache))
  } catch {
    // Диск может быть недоступен — кэш просто не сохранится.
  }
}

// ---------- Passage-векторы каталога ----------

let passages: Passage[] | null = null

/** Нормированные вектора: косинус — скалярное произведение. */
const dot = (left: number[], right: number[]): number => {
  let sum = 0
  const n = Math.min(left.length, right.length)
  for (let i = 0; i < n; i += 1) {
    sum += (left[i] ?? 0) * (right[i] ?? 0)
  }
  return sum
}

/**
 * Passage-векторы всех описаний: модель узнаётся из ответа сервиса, недостающие
 * тексты векторизуются батчами (≤ 64 текстов на запрос, предел sidecar) и
 * сохраняются на диск. Сервис недоступен и кэша нет — null, звено молчит.
 */
export async function ensurePassages(): Promise<Passage[] | null> {
  if (passages != null && passages.length > 0) {
    return passages
  }
  const texts = passageTexts()
  const probe = await embed(
    texts.slice(0, 1).map((item) => item.text),
    'passage',
  )
  if (probe == null || probe.vectors.length !== 1) {
    return null
  }
  const disk = loadDisk(probe.model)
  // Пробный текст уже векторизован — в недостающие не попадает.
  const first = texts[0]
  if (first != null && probe.vectors[0] != null) {
    const hash = textHash(first.text)
    if (disk.entries[hash] == null) {
      disk.entries[hash] = probe.vectors[0]
    }
  }
  const missing: Array<{ metricId: string; text: string }> = []
  for (const item of texts) {
    if (disk.entries[textHash(item.text)] == null) {
      missing.push(item)
    }
  }
  const chunkSize = 64
  for (let i = 0; i < missing.length; i += chunkSize) {
    const chunk = missing.slice(i, i + chunkSize)
    const result = await embed(
      chunk.map((item) => item.text),
      'passage',
    )
    if (result == null || result.vectors.length !== chunk.length) {
      return passages != null && passages.length > 0 ? passages : null
    }
    chunk.forEach((item, index) => {
      const vector = result.vectors[index]
      if (vector != null) {
        disk.entries[textHash(item.text)] = vector
      }
    })
  }
  if (missing.length > 0) {
    saveDisk(disk)
  }
  passages = texts.flatMap((item) => {
    const vector = disk.entries[textHash(item.text)]
    return vector == null || vector.length === 0
      ? []
      : [{ metricId: item.metricId, text: item.text, vector }]
  })
  return passages.length > 0 ? passages : null
}

// ---------- Запрос вопроса ----------

const queryCache = new Map<string, number[][]>()

async function embedQuery(texts: string[]): Promise<number[][] | null> {
  const key = texts.join('␟')
  const hit = queryCache.get(key)
  if (hit != null) {
    return hit
  }
  const result = await embed(texts, 'query')
  if (result == null || result.vectors.length !== texts.length) {
    return null
  }
  if (queryCache.size >= 2000) {
    const oldest = queryCache.keys().next().value
    if (oldest != null) {
      queryCache.delete(oldest)
    }
  }
  queryCache.set(key, result.vectors)
  return result.vectors
}

/**
 * Уровень по порогам: сильное — близость и запас; среднее — ниже и только
 * когда словарных свидетельств нет вовсе (`dictionaryEvidence` = false).
 */
export function semanticLevel(cos: number, margin: number, dictionaryEvidence: boolean): 0 | 1 | 2 {
  if (cos >= SEMANTIC.strong && margin >= SEMANTIC.strongMargin) {
    return 1
  }
  if (!dictionaryEvidence && cos >= SEMANTIC.medium && margin >= SEMANTIC.mediumMargin) {
    return 2
  }
  return 0
}

/**
 * Смысловое свидетельство по необъяснённым словам вопроса: униграммы и
 * биграммы (до 16 текстов за запрос) против описаний-вариантов. null —
 * векторы недоступны или близости с запасом нет.
 */
export async function semanticEvidenceFor(
  words: string[],
  dictionaryEvidence: boolean,
): Promise<SemanticEvidence | null> {
  if (words.length === 0) {
    return null
  }
  const all = await ensurePassages()
  if (all == null) {
    return null
  }
  const texts: string[] = [...words]
  for (let i = 0; i + 1 < words.length; i += 1) {
    const bigram = `${words[i] ?? ''} ${words[i + 1] ?? ''}`.trim()
    if (bigram.length > 0) {
      texts.push(bigram)
    }
  }
  const capped = texts.slice(0, 16)
  const vectors = await embedQuery(capped)
  if (vectors == null) {
    return null
  }
  // Лучший текст вопроса на каждый показатель, затем первый и второй показатели.
  const bestByMetric = new Map<string, number>()
  for (const passage of all) {
    for (const vector of vectors) {
      const cos = dot(vector, passage.vector)
      const current = bestByMetric.get(passage.metricId) ?? -1
      if (cos > current) {
        bestByMetric.set(passage.metricId, cos)
      }
    }
  }
  const ranked = [...bestByMetric.entries()].sort((left, right) => right[1] - left[1])
  const best = ranked[0]
  const second = ranked[1]
  if (best == null) {
    return null
  }
  const margin = second == null ? best[1] : best[1] - second[1]
  const level = semanticLevel(best[1], margin, dictionaryEvidence)
  if (level === 0) {
    return null
  }
  return { metricId: best[0], cos: best[1], margin, level, words: [...words] }
}

/** Сброс состояния звена (тесты и перекалибровка). */
export function resetSemantic(): void {
  passages = null
  diskCache = null
  diskModel = ''
  queryCache.clear()
  embedImpl = null
}
