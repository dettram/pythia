import { gql, type TypedDocumentNode } from '@apollo/client'
import type { DocumentNode } from 'graphql'
import {
  askSections,
  buildAskQueryString,
  type AskOracleData,
  type AskOracleVariables,
} from '../ask'
import type { InsightSets } from '../insights'

// ---------- Общие фрагменты ----------

/**
 * Повторяющиеся выборки схемы: источник, наблюдение, строка истории,
 * интервал углеродоёмкости, котировка, запись журнала. Константа
 * подставляется в каждый документ рядом с его запросом, поэтому выборка
 * описана один раз (требование проекта — фрагменты, а не копии полей).
 */

const SOURCE_CARD = /* GraphQL */ `
  fragment SourceCard on Source {
    id
    name
    kind
    status
    dataUntil
  }
`

const INSIGHT_CARDS = /* GraphQL */ `
  fragment HnInsightCard on HnInsight {
    id
    kind
    title
    detail
    significance
    observedAt
    refId
    refLabel
  }

  fragment WeatherInsightCard on WeatherInsight {
    id
    kind
    title
    detail
    significance
    observedAt
    refId
    refLabel
  }

  fragment WikiInsightCard on WikiInsight {
    id
    kind
    title
    detail
    significance
    observedAt
    refId
    refLabel
  }

  fragment GeoInsightCard on GeoInsight {
    id
    kind
    title
    detail
    significance
    observedAt
    refId
    refLabel
  }

  fragment EnergyInsightCard on EnergyInsight {
    id
    kind
    title
    detail
    significance
    observedAt
    refId
    refLabel
  }

  fragment FinanceInsightCard on FinanceInsight {
    id
    kind
    title
    detail
    significance
    observedAt
    refId
    refLabel
  }
`

// ---------- Обзор ----------

export interface PythiaHomeData extends InsightSets {
  oracle: {
    name: string
    tagline: string
  }
  sources: Array<{
    id: string
    name: string
    kind: string
    url: string | null
    license: string | null
    records: number
    lastRunAt: string | null
    status: string
    dataUntil: string | null
  }>
  gatewayMonitoring: {
    subgraphs: Array<{ name: string }>
  } | null
}

/**
 * Один документ главного экрана: сводка источников со свежестью (dataUntil)
 * и все шесть наборов наблюдений разом — шлюз раскладывает его на подграфы
 * и собирает один ответ.
 */
export const PYTHIA_HOME_QUERY: TypedDocumentNode<PythiaHomeData> = gql`
  ${SOURCE_CARD}
  ${INSIGHT_CARDS}
  query PythiaHome {
    oracle {
      name
      tagline
    }
    sources {
      ...SourceCard
      url
      license
      records
      lastRunAt
    }
    hnInsights {
      ...HnInsightCard
    }
    weatherInsights {
      ...WeatherInsightCard
    }
    wikiInsights {
      ...WikiInsightCard
    }
    geoInsights {
      ...GeoInsightCard
    }
    energyInsights {
      ...EnergyInsightCard
    }
    financeInsights {
      ...FinanceInsightCard
    }
    gatewayMonitoring {
      subgraphs {
        name
      }
    }
  }
`

/**
 * Наблюдения шести подграф отдельным документом — как самостоятельный запрос
 * и как готовый пример для разработчиков на экране «Спросить».
 */
export const ORACLE_INSIGHTS_QUERY: TypedDocumentNode<InsightSets> = gql`
  ${INSIGHT_CARDS}
  query OracleInsights {
    hnInsights {
      ...HnInsightCard
    }
    weatherInsights {
      ...WeatherInsightCard
    }
    wikiInsights {
      ...WikiInsightCard
    }
    geoInsights {
      ...GeoInsightCard
    }
    energyInsights {
      ...EnergyInsightCard
    }
    financeInsights {
      ...FinanceInsightCard
    }
  }
`

// ---------- Журнал сборов ----------

export interface SourceRunItem {
  id: string
  status: string
  startedAt: string
  durationMs: number | null
  inserted: number
  updated: number
  error: string | null
  source: {
    id: string
    name: string
    kind: string
    status: string
    dataUntil: string | null
  }
}

