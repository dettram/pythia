/**
 * Контракт BI-ядра Pythia (ADR-021, B0): декларативный реестр метрик и
 * измерений (metrics-as-code), рамка запроса, ответ с provenance и шов
 * read-only источника. Только типы — без импортов доменов.
 */

export type BiSourceKind = 'csv' | 'sqlite' | 'rest'

/** Тип колонки источника: text/date — TEXT, integer — INTEGER, real — REAL. */
export type BiColumnType = 'text' | 'date' | 'integer' | 'real'

export interface BiSourceDefinition {
  id: string
  label: string
  kind: BiSourceKind
  /** Путь к файлу относительно каталога реестра (или абсолютный). Для rest — файл кэша SQLite. */
  path: string
  /** Для kind = rest: URL JSON-источника (материализуется в кэш SQLite командой bi:sync). */
  url?: string
  /** Для rest: путь к массиву в JSON-ответе, например «data» или «result.results». */
  dataPath?: string
  /** Для rest: сопоставление колонка реестра → поле JSON-объекта (если имена различаются). */
  fieldMap?: Record<string, string>
  /** Имя таблицы: для sqlite/cache — существующая таблица, для csv — имя загружаемой таблицы. */
  table: string
  /** Колонка времени (YYYY-MM-DD или ISO-дата-время); по ней считаются периоды. */
  timeColumn: string
  /** Разрешённые колонки и их типы; всё, на что ссылаются метрики, обязано быть здесь. */
  columns: Record<string, BiColumnType>
  /** Русские подписи колонок для drill-down и SQL-консоли (id → подпись). */
  columnLabels?: Record<string, string>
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

export interface BiMetricHistoryEntry {
  version: number
  date: string
  note: string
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
  /** Необязательная цель показателя для карточек metrics store (B1). */
  goal?: BiGoal
  /** Признак проверенного владельцем показателя — для каталога. */
  certified?: boolean
  /** История версий показателя: что изменилось и когда. */
  history?: BiMetricHistoryEntry[]
}

/** Роли BI-контура (B2). */
export type BiRole = 'owner' | 'analyst' | 'viewer'

export interface BiGoal {
  target: number
  /** Куда стремимся: рост (больше — лучше) или снижение (меньше — лучше). */
  direction: 'up' | 'down'
}

/** Строковая политика доступа: роль видит только строки, где измерение в values. */
export interface BiRowPolicy {
  id: string
  dimension: string
  values: string[]
  /** Роли, к которым применяется политика; нет — политика не активна. */
  roles: BiRole[]
}

/** Колоночная политика: роль не видит колонку (в drill-down, SQL и метриках с ней). */
export interface BiColumnPolicy {
  id: string
  column: string
  roles: BiRole[]
}

export interface BiPolicies {
  rowPolicies?: BiRowPolicy[]
  hiddenColumns?: BiColumnPolicy[]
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
  /** Политики безопасности B2: row-level и column-level по ролям. */
  policies?: BiPolicies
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

// ---------- B1/B2: участники, дашборды, drill-down, SQL, аудит ----------

export interface BiActor {
  id: string
  login: string
  name: string
  role: BiRole
  workspaceId: string
}

export interface BiAuthUser {
  id: string
  workspaceId: string
  login: string
  name: string
  role: BiRole
}

export interface BiWorkspaceRecord {
  id: string
  name: string
  createdAt: string
}

export interface BiUserRecord extends BiAuthUser {
  createdAt: string
}

export interface BiAuditRecord {
  id: number
  createdAt: string
  workspaceId: string | null
  userId: string | null
  login: string | null
  role: string | null
  action: string
  metric: string | null
  question: string | null
  sql: string | null
  status: string | null
  rowCount: number | null
  ms: number | null
  detail: string | null
}

export type BiWidgetKind = 'kpi' | 'bar' | 'line' | 'pie' | 'table'
export type BiWidgetSize = 'half' | 'full'

export interface BiWidgetDefinition {
  id: string
  title: string
  kind: BiWidgetKind
  query: BiQueryInput
  size: BiWidgetSize
}

export interface BiDashboardDefinition {
  id: string
  workspaceId: string
  title: string
  description: string | null
  filters: BiFilterInput[]
  widgets: BiWidgetDefinition[]
  createdAt: string
  updatedAt: string
  createdBy: string | null
}

export interface BiAlertRuleInput {
  metric: string
  thresholdPct: number
  enabled: boolean
}

export interface BiAlertRule {
  id: string
  workspaceId: string
  metric: string
  thresholdPct: number
  enabled: boolean
  createdAt: string
  updatedAt: string
}

export interface BiAlertStatus {
  rule: BiAlertRule
  label: string
  progressPct: number | null
  triggered: boolean
}

export interface BiAlertDigest {
  text: string
  triggeredCount: number
  checkedAt: string
  items: BiAlertStatus[]
}

export interface BiAlertDelivery {
  id: string
  workspaceId: string
  channel: string
  status: string
  detail: string | null
  triggeredCount: number
  createdAt: string
}

export interface BiAlertDeliveryInput {
  channel: string
  status: string
  detail: string | null
  triggeredCount: number
}

export interface BiDrillColumn {
  id: string
  label: string
}

export interface BiDrillResult {
  status: 'answer' | 'unknown'
  columns: BiDrillColumn[]
  rows: string[][]
  total: number
  truncated: boolean
  reason?: string | null
  provenance: BiProvenance
  meta: string
}

export interface BiSqlResult {
  status: 'answer' | 'unknown'
  columns: string[]
  rows: string[][]
  rowCount: number
  truncated: boolean
  reason?: string | null
  ms: number
  sql: string
}

export interface BiPulseCard {
  metric: string
  label: string
  value: string | null
  rawValue: number | null
  unit: string | null
  changePct: number | null
  direction: 'up' | 'down' | 'flat' | null
  summary: string
  periodLabel: string
  goal: BiGoal | null
  goalProgressPct: number | null
  status: 'answer' | 'unknown'
  reason: string | null
}
