import { gql } from 'graphql-tag'

/** Корневой модуль: Query/Mutation и общие типы. Домены его расширяют. */
export const commonTypeDefs = gql`
  type Query {
    "Приветствие оракула — живость графа."
    hello: String!
    "Пифия: имя и девиз."
    oracle: Oracle!
    "Источники данных, подключённые к Pythia."
    sources: [Source!]!
    "Журнал сборов: запуски коллектора от новых к старым."
    sourceRuns(filter: SourceRunFilter, limit: Int = 20, offset: Int = 0): SourceRunPage!
    "Архив наблюдений: что оракул записал N дней назад (0 — сегодня), по источнику или по всем."
    insightLog(daysAgo: Int = 0, sourceId: ID): [InsightLogEntry!]!
    "Идёт ли сбор данных прямо сейчас."
    collectorState: CollectorState!
    "Сводка мониторинга шлюза — те же данные, что REST GET /monitoring. null: шлюз не отвечает."
    gatewayMonitoring: GatewayMonitoring
  }

  type Mutation {
    "Запускает сбор из всех источников в фоне; прогресс виден в Query.sources и Query.collectorState."
    collectNow: CollectPayload!
  }

  "Состояние коллектора в реальном времени."
  type CollectorState {
    "Идёт ли сбор прямо сейчас."
    running: Boolean!
    "Может ли этот клиент запустить сбор: токен не требуется или передан верный."
    canCollect: Boolean!
  }

  "Фильтр журнала сборов."
  input SourceRunFilter {
    "Идентификатор источника: 'src-weather', 'src-hn'…"
    sourceId: ID
    "Статус запуска."
    status: SourceStatus
  }

  "Страница журнала сборов."
  type SourceRunPage {
    items: [SourceRun!]!
    total: Int!
    hasMore: Boolean!
  }

  "Запись архива наблюдений: слепок наблюдения оракула на день сбора."
  type InsightLogEntry {
    "Составной идентификатор: 'день:источник:наблюдение'."
    id: ID!
    "День записи (YYYY-MM-DD, UTC)."
    day: String!
    "Источник, чьё наблюдение записано."
    source: Source!
    "Идентификатор наблюдения домена."
    insightId: ID!
    "Тип наблюдения: record | change | extreme | anomaly | fact."
    kind: String!
    title: String!
    detail: String!
    "Важность 0–1 — для общего упорядочивания."
    significance: Float!
    "Когда замечено наблюдение: время или день."
    observedAt: String
    "Идентификатор связанной записи — для перехода."
    refId: ID
    refLabel: String
  }

  "Запуск коллектора: что, когда и сколько записей принесло."
  type SourceRun {
    id: ID!
    "Источник, к которому относится запуск."
    source: Source!
    "Статус: OK | FAILED | SKIPPED | RUNNING; зависший запуск считается FAILED."
    status: SourceStatus!
    "Начало сбора (ISO 8601)."
    startedAt: String!
    "Конец сбора; null — сбор не завершён."
    finishedAt: String
    "Длительность сбора, мс; null — сбор не завершён."
    durationMs: Int
    "Сколько новых записей вставлено."
    inserted: Int!
    "Сколько записей обновлено."
    updated: Int!
    "Текст ошибки; null — ошибок нет."
    error: String
  }

  "Ответ мутации collectNow."
  type CollectPayload {
    started: Boolean!
    message: String!
  }

  "Сводка мониторинга шлюза (повторяет JSON ответа GET /monitoring 1:1)."
  type GatewayMonitoring {
    "Показатели самого шлюза."
    gateway: GatewayInfo!
    "Здоровье подграф по последней проверке."
    subgraphs: [SubgraphStatus!]!
    "Свежие трейсы запросов сквозь граф."
    traces: [GatewayTrace!]!
  }

  "Показатели шлюза: время работы, задержки, кэш, ограничитель."
  type GatewayInfo {
    "Время работы процесса шлюза, секунды."
    uptimeSec: Int!
    "Всего запросов к /graphql с момента старта."
    requests: Int!
    "Запросов в секунду (окно 10 с)."
    rps: Float!
    "Средняя задержка по свежим пробам, мс."
    avgMs: Float!
    p50Ms: Float!
    p95Ms: Float!
    "Запросов в обработке прямо сейчас."
    inFlight: Int!
    "Попаданий в кэш ответов с момента старта."
    cacheHits: Int!
    rateLimit: RateLimitInfo!
  }

  "Показатели ограничителя частоты."
  type RateLimitInfo {
    limitRps: Int!
    burst: Int!
    limitedTotal: Int!
  }

  "Здоровье одной подграфы."
  type SubgraphStatus {
    name: String!
    status: String!
    "HTTP-код последней проверки здоровья; null — подграфа не ответила."
    code: Int
    "Задержка проверки здоровья, мс; -1 — не ответила."
    latencyMs: Int!
    "Время работы процесса подграфы, секунды."
    uptimeSec: Int!
    "Состояние её базы: ok | error | unknown."
    db: String!
  }

  "Трейс одного запроса сквозь граф."
  type GatewayTrace {
    traceId: String!
    operation: String!
    "Точка отсчёта, мс от старта процесса шлюза (performance.now, не epoch)."
    startedAt: Float!
    durationMs: Float!
    "ok | error."
    status: String!
    "Ответ выдан из кэша ответов шлюза (без обращения к подграфам)."
    fromCache: Boolean!
    "Сообщение об ошибке запроса (валидация, недоступная подграфа); null — ошибок нет."
    error: String
    "Спаны обращений к подграфам; пустой список — ответ из кэша или ошибка до подграф."
    spans: [TraceSpan!]!
  }

  "Обращение шлюза к одной подграфе внутри трейса."
  type TraceSpan {
    subgraph: String!
    durationMs: Float!
    "Текст ошибки спана; null — подграфа ответила без ошибок."
    error: String
  }

  type Oracle @key(fields: "name") {
    name: String!
    tagline: String!
  }

  "Источник данных для автоматического сбора."
  type Source @key(fields: "id") {
    id: ID!
    name: String!
    kind: SourceKind!
    "Адрес источника: сайт или документация API."
    url: String
    "Лицензия данных источника."
    license: String
    "Сколько записей собрано из источника."
    records: Int!
    "Время последнего запуска коллектора (ISO 8601)."
    lastRunAt: String
    "Статус последнего сбора."
    status: SourceStatus!
    "Данные до: время самой поздней записи источника (у дневных источников — дата)."
    dataUntil: String
  }

  enum SourceKind {
    REST
    OPEN_API
    "Открытый набор данных (файл/архив, не API)."
    OPEN_DATA
    RSS
  }

  enum SourceStatus {
    "Сбор ещё не запускался."
    NEVER
    "Сбор идёт прямо сейчас."
    RUNNING
    "Последний сбор успешен."
    OK
    "Последний сбор упал."
    FAILED
    "Сбор пропущен: размыкатель дал источнику паузу."
    SKIPPED
  }
`