const SOURCE_RUN_CARD = /* GraphQL */ `
  fragment SourceRunCard on SourceRun {
    id
    status
    startedAt
    durationMs
    inserted
    updated
    error
    source {
      ...SourceCard
    }
  }
`

export interface SourceRunsData {
  allRuns: { total: number }
  okRuns: { total: number }
  failedRuns: { total: number }
  skippedRuns: { total: number }
  runs: {
    items: SourceRunItem[]
  }
}

export interface SourceRunsVariables {
  status: string | null
  limit: number
}

/**
 * Журнал сборов одним документом: счётчики всех статусов для фильтров
 * («все 128 · собрано 120 · …») и строки выбранного фильтра. Фильтр идёт
 * переменной, поэтому переключатель не трогает остальной главный экран.
 */
export const SOURCE_RUNS_QUERY: TypedDocumentNode<SourceRunsData, SourceRunsVariables> = gql`
  ${SOURCE_CARD}
  ${SOURCE_RUN_CARD}
  query SourceRuns($status: SourceStatus, $limit: Int) {
    allRuns: sourceRuns(limit: 1) {
      total
    }
    okRuns: sourceRuns(filter: { status: OK }, limit: 1) {
      total
    }
    failedRuns: sourceRuns(filter: { status: FAILED }, limit: 1) {
      total
    }
    skippedRuns: sourceRuns(filter: { status: SKIPPED }, limit: 1) {
      total
    }
    runs: sourceRuns(filter: { status: $status }, limit: $limit) {
      items {
        ...SourceRunCard
      }
    }
  }
`

export interface CollectNowData {
  collectNow: {
    started: boolean
    message: string
  }
}

export const COLLECT_NOW_MUTATION: TypedDocumentNode<CollectNowData> = gql`
  mutation CollectNow {
    collectNow {
      started
      message
    }
  }
`

export interface CollectorStateData {
  collectorState: {
    running: boolean
    canCollect: boolean
  }
}

export const COLLECTOR_STATE_QUERY: TypedDocumentNode<CollectorStateData> = gql`
  query CollectorState {
    collectorState {
      running
      canCollect
    }
  }
`

/**
 * Живые запросы (опрос статусов) обходят кэш ответов сервера: заголовок читает
 * apps/server/src/response-cache.ts, поэтому он должен дойти до сети — Apollo берёт
 * HTTP-заголовки из `headers`, а не из `fetchOptions`.
 */
export const LIVE_CONTEXT = {
  headers: { 'x-bypass-cache': '1' },
}

// ---------- Мониторинг шлюза ----------

export interface GatewayMonitoringData {
  gatewayMonitoring: {
    gateway: {
      rps: number
      requests: number
      p95Ms: number
      inFlight: number
      cacheHits: number
      rateLimit: { limitRps: number; limitedTotal: number }
    }
    subgraphs: Array<{
      name: string
      status: string
      latencyMs: number
      uptimeSec: number
      db: string
    }>
    traces: Array<{
      traceId: string
      operation: string
      durationMs: number
      status: string
      fromCache: boolean
      error: string | null
      spans: Array<{ subgraph: string; durationMs: number; error: string | null }>
    }>
  } | null
}

export const GATEWAY_MONITORING_QUERY: TypedDocumentNode<GatewayMonitoringData> = gql`
  query GatewayMonitoring {
    gatewayMonitoring {
      gateway {
        rps
        requests
        p95Ms
        inFlight
        cacheHits
        rateLimit {
          limitRps
          limitedTotal
        }
      }
      subgraphs {
        name
        status
        latencyMs
        uptimeSec
        db
      }
      traces {
        traceId
        operation
        durationMs
        status
        fromCache
        error
        spans {
          subgraph
          durationMs
          error
        }
      }
    }
  }
`

// ---------- Лента Hacker News ----------

export interface HnStoryItem {
  id: string
  title: string
  url: string | null
  points: number | null
  comments: number | null
  createdAt: string | null
  author: { name: string }
}

export interface HnStoriesData {
  hnStories: {
    total: number
    hasMore: boolean
    items: HnStoryItem[]
  }
}

