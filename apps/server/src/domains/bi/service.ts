/**
 * BI-сервис B0: загрузка реестра metrics-as-code (JSON клиента или демо-набор),
 * ленивое открытие read-only источников, компиляция/исполнение запросов и
 * вопрос словами. Схема GraphQL и CLI работают только через этот фасад.
 */

import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { DB_PATH } from '../../db.js'
import { parseBiQuestion } from './ask.js'
import { openBiSource } from './connectors.js'
import { ensureDemoSalesDatabase, demoBiRegistry, DEMO_SALES_FILE } from './demo.js'
import { answerBiFrame } from './engine.js'
import { resolveBiFrame } from './compiler.js'
import { parseBiRegistryJson, validateBiDefinition } from './registry.js'
import type {
  BiAnswer,
  BiAsking,
  BiDefinition,
  BiFrame,
  BiMetricDefinition,
  BiPeriodInput,
  BiQueryInput,
  BiSourceHandle,
  LoadedBiRegistry,
} from './types.js'

export interface BiServiceOptions {
  /** Путь к JSON-реестру клиента; нет — встроенный демо-набор. */
  registryPath?: string | null
  /** Каталог для демо-файла или относительных путей реестра. */
  baseDir?: string
  /** Часы сервиса (для тестов и замороженных прогонов). */
  nowMs?: () => number
}

const PERIOD_KIND_GRAPHQL: Record<BiPeriodInput['kind'], string> = {
  today: 'TODAY',
  yesterday: 'YESTERDAY',
  lastDays: 'LAST_DAYS',
  month: 'MONTH',
  year: 'YEAR',
}

function clonePeriod(period: BiPeriodInput): BiPeriodInput {
  return {
    kind: period.kind,
    ...(period.days == null ? {} : { days: period.days }),
    ...(period.year == null ? {} : { year: period.year }),
    ...(period.month == null ? {} : { month: period.month }),
  }
}

function unknownAnswer(
  definition: BiDefinition,
  metric: BiMetricDefinition | undefined,
  reason: string,
  sql = '',
): BiAnswer {
  return {
    status: 'unknown',
    value: undefined,
    rawValue: null,
    unit: metric?.unit ?? null,
    label: metric?.label ?? 'BI-запрос',
    detail: '',
    meta: `${definition.name} · BI-реестр v${definition.version}`,
    reason,
    items: [],
    provenance: {
      sql,
      params: [],
      lineage: metric == null ? [] : [`реестр v${definition.version}`, `метрика ${metric.id}`],
      freshness: metric?.freshness ?? null,
      owner: metric?.owner ?? '—',
    },
  }
}

/** Каталог в форме GraphQL-полей (резолвер и CLI). */
export function biCatalogGraphQL(definition: BiDefinition): {
  version: number
  name: string
  description: string | null
  sources: Array<{
    id: string
    label: string
    kind: string
    table: string
    timeColumn: string
    freshness: string | null
  }>
  metrics: Array<{
    id: string
    label: string
    description: string
    owner: string
    unit: string | null
    source: string
    version: number
    synonyms: string[]
    defaultPeriod: {
      kind: string
      days: number | null
      year: number | null
      month: number | null
    }
    dimensions: string[]
    freshness: string | null
  }>
  dimensions: Array<{
    id: string
    label: string
    source: string
    synonyms: string[]
    values: Array<{ value: string; label: string; synonyms: string[] }>
  }>
} {
  return {
    version: definition.version,
    name: definition.name,
    description: definition.description ?? null,
    sources: definition.sources.map((source) => ({
      id: source.id,
      label: source.label,
      kind: source.kind,
      table: source.table,
      timeColumn: source.timeColumn,
      freshness: source.freshness ?? null,
    })),
    metrics: definition.metrics.map((metric) => ({
      id: metric.id,
      label: metric.label,
      description: metric.description,
      owner: metric.owner,
      unit: metric.unit ?? null,
      source: metric.source,
      version: metric.version,
      synonyms: [...metric.synonyms],
      defaultPeriod: {
        kind: PERIOD_KIND_GRAPHQL[metric.defaultPeriod.kind],
        days: metric.defaultPeriod.days ?? null,
        year: metric.defaultPeriod.year ?? null,
        month: metric.defaultPeriod.month ?? null,
      },
      dimensions: [...metric.dimensions],
      freshness: metric.freshness ?? null,
    })),
    dimensions: definition.dimensions.map((dimension) => ({
      id: dimension.id,
      label: dimension.label,
      source: dimension.source,
      synonyms: [...(dimension.synonyms ?? [])],
      values: dimension.values.map((entry) => ({
        value: entry.value,
        label: entry.label,
        synonyms: [...(entry.synonyms ?? [])],
      })),
    })),
  }
}

