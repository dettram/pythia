/**
 * Контракт BI-ядра Pythia (ADR-021, B0): декларативный реестр метрик и
 * измерений (metrics-as-code), рамка запроса, ответ с provenance и шов
 * read-only источника. Только типы — без импортов доменов.
 */

export type BiSourceKind = 'csv' | 'sqlite'

/** Тип колонки источника: text/date — TEXT, integer — INTEGER, real — REAL. */
export type BiColumnType = 'text' | 'date' | 'integer' | 'real'

export interface BiSourceDefinition {
  id: string
  label: string
  kind: BiSourceKind
  /** Путь к файлу относительно каталога реестра (или абсолютный — решает загрузчик). */
  path: string
  /** Имя таблицы: для sqlite — существующая таблица, для csv — имя загружаемой таблицы. */
  table: string
  /** Колонка времени (YYYY-MM-DD или ISO-дата-время); по ней считаются периоды. */
  timeColumn: string
  /** Разрешённые колонки и их типы; всё, на что ссылаются метрики, обязано быть здесь. */
  columns: Record<string, BiColumnType>
  /** Ожидание свежести для пояснения и метаданных (например, «ежедневно до 06:00»). */
  freshness?: string
}

export interface BiDimensionValueDefinition {
  value: string
  label: string
  synonyms?: string[]
}

export interface BiDimensionDefinition {
  id: string
  /** Источник, к таблице которого относится измерение. */
  source: string
  label: string
  column: string
  synonyms?: string[]
  values: BiDimensionValueDefinition[]
}

export type BiSimpleAggregateOp = 'sum' | 'avg' | 'min' | 'max' | 'count' | 'countDistinct'

export interface BiAggregateSpec {
  op: BiSimpleAggregateOp
  /** Колонка; для count(*) не задаётся. */
  column?: string
}

export interface BiRatioSpec {
  numerator: BiAggregateSpec
  denominator: BiAggregateSpec
  /** Множитель результата (100 — проценты). */
  scale?: number
}

export interface BiMetricDefinition {
  id: string
  label: string
  description: string
  /** Владелец показателя (подразделение/роль) — часть контракта качества. */
  owner: string
  source: string
  unit?: string
  /** Слова и основы для распознавания вопроса (например, «выручк», «оборот»). */
  synonyms: string[]
  /** Простой агрегат ИЛИ ratio; ровно одно из полей задано. */
  aggregate?: BiAggregateSpec
  ratio?: BiRatioSpec
  defaultPeriod: BiPeriodInput
  /** Разрешённые измерения запроса (id из реестра, тот же источник). */
  dimensions: string[]
  version: number
  freshness?: string
}

export type BiPeriodKind = 'today' | 'yesterday' | 'lastDays' | 'month' | 'year'

export interface BiPeriodInput {
  kind: BiPeriodKind
  days?: number | null
  year?: number | null
  month?: number | null
}

export interface BiDefinition {
  version: number
  name: string
  description?: string
  sources: BiSourceDefinition[]
  dimensions: BiDimensionDefinition[]
  metrics: BiMetricDefinition[]
}

/** Нормализованная рамка BI-запроса (после проверки реестра и подстановки умолчаний). */
export interface BiFrame {
  metric: string
  period: BiPeriodInput
  filters: BiAppliedFilter[]
  /** Измерение для ранжирования/среза; null — одно число по всем строкам. */
  groupBy: string | null
  action: BiAction
}

export type BiAction = 'value' | 'change'
export type BiRankOrder = 'desc' | 'asc'

/** Вход структурного запроса (biQuery). */
export interface BiQueryInput {
  metric: string
  period?: BiPeriodInput | null
  filters?: BiFilterInput[] | null
  groupBy?: string | null
  limit?: number | null
  action?: BiAction | null
  order?: BiRankOrder | null
}

export interface BiFilterInput {
  dimension: string
  values: string[]
}

export interface BiAppliedFilter {
  dimension: string
  values: string[]
}

export interface BiSourceHandle {
  readonly definition: BiSourceDefinition
  /** SELECT по параметризованному SQL; только чтение. */
  all<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: readonly unknown[],
  ): T[]
  get<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: readonly unknown[],
  ): T | undefined
  /** Границы дат источника (YYYY-MM-DD) или null, если данных нет. */
  bounds(): { min: string; max: string } | null
  close(): void
}

export interface BiAnswerItem {
  label: string
  value: string
  rawValue: number
}

export interface BiProvenance {
  /** Итоговый SQL (с ?-плейсхолдерами); для change — два запроса через «; ». */
  sql: string
  /** Значения bind-параметров в порядке плейсхолдеров (строки для передачи в GraphQL). */
  params: string[]
  /** Цепочка происхождения: реестр → источник → таблица → метрика. */
  lineage: string[]
  freshness: string | null
  owner: string
}

export interface BiAnswer {
  status: 'answer' | 'unknown'
  /** Форматированное значение для карточки (при groupBy — лучшее значение или пусто). */
  value?: string
  rawValue?: number | null
  unit?: string | null
  label: string
  detail: string
  meta: string
  reason?: string | null
  items: BiAnswerItem[]
  provenance: BiProvenance
}

export interface BiAsking {
  outcome: 'answer' | 'refuse'
  understood: string[]
  answer: BiAnswer | null
  reason: string | null
  frame: BiFrame | null
}

/** Загруженный реестр вместе с каталогом его файлов. */
export interface LoadedBiRegistry {
  definition: BiDefinition
  /** Каталог, относительно которого разрешаются пути источников. */
  baseDir: string
}