export interface HnStoriesVariables {
  filter: { search: string | null; pointsGte: number | null }
  order: string
  limit: number
  offset: number
}

const HN_STORY_CARDS = /* GraphQL */ `
  fragment HnStoryCard on HnStory {
    id
    title
    url
    points
    comments
    createdAt
    author {
      name
    }
  }
`

const HN_STORY_BRIEF = /* GraphQL */ `
  fragment HnStoryBrief on HnStory {
    id
    title
    points
    createdAt
  }
`

export const HN_STORIES_QUERY: TypedDocumentNode<HnStoriesData, HnStoriesVariables> = gql`
  ${HN_STORY_CARDS}
  query HnStories($filter: HnStoryFilter, $order: HnStoryOrder, $limit: Int, $offset: Int) {
    hnStories(filter: $filter, order: $order, limit: $limit, offset: $offset) {
      total
      hasMore
      items {
        ...HnStoryCard
      }
    }
  }
`

export interface HnStoryDetailData {
  hnStory: {
    id: string
    title: string
    url: string | null
    points: number | null
    comments: number | null
    createdAt: string | null
    author: {
      name: string
      totalStories: number
      avgPoints: number | null
      stories: {
        total: number
        items: Array<{ id: string; title: string; points: number | null; createdAt: string | null }>
      }
    }
  } | null
}

export const HN_STORY_DETAIL_QUERY: TypedDocumentNode<HnStoryDetailData, { id: string }> = gql`
  ${HN_STORY_CARDS}
  ${HN_STORY_BRIEF}
  query HnStoryDetail($id: ID!) {
    hnStory(id: $id) {
      ...HnStoryCard
      author {
        name
        totalStories
        avgPoints
        stories(limit: 5, order: POINTS_DESC) {
          total
          items {
            ...HnStoryBrief
          }
        }
      }
    }
  }
`

// ---------- Погода ----------

export interface WeatherScreenData {
  weatherStats: {
    observations: number
    avgTemperature: number | null
    minTemperature: number | null
    maxTemperature: number | null
    maxWindSpeed: number | null
    totalPrecipitation: number | null
  }
  weatherLocations: Array<{ name: string }>
  weatherObservations: {
    total: number
    hasMore: boolean
    items: Array<{
      observedAt: string
      temperature: number | null
      humidity: number | null
      precipitation: number | null
      windSpeed: number | null
      location: { name: string }
    }>
  }
}

export interface WeatherScreenVariables {
  statsLocation: string | null
  filter: { location: string | null }
  order: string
  limit: number
  offset: number
}

export const WEATHER_SCREEN_QUERY: TypedDocumentNode<WeatherScreenData, WeatherScreenVariables> =
  gql`
    query WeatherScreen(
      $statsLocation: String
      $filter: WeatherObservationFilter
      $order: WeatherObservationOrder
      $limit: Int
      $offset: Int
    ) {
      weatherStats(location: $statsLocation) {
        observations
        avgTemperature
        minTemperature
        maxTemperature
        maxWindSpeed
        totalPrecipitation
      }
      weatherLocations {
        name
      }
      weatherObservations(filter: $filter, order: $order, limit: $limit, offset: $offset) {
        total
        hasMore
        items {
          observedAt
          temperature
          humidity
          precipitation
          windSpeed
          location {
            name
          }
        }
      }
    }
  `

// ---------- Вики ----------

export interface WikiScreenData {
  wikiProjects: Array<{ name: string; daysTracked: number; totalPageviews: number }>
  wikiArticles: {
    total: number
    hasMore: boolean
    items: Array<{
      id: string
      title: string
      viewsTotal: number
      daysTracked: number
    }>
  }
}

export interface WikiScreenVariables {
  filter: { project: string | null; search: string | null }
  order: string
  limit: number
  offset: number
}

export const WIKI_SCREEN_QUERY: TypedDocumentNode<WikiScreenData, WikiScreenVariables> = gql`
  query WikiScreen(
    $filter: WikiArticleFilter
    $order: WikiArticleOrder
    $limit: Int
    $offset: Int
  ) {
    wikiProjects {
      name
      daysTracked
      totalPageviews
    }
    wikiArticles(filter: $filter, order: $order, limit: $limit, offset: $offset) {
      total
      hasMore
      items {
        id
        title
        viewsTotal
        daysTracked
      }
    }
  }
`

