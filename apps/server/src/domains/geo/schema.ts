import { gql } from 'graphql-tag'

export const geoTypeDefs = gql`
  type Query {
    "Землетрясения USGS: фильтры, сортировка, пагинация."
    quakeEvents(
      filter: QuakeEventFilter
      order: QuakeEventOrder
      limit: Int = 50
      offset: Int = 0
    ): QuakeEventPage!
    "Событие по идентификатору USGS."
    quakeEvent(id: ID!): QuakeEvent
    "Агрегаты по событиям: periodDays — окно в днях, null — по всем собранным."
    quakeStats(periodDays: Int): QuakeStats!
    "Что заметил оракул в землетрясениях: до трёх наблюдений."
    geoInsights: [GeoInsight!]!
    "События и максимум магнитуды по дням UTC: последние N дней (до 30), пустые дни — ноль событий."
    quakeDays(days: Int = 30): [QuakeDayCount!]!
  }

  input QuakeEventFilter {
    "Поиск по месту: подстрока без учёта регистра, по-русски — по началу слова."
    search: String
    magGte: Float
    magLte: Float
    "Дата/дата-время, с которой брать события."
    timeFrom: String
    "Дата/дата-время, по которую брать события."
    timeTo: String
    "Только события с угрозой цунами."
    tsunami: Boolean
  }

  enum QuakeEventOrder {
    TIME_DESC
    TIME_ASC
    MAG_DESC
    MAG_ASC
    SIG_DESC
  }

  type QuakeEventPage {
    items: [QuakeEvent!]!
    total: Int!
    hasMore: Boolean!
  }

  type QuakeEvent @key(fields: "id") {
    "Идентификатор события USGS."
    id: ID!
    "Магнитуда."
    mag: Float
    "Место: строка USGS, например '122 km NNE of Caluula, Somalia'."
    place: String
    "Место по-русски: словарь сервера по строке USGS; незнакомое — как в данных."
    placeLabel: String
    "Время события (ISO 8601, UTC)."
    time: String
    "Время последнего пересмотра (ISO 8601, UTC)."
    updated: String
    "Угроза цунами по данным USGS."
    tsunami: Boolean!
    "Значимость события по шкале USGS."
    sig: Int
    "Страница события на сайте USGS."
    url: String
    "Глубина очага, км."
    depth: Float
    "Широта очага (геометрия GeoJSON USGS)."
    latitude: Float
    "Долгота очага (геометрия GeoJSON USGS)."
    longitude: Float
  }

  type QuakeStats {
    "Окно агрегата в днях; null — по всем собранным событиям."
    periodDays: Int
    events: Int!
    avgMag: Float
    maxMag: Float
    "Место самого сильного события периода."
    maxMagPlace: String
    "Место самого сильного события периода по-русски."
    maxMagPlaceLabel: String
    tsunamiEvents: Int!
    "События по дням UTC: число и максимум магнитуды."
    byDay: [QuakeDayCount!]!
  }

  type QuakeDayCount {
    "День UTC, YYYY-MM-DD."
    day: String!
    events: Int!
    maxMag: Float
  }

  "Наблюдение оракула: конкретный расчёт на собранных данных."
  type GeoInsight {
    id: ID!
    "Тип наблюдения: record | change | extreme | anomaly | fact."
    kind: String!
    title: String!
    detail: String!
    "Важность 0–1 — для общего упорядочивания."
    significance: Float!
    "Когда замечено: время события (ISO 8601, UTC)."
    observedAt: String
    "Идентификатор связанной записи — для перехода."
    refId: ID
    refLabel: String
  }
`
