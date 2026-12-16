import { gql } from 'graphql-tag'

export const airTypeDefs = gql`
  extend type Query {
    "Качество воздуха: часовые наблюдения, фильтры, сортировка, пагинация."
    airObservations(
      filter: AirObservationFilter
      order: AirObservationOrder
      limit: Int = 50
      offset: Int = 0
    ): AirObservationPage!
    "Агрегаты по всем наблюдениям воздуха или по одной локации."
    airStats(location: String): AirStats!
    "Дневной ряд воздуха: средний индекс за день (по местному времени наблюдений); последние N дней (до 30)."
    airDays(location: String, days: Int = 30): [AirDayPoint!]!
  }

  input AirObservationFilter {
    "Имя локации: 'minsk', 'warsaw'."
    location: String
    pm10Gte: Float
    pm25Gte: Float
    europeanAqiGte: Int
    "Дата/дата-время, с которой брать часы."
    observedFrom: String
    "Дата/дата-время, по которую брать часы."
    observedTo: String
  }

  enum AirObservationOrder {
    OBSERVED_AT_ASC
    OBSERVED_AT_DESC
    EUROPEAN_AQI_DESC
    PM25_DESC
    PM10_DESC
  }

  type AirObservationPage {
    items: [AirObservation!]!
    total: Int!
    hasMore: Boolean!
  }

  type AirObservation @key(fields: "id") {
    id: ID!
    "Та же локация, что и у погоды: объединение по name и часу."
    location: WeatherLocation!
    observedAt: String!
    "Частицы PM10, мкг/м³."
    pm10: Float
    "Частицы PM2.5, мкг/м³."
    pm25: Float
    "Европейский индекс качества воздуха (0–100+, больше — хуже)."
    europeanAqi: Int
  }

  "Точка дневного ряда воздуха: день по местному времени локации и средний индекс."
  type AirDayPoint {
    "День, YYYY-MM-DD (местное время наблюдений)."
    day: String!
    "Средний европейский индекс за день; null — измерений не было."
    avgAqi: Float
  }

  type AirStats {
    "Локация, если статистика по одной; null — по всем."
    location: String
    observations: Int!
    avgPm10: Float
    avgPm25: Float
    maxPm25: Float
    avgEuropeanAqi: Float
    maxEuropeanAqi: Int
    "Часы, когда pm2.5 превышал порог ВОЗ (15 мкг/м³)."
    hoursAbovePm25Who: Int!
  }
`