export interface WikiArticleDetailData {
  wikiArticle: {
    id: string
    title: string
    viewsTotal: number
    daysTracked: number
    project: { name: string; daysTracked: number; totalPageviews: number }
    bestDay: { date: string; views: number } | null
    dailyViews: {
      total: number
      items: Array<{ date: string; views: number }>
    }
  } | null
}

export const WIKI_ARTICLE_DETAIL_QUERY: TypedDocumentNode<WikiArticleDetailData, { id: string }> =
  gql`
    query WikiArticleDetail($id: ID!) {
      wikiArticle(id: $id) {
        id
        title
        viewsTotal
        daysTracked
        project {
          name
          daysTracked
          totalPageviews
        }
        bestDay {
          date
          views
        }
        dailyViews(limit: 10) {
          total
          items {
            date
            views
          }
        }
      }
    }
  `

// ---------- Воздух ----------

export interface AirScreenData {
  airStats: {
    location: string | null
    observations: number
    avgPm10: number | null
    avgPm25: number | null
    maxPm25: number | null
    avgEuropeanAqi: number | null
    maxEuropeanAqi: number | null
    hoursAbovePm25Who: number
  }
  airLocations: Array<{ name: string }>
  airObservations: {
    total: number
    hasMore: boolean
    items: Array<{
      id: string
      observedAt: string
      pm10: number | null
      pm25: number | null
      europeanAqi: number | null
      location: { name: string }
    }>
  }
}

export interface AirScreenVariables {
  statsLocation: string | null
  filter: { location: string | null }
  order: string
  limit: number
  offset: number
}

export const AIR_SCREEN_QUERY: TypedDocumentNode<AirScreenData, AirScreenVariables> = gql`
  query AirScreen(
    $statsLocation: String
    $filter: AirObservationFilter
    $order: AirObservationOrder
    $limit: Int
    $offset: Int
  ) {
    airStats(location: $statsLocation) {
      location
      observations
      avgPm10
      avgPm25
      maxPm25
      avgEuropeanAqi
      maxEuropeanAqi
      hoursAbovePm25Who
    }
    airLocations: weatherLocations {
      name
    }
    airObservations(filter: $filter, order: $order, limit: $limit, offset: $offset) {
      total
      hasMore
      items {
        id
        observedAt
        pm10
        pm25
        europeanAqi
        location {
          name
        }
      }
    }
  }
`

// ---------- Землетрясения ----------

export interface GeoScreenData {
  quakeStats: {
    periodDays: number | null
    events: number
    avgMag: number | null
    maxMag: number | null
    maxMagPlace: string | null
    maxMagPlaceLabel: string | null
    tsunamiEvents: number
    byDay: Array<{ day: string; events: number; maxMag: number | null }>
  }
  latestQuake: {
    items: Array<{
      id: string
      mag: number | null
      place: string | null
      placeLabel: string | null
      time: string | null
      tsunami: boolean
      depth: number | null
      latitude: number | null
      longitude: number | null
    }>
  }
  quakeEvents: {
    total: number
    hasMore: boolean
    items: Array<{
      id: string
      mag: number | null
      place: string | null
      placeLabel: string | null
      time: string | null
      tsunami: boolean
      sig: number | null
      url: string | null
      depth: number | null
      latitude: number | null
      longitude: number | null
    }>
  }
}

export interface GeoScreenVariables {
  filter: { search: string | null; magGte: number | null }
  order: string
  limit: number
  offset: number
}

const QUAKE_EVENT_BRIEF = /* GraphQL */ `
  fragment QuakeEventBrief on QuakeEvent {
    id
    mag
    place
    placeLabel
    time
    tsunami
    depth
    latitude
    longitude
  }
`