export class BiService {
  readonly loaded: LoadedBiRegistry
  private readonly nowMs: () => number
  private readonly sources = new Map<string, BiSourceHandle>()

  constructor(options: BiServiceOptions = {}) {
    this.nowMs = options.nowMs ?? (() => Date.now())
    const registryPath = options.registryPath ?? process.env.BI_REGISTRY_PATH ?? null
    if (registryPath != null && registryPath.length > 0) {
      const file = resolve(registryPath)
      const text = readFileSync(file, 'utf8')
      this.loaded = parseBiRegistryJson(text, options.baseDir ?? dirname(file))
    } else {
      const baseDir = resolve(options.baseDir ?? dirname(DB_PATH))
      mkdirSync(baseDir, { recursive: true })
      ensureDemoSalesDatabase(resolve(baseDir, DEMO_SALES_FILE), this.nowMs())
      this.loaded = validateBiDefinition(demoBiRegistry(DEMO_SALES_FILE), baseDir)
    }
  }

  get definition(): BiDefinition {
    return this.loaded.definition
  }

  catalog(): ReturnType<typeof biCatalogGraphQL> {
    return biCatalogGraphQL(this.definition)
  }

  private sourceFor(sourceId: string): BiSourceHandle {
    const existing = this.sources.get(sourceId)
    if (existing != null) {
      return existing
    }
    const definition = this.definition.sources.find((source) => source.id === sourceId)
    if (definition == null) {
      throw new Error(`источник «${sourceId}» не найден в реестре`)
    }
    const handle = openBiSource(definition, { baseDir: this.loaded.baseDir })
    this.sources.set(sourceId, handle)
    return handle
  }

  private evaluate(input: BiQueryInput): { answer: BiAnswer; frame: BiFrame | null } {
    const definition = this.definition
    const now = this.nowMs()
    const resolved = resolveBiFrame(definition, input, now)
    if ('error' in resolved) {
      return {
        answer: unknownAnswer(definition, undefined, resolved.error),
        frame: null,
      }
    }
    const metric = definition.metrics.find((entry) => entry.id === resolved.frame.metric)
    try {
      const source = this.sourceFor(metric!.source)
      const answer = answerBiFrame(definition, resolved.frame, source, {
        nowMs: now,
        limit: input.limit ?? 5,
        order: input.order ?? 'desc',
      })
      return { answer, frame: resolved.frame }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return {
        answer: unknownAnswer(definition, metric, `не удалось выполнить запрос: ${message}`),
        frame: resolved.frame,
      }
    }
  }

  query(input: BiQueryInput): BiAnswer {
    return this.evaluate(input).answer
  }

  ask(question: string): BiAsking {
    const definition = this.definition
    const now = this.nowMs()
    const parsed = parseBiQuestion(definition, question, now)
    if ('error' in parsed) {
      return {
        outcome: 'refuse',
        understood: [],
        answer: null,
        reason: parsed.error,
        frame: null,
      }
    }
    const { answer, frame } = this.evaluate(parsed.input)
    if (answer.status === 'answer') {
      return {
        outcome: 'answer',
        understood: parsed.understood,
        answer,
        reason: null,
        frame,
      }
    }
    return {
      outcome: 'refuse',
      understood: parsed.understood,
      answer: null,
      reason: answer.reason ?? 'ответа на вопрос в данных нет',
      frame,
    }
  }

  close(): void {
    for (const source of this.sources.values()) {
      try {
        source.close()
      } catch {
        // Закрытие источника не должно ронять сервер.
      }
    }
    this.sources.clear()
  }
}

let shared: BiService | null = null

/** Один BI-сервис на процесс (лениво; реестр задаётся BI_REGISTRY_PATH). */
export function getBiService(): BiService {
  shared ??= new BiService()
  return shared
}

/** Сброс синглтона для тестов/перечитывания реестра. */
export function resetBiService(): void {
  shared?.close()
  shared = null
}

export function periodForGraphQL(period: BiPeriodInput): {
  kind: string
  days: number | null
  year: number | null
  month: number | null
} {
  const copy = clonePeriod(period)
  return {
    kind: PERIOD_KIND_GRAPHQL[copy.kind],
    days: copy.days ?? null,
    year: copy.year ?? null,
    month: copy.month ?? null,
  }
}
