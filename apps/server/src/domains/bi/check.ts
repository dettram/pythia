/**
 * Проверка BI-реестра перед подключением (onboarding): валидатор metrics-as-code,
 * доступность read-only источников (REST-кэш может быть ещё не синхронизирован —
 * это предупреждение) и прогон вопросов из файла с ожидаемым исходом.
 * Используется CLI `pnpm bi:check` и тестами; не пишет в источники.
 */

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { openBiSource } from './connectors.js'
import { BiService, type BiServiceOptions } from './service.js'

export interface BiCheckQuestion {
  question: string
  /** Ожидаемый исход: answer (по умолчанию) или refuse. */
  expect?: 'answer' | 'refuse'
}

export interface BiCheckQuestionResult {
  question: string
  expect: 'answer' | 'refuse'
  actual: 'answer' | 'refuse'
  ok: boolean
  value: string | null
  reason: string | null
}

export interface BiCheckSourceResult {
  id: string
  label: string
  kind: string
  status: 'ok' | 'unavailable'
  message: string | null
}

export interface BiCheckResult {
  ok: boolean
  name: string | null
  version: number | null
  metrics: number
  dimensions: number
  sources: BiCheckSourceResult[]
  questions: BiCheckQuestionResult[]
  errors: string[]
}

export interface BiCheckOptions extends BiServiceOptions {
  questions?: BiCheckQuestion[]
}

function readQuestions(filePath: string): BiCheckQuestion[] {
  if (!existsSync(filePath)) {
    throw new Error(`Файл вопросов не найден: ${filePath}`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8')) as unknown
  } catch {
    throw new Error('Файл вопросов должен быть корректным JSON')
  }
  if (!Array.isArray(parsed)) {
    throw new Error(
      'Файл вопросов должен быть массивом { "question": "…", "expect": "answer" | "refuse" }',
    )
  }
  return parsed.map((item, index) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new Error(`Вопрос ${index + 1}: ожидается объект с полем question`)
    }
    const record = item as Record<string, unknown>
    if (typeof record.question !== 'string' || record.question.trim().length === 0) {
      throw new Error(`Вопрос ${index + 1}: поле question должно быть непустой строкой`)
    }
    const expectRaw = record.expect ?? 'answer'
    if (expectRaw !== 'answer' && expectRaw !== 'refuse') {
      throw new Error(`Вопрос ${index + 1}: expect должно быть answer или refuse`)
    }
    return { question: record.question.trim(), expect: expectRaw }
  })
}

export { readQuestions }

/** Загружает вопросы из JSON-файла, путь относительно cwd или INIT_CWD (как у реестра). */
export function loadCheckQuestions(filePath: string): BiCheckQuestion[] {
  let resolved = resolve(filePath)
  const initCwd = process.env.INIT_CWD
  if (initCwd != null && initCwd.length > 0 && !filePath.match(/^[A-Za-z]:|^\//)) {
    const fromInit = resolve(initCwd, filePath)
    if (existsSync(fromInit) || !existsSync(resolved)) {
      resolved = fromInit
    }
  }
  return readQuestions(resolved)
}

/**
 * Проверяет реестр и источники, прогоняет вопросы (если заданы).
 * Ошибка загрузки реестра возвращается в `errors` (ok=false), не бросается.
 */
export function checkBiRegistry(options: BiCheckOptions = {}): BiCheckResult {
  let service: BiService
  try {
    service = new BiService(options)
  } catch (error) {
    return {
      ok: false,
      name: null,
      version: null,
      metrics: 0,
      dimensions: 0,
      sources: [],
      questions: [],
      errors: [error instanceof Error ? error.message : String(error)],
    }
  }

  const errors: string[] = []
  const definition = service.definition
  const sources: BiCheckSourceResult[] = definition.sources.map((sourceDef) => {
    try {
      const handle = openBiSource(sourceDef, { baseDir: service.loaded.baseDir })
      handle.close()
      return {
        id: sourceDef.id,
        label: sourceDef.label,
        kind: sourceDef.kind,
        status: 'ok',
        message: null,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (sourceDef.kind !== 'rest') {
        errors.push(`источник «${sourceDef.label}»: ${message}`)
      }
      return {
        id: sourceDef.id,
        label: sourceDef.label,
        kind: sourceDef.kind,
        status: 'unavailable',
        message,
      }
    }
  })

  const questions: BiCheckQuestionResult[] = (options.questions ?? []).map((item) => {
    const expect = item.expect ?? 'answer'
    const asking = service.ask(item.question)
    const ok = asking.outcome === expect
    return {
      question: item.question,
      expect,
      actual: asking.outcome,
      ok,
      value: asking.answer?.value ?? null,
      reason: asking.reason,
    }
  })

  const sourcesOk = sources.every((source) => source.status === 'ok' || source.kind === 'rest')
  const questionsOk = questions.every((question) => question.ok)
  const result: BiCheckResult = {
    ok: errors.length === 0 && sourcesOk && questionsOk,
    name: definition.name,
    version: definition.version,
    metrics: definition.metrics.length,
    dimensions: definition.dimensions.length,
    sources,
    questions,
    errors,
  }
  service.close()
  return result
}