export const GEO_SCREEN_QUERY: TypedDocumentNode<GeoScreenData, GeoScreenVariables> = gql`
  ${QUAKE_EVENT_BRIEF}
  query GeoScreen($filter: QuakeEventFilter, $order: QuakeEventOrder, $limit: Int, $offset: Int) {
    quakeStats(periodDays: 30) {
      periodDays
      events
      avgMag
      maxMag
      maxMagPlace
      maxMagPlaceLabel
      tsunamiEvents
      byDay {
        day
        events
        maxMag
      }
    }
    latestQuake: quakeEvents(order: TIME_DESC, limit: 1) {
      items {
        ...QuakeEventBrief
      }
    }
    quakeEvents(filter: $filter, order: $order, limit: $limit, offset: $offset) {
      total
      hasMore
      items {
        ...QuakeEventBrief
        sig
        url
      }
    }
  }
`

export interface QuakeDetailData {
  quakeEvent: {
    id: string
    mag: number | null
    place: string | null
    placeLabel: string | null
    time: string | null
    updated: string | null
    tsunami: boolean
    sig: number | null
    url: string | null
    depth: number | null
    latitude: number | null
    longitude: number | null
  } | null
}

export const QUAKE_DETAIL_QUERY: TypedDocumentNode<QuakeDetailData, { id: string }> = gql`
  ${QUAKE_EVENT_BRIEF}
  query QuakeDetail($id: ID!) {
    quakeEvent(id: $id) {
      ...QuakeEventBrief
      updated
      sig
      url
    }
  }
`

// ---------- Энергия ----------

export interface EnergyScreenData {
  carbonStats: {
    periodDays: number | null
    intervals: number
    avgForecast: number | null
    avgActual: number | null
    minActual: number | null
    maxActual: number | null
    fuelMix: Array<{ fuel: string; avgPerc: number | null; maxPerc: number | null }>
  }
  currentInterval: {
    items: Array<{
      id: string
      intervalFrom: string
      intervalTo: string
      forecast: number | null
      actual: number | null
      index: string | null
    }>
  }
  carbonIntervals: {
    total: number
    hasMore: boolean
    items: Array<{
      id: string
      intervalFrom: string
      intervalTo: string
      forecast: number | null
      actual: number | null
      index: string | null
    }>
  }
}

export interface EnergyScreenVariables {
  filter: { index: string | null }
  order: string
  limit: number
  offset: number
}

const CARBON_INTERVAL_CARD = /* GraphQL */ `
  fragment CarbonIntervalCard on CarbonInterval {
    id
    intervalFrom
    intervalTo
    forecast
    actual
    index
  }
`

export const ENERGY_SCREEN_QUERY: TypedDocumentNode<EnergyScreenData, EnergyScreenVariables> = gql`
  ${CARBON_INTERVAL_CARD}
  query EnergyScreen(
    $filter: CarbonIntervalFilter
    $order: CarbonIntervalOrder
    $limit: Int
    $offset: Int
  ) {
    carbonStats(periodDays: 7) {
      periodDays
      intervals
      avgForecast
      avgActual
      minActual
      maxActual
      fuelMix {
        fuel
        avgPerc
        maxPerc
      }
    }
    currentInterval: carbonIntervals(filter: { actualGte: 0 }, order: INTERVAL_DESC, limit: 1) {
      items {
        ...CarbonIntervalCard
      }
    }
    carbonIntervals(filter: $filter, order: $order, limit: $limit, offset: $offset) {
      total
      hasMore
      items {
        ...CarbonIntervalCard
      }
    }
  }
`

/**
 * Ближайшее чистое время: прогнозные интервалы ближайших суток одним окном.
 * Сортировки по возрастанию прогноза в схеме нет, поэтому минимум считает
 * клиент (pickCleanInterval); вид записи FORECAST отсекает интервалы, где
 * прогноза нет.
 */
export interface CarbonCleanData {
  cleanInterval: {
    items: Array<{
      id: string
      intervalFrom: string
      intervalTo: string
      forecast: number | null
      actual: number | null
      index: string | null
    }>
  }
}

export const CARBON_CLEAN_QUERY: TypedDocumentNode<CarbonCleanData, { from: string; to: string }> =
  gql`
    ${CARBON_INTERVAL_CARD}
    query CarbonClean($from: String, $to: String) {
      cleanInterval: carbonIntervals(
        filter: { from: $from, to: $to, kind: FORECAST }
        order: INTERVAL_ASC
        limit: 48
      ) {
        items {
          ...CarbonIntervalCard
        }
      }
    }
  `

