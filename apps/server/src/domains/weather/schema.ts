import { gql } from 'graphql-tag'

export const weatherTypeDefs = gql`
  type Query {
    "Локации погодного домена."
    weatherLocations: [WeatherLocation!]!
    "Часовые наблюдения: фильтры, сортировка, пагинация."
    weatherObservations(
      filter: WeatherObservationFilter
      order: WeatherObservationOrder
      limit: Int = 50
      offset: Int = 0
    ): WeatherObservationPage!
    "Агрегаты по всем наблюдениям или по одной локации."
    weatherStats(location: String): WeatherStats!
    "Что заметил оракул в погоде и воздухе: до трёх наблюдений."
    weatherInsights: [WeatherInsight!]!
    "Дневной ряд погоды: средняя температура, максимум ветра и осадки за день (по местному времени наблюдений); последние N дней (до 30)."
    weatherDays(location: String, days: Int = 30): [WeatherDayPoint!]!
  }

  input WeatherObservationFilter {
    "Имя локации: 'minsk', 'warsaw'."
    location: String
    temperatureGte: Float
    temperatureLte: Float
    humidityGte: Float
    precipitationGte: Float
    windSpeedGte: Float
    weatherCode: Int
    "Дата/дата-время, с которой брать наблюдения."
    observedFrom: String
    "Дата/дата-время, по которую брать наблюдения."
    observedTo: String
  }

  enum WeatherObservationOrder {
    OBSERVED_AT_ASC
    OBSERVED_AT_DESC
    TEMPERATURE_ASC
    TEMPERATURE_DESC
    WIND_SPEED_DESC
    PRECIPITATION_DESC
  }

  type WeatherObservationPage {
    items: [WeatherObservation!]!
    total: Int!
    hasMore: Boolean!
  }

  type WeatherObservation @key(fields: "id") {
    id: ID!
    location: WeatherLocation!
    observedAt: String!
    temperature: Float
    humidity: Float
    precipitation: Float
    windSpeed: Float
    weatherCode: Int
  }

  type WeatherLocation @key(fields: "name") {
    name: String!
    latitude: Float!
    longitude: Float!
    timezone: String!
    observations(
      filter: WeatherObservationFilter
      order: WeatherObservationOrder
      limit: Int = 50
      offset: Int = 0
    ): WeatherObservationPage!
    stats: WeatherStats!
  }

  type WeatherStats {
    "Локация, если статистика по одной; null — по всем."
    location: String
    observations: Int!
    avgTemperature: Float
    minTemperature: Float
    maxTemperature: Float
    maxWindSpeed: Float
    totalPrecipitation: Float
  }

  "Точка дневного ряда погоды: день по местному времени локации и три показателя."
  type WeatherDayPoint {
    "День, YYYY-MM-DD (местное время наблюдений)."
    day: String!
    "Средняя температура за день, °C; null — измерений температуры не было."
    avgTemperature: Float
    "Максимум ветра за день, м/с."
    maxWindSpeed: Float
    "Сумма осадков за день, мм."
    precipitation: Float
  }

  "Наблюдение оракула: конкретный расчёт на собранных данных."
  type WeatherInsight {
    id: ID!
    "Тип наблюдения: record | change | extreme | anomaly | fact."
    kind: String!
    title: String!
    detail: String!
    "Важность 0–1 — для общего упорядочивания."
    significance: Float!
    "Когда замечено: время или день наблюдения."
    observedAt: String
    "Идентификатор связанной записи — для перехода."
    refId: ID
    refLabel: String
  }
`
