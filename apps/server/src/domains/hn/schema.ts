import { gql } from 'graphql-tag'

export const hnTypeDefs = gql`
  type Query {
    "Истории Hacker News: поиск (FTS5), фильтры, сортировка, пагинация."
    hnStories(
      filter: HnStoryFilter
      order: HnStoryOrder
      limit: Int = 20
      offset: Int = 0
    ): HnStoryPage!
    "История по идентификатору HN."
    hnStory(id: ID!): HnStory
    "Авторы по числу историй; поиск по имени."
    hnAuthors(search: String, limit: Int = 20, offset: Int = 0): HnAuthorPage!
    "Что заметил оракул в ленте: до трёх наблюдений."
    hnInsights: [HnInsight!]!
    "Новые истории по дням UTC: последние N дней (до 30) — дневной ряд ленты."
    hnStoriesByDay(days: Int = 30): [HnDayCount!]!
  }

  input HnStoryFilter {
    "Полнотекстовый поиск по заголовку (префиксные термы, кириллица поддерживается)."
    search: String
    author: String
    pointsGte: Int
    pointsLte: Int
    commentsGte: Int
    createdFrom: String
    createdTo: String
  }

  enum HnStoryOrder {
    POINTS_DESC
    POINTS_ASC
    COMMENTS_DESC
    CREATED_AT_DESC
    CREATED_AT_ASC
  }

  type HnStoryPage {
    items: [HnStory!]!
    total: Int!
    hasMore: Boolean!
  }

  type HnAuthorPage {
    items: [HnAuthor!]!
    total: Int!
    hasMore: Boolean!
  }

  type HnStory @key(fields: "id") {
    id: ID!
    title: String!
    author: HnAuthor!
    url: String
    points: Int
    comments: Int
    createdAt: String
  }

  type HnAuthor @key(fields: "name") {
    name: String!
    stories(
      filter: HnStoryFilter
      order: HnStoryOrder
      limit: Int = 20
      offset: Int = 0
    ): HnStoryPage!
    totalStories: Int!
    avgPoints: Float
  }

  "Точка дневного ряда ленты: день UTC и число новых историй."
  type HnDayCount {
    "День UTC, YYYY-MM-DD."
    day: String!
    "Новых историй за день."
    stories: Int!
  }

  "Наблюдение оракула: конкретный расчёт на собранных данных."
  type HnInsight {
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
