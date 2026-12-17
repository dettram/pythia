import { gql } from 'graphql-tag'

/**
 * Схема подграфы `bi` (ADR-021, B0): каталог metrics-as-code, структурный
 * запрос `biQuery` и вопрос словами `biAsk`. Публичные `oracle*` не меняются.
 */
export const biTypeDefs = gql`
  type Query {
    "Каталог BI: источники, показатели, измерения и их версии."
    biCatalog: BiCatalog!
    "Структурный BI-запрос: показатель × период × фильтры × разрез → число или отказ."
    biQuery(input: BiQueryInput!): BiAnswer!
    "Вопрос словами по реестру BI; детерминированный разбор без LLM."
    biAsk(question: String!): BiAsking!
  }

  "Каталог BI-реестра (metrics-as-code)."
  type BiCatalog {
    version: Int!
    name: String!
    description: String
    sources: [BiSourceInfo!]!
    metrics: [BiMetricInfo!]!
    dimensions: [BiDimensionInfo!]!
  }

  "Источник BI-данных (read-only)."
  type BiSourceInfo {
    id: String!
    label: String!
    "csv | sqlite"
    kind: String!
    table: String!
    timeColumn: String!
    freshness: String
  }

  "Показатель BI-реестра."
  type BiMetricInfo {
    id: String!
    label: String!
    description: String!
    owner: String!
    unit: String
    source: String!
    version: Int!
    synonyms: [String!]!
    defaultPeriod: BiPeriod!
    "Измерения, по которым можно фильтровать и строить разрез."
    dimensions: [String!]!
    freshness: String
  }

  "Измерение BI-источника."
  type BiDimensionInfo {
    id: String!
    label: String!
    source: String!
    synonyms: [String!]!
    values: [BiDimensionValue!]!
  }

  "Значение измерения."
  type BiDimensionValue {
    value: String!
    label: String!
    synonyms: [String!]!
  }

  enum BiPeriodKind {
    TODAY
    YESTERDAY
    LAST_DAYS
    MONTH
    YEAR
  }

  "Период BI-запроса."
  input BiPeriodInput {
    kind: BiPeriodKind!
    "Для LAST_DAYS: 1..3650."
    days: Int
    "Для MONTH и YEAR."
    year: Int
    "Для MONTH: 1..12."
    month: Int
  }

  "Период в ответе/рамке."
  type BiPeriod {
    kind: BiPeriodKind!
    days: Int
    year: Int
    month: Int
  }

  "Фильтр по измерению."
  input BiFilterInput {
    dimension: String!
    "Канонические значения измерения; пустой список недопустим."
    values: [String!]!
  }

  "Применённый фильтр в рамке."
  type BiAppliedFilter {
    dimension: String!
    values: [String!]!
  }

  enum BiAction {
    VALUE
    CHANGE
  }

  enum BiRankOrder {
    DESC
    ASC
  }

  "Структурный BI-запрос."
  input BiQueryInput {
    metric: String!
    period: BiPeriodInput
    filters: [BiFilterInput!]
    "Измерение для среза/рейтинга; null — одно число."
    groupBy: String
    "Для среза: 1..50, по умолчанию 5."
    limit: Int
    action: BiAction
    order: BiRankOrder
  }

  "Рамка, понятая по запросу."
  type BiFrame {
    metric: String!
    period: BiPeriod!
    filters: [BiAppliedFilter!]!
    groupBy: String
    action: BiAction!
  }

  enum BiOutcome {
    ANSWER
    REFUSE
  }

  enum BiAnswerStatus {
    ANSWER
    UNKNOWN
  }

  "Происхождение ответа: SQL, параметры, линейка, свежесть, владелец."
  type BiProvenance {
    "SQL с ?-плейсхолдерами; для CHANGE — два запроса через «; »."
    sql: String!
    "Значения bind-параметров по порядку."
    params: [String!]!
    "Цепочка: реестр → источник → таблица → метрика."
    lineage: [String!]!
    freshness: String
    owner: String!
  }

  "Строка среза/рейтинга."
  type BiAnswerItem {
    label: String!
    "Форматированное значение с единицей."
    value: String!
    rawValue: Float!
  }

  "Ответ BI-ядра."
  type BiAnswer {
    status: BiAnswerStatus!
    "Форматированное значение с единицей; для среза — лучшее значение."
    value: String
    rawValue: Float
    unit: String
    label: String!
    detail: String!
    meta: String!
    "Причина честного отказа; null — есть ответ."
    reason: String
    items: [BiAnswerItem!]!
    provenance: BiProvenance!
  }

  "Итог вопроса словами."
  type BiAsking {
    outcome: BiOutcome!
    "Что понято: показатель, фильтры, период, действие/разрез."
    understood: [String!]!
    answer: BiAnswer
    reason: String
    frame: BiFrame
  }
`