// ---------- Курсы ----------

export interface FxScreenData {
  fxLatest: {
    items: Array<{ id: string; date: string; rate: number | null }>
  }
  fxHistory: {
    total: number
    hasMore: boolean
    items: Array<{ id: string; date: string; rate: number | null }>
  }
  fxStats7: {
    changePct: number | null
    rates: number
    minRate: number | null
    maxRate: number | null
    minRateDate: string | null
    maxRateDate: string | null
  }
  fxStats30: {
    changePct: number | null
    rates: number
    minRate: number | null
    maxRate: number | null
    minRateDate: string | null
    maxRateDate: string | null
  }
  fxCurrencies: {
    total: number
    items: Array<{
      code: string
      ratesCount: number | null
      firstDate: string | null
      lastDate: string | null
    }>
  }
}

export interface FxScreenVariables {
  currency: string
  search: string | null
  limit: number
  offset: number
}

const FX_RATE_CARD = /* GraphQL */ `
  fragment FxRateCard on FxRate {
    id
    date
    rate
  }
`

export const FX_SCREEN_QUERY: TypedDocumentNode<FxScreenData, FxScreenVariables> = gql`
  ${FX_RATE_CARD}
  query FxScreen($currency: String, $search: String, $limit: Int, $offset: Int) {
    fxLatest: fxRates(filter: { currency: $currency }, order: DATE_DESC, limit: 1) {
      items {
        ...FxRateCard
      }
    }
    fxHistory: fxRates(
      filter: { currency: $currency }
      order: DATE_DESC
      limit: $limit
      offset: $offset
    ) {
      total
      hasMore
      items {
        ...FxRateCard
      }
    }
    fxStats7: fxStats(currency: $currency, periodDays: 7) {
      changePct
      rates
      minRate
      maxRate
      minRateDate
      maxRateDate
    }
    fxStats30: fxStats(currency: $currency, periodDays: 30) {
      changePct
      rates
      minRate
      maxRate
      minRateDate
      maxRateDate
    }
    fxCurrencies(search: $search, limit: 12) {
      total
      items {
        code
        ratesCount
        firstDate
        lastDate
      }
    }
  }
`

export interface FxDayData {
  fxDay: {
    total: number
    items: Array<{
      id: string
      date: string
      base: string
      rate: number | null
      currency: { code: string }
    }>
  }
}

export const FX_DAY_QUERY: TypedDocumentNode<FxDayData, { date: string }> = gql`
  query FxDay($date: String) {
    fxDay: fxRates(filter: { dateFrom: $date, dateTo: $date }, order: CURRENCY_ASC, limit: 40) {
      total
      items {
        id
        date
        base
        rate
        currency {
          code
        }
      }
    }
  }
`

// ---------- Спросить ----------

/**
 * Один документ на все источники: выборки с алиасами собираются из реестра
 * askSections, поэтому новый источник добавляется одной записью.
 */
export const ASK_ORACLE_QUERY: TypedDocumentNode<AskOracleData, AskOracleVariables> = gql(
  buildAskQueryString(askSections),
)

// ---------- Примеры для разработчиков ----------

/** Готовый запрос с настоящей константой: блок «Запрос для разработчика» на «Спросить». */
export interface DevQueryExample {
  title: string
  hint: string
  document: DocumentNode
}

export const DEV_QUERY_EXAMPLES: readonly DevQueryExample[] = [
  {
    title: 'Источники и свежесть',
    hint: 'Сводка главного экрана: статусы, число записей и «данные до» по каждому источнику.',
    document: PYTHIA_HOME_QUERY,
  },
  {
    title: 'Наблюдения оракула',
    hint: 'Шесть наборов наблюдений одним запросом — то, из чего собрана панель «Что заметил».',
    document: ORACLE_INSIGHTS_QUERY,
  },
  {
    title: 'Журнал сборов',
    hint: 'Последние запуски коллектора: счётчики статусов для фильтров и строки выбранным фильтром.',
    document: SOURCE_RUNS_QUERY,
  },
]
