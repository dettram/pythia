import { gql } from 'graphql-tag'

export const wikiTypeDefs = gql`
  type Query {
    "Проекты Википедии, по которым собраны просмотры."
    wikiProjects: [WikiProject!]!
    "Статьи с агрегированными просмотрами за собранные дни."
    wikiArticles(
      filter: WikiArticleFilter
      order: WikiArticleOrder
      limit: Int = 20
      offset: Int = 0
    ): WikiArticlePage!
    "Статья по составному идентификатору 'проект::название'."
    wikiArticle(id: ID!): WikiArticle
    "Что заметил оракул в просмотрах: до трёх наблюдений."
    wikiInsights: [WikiInsight!]!
    "Просмотры по дням: сумма по проекту (null — по всем), последние N дней (до 30) или сколько есть."
    wikiViewsByDay(project: String, days: Int = 30): [WikiDayViews!]!
  }

  input WikiArticleFilter {
    "Проект: 'en.wikipedia', 'ru.wikipedia'."
    project: String
    "Поиск по названию статьи."
    search: String
    "Минимальный суммарный охват за собранные дни."
    viewsTotalGte: Int
  }

  enum WikiArticleOrder {
    VIEWS_TOTAL_DESC
    VIEWS_TOTAL_ASC
    TITLE_ASC
  }

  type WikiArticlePage {
    items: [WikiArticle!]!
    total: Int!
    hasMore: Boolean!
  }

  type WikiPageviewPage {
    items: [WikiPageview!]!
    total: Int!
    hasMore: Boolean!
  }

  type WikiProject @key(fields: "name") {
    name: String!
    totalPageviews: Int!
    daysTracked: Int!
    articles(
      filter: WikiArticleFilter
      order: WikiArticleOrder
      limit: Int = 20
      offset: Int = 0
    ): WikiArticlePage!
  }

  type WikiArticle @key(fields: "id") {
    "Составной идентификатор: 'проект::название'."
    id: ID!
    project: WikiProject!
    title: String!
    viewsTotal: Int!
    daysTracked: Int!
    "День с максимумом просмотров."
    bestDay: WikiPageview
    dailyViews(limit: Int = 31, offset: Int = 0): WikiPageviewPage!
  }

  type WikiPageview {
    article: WikiArticle!
    date: String!
    views: Int!
  }

  "Точка дневного ряда вики: день и суммарные просмотры."
  type WikiDayViews {
    "День, YYYY-MM-DD."
    day: String!
    "Просмотры за день по выбранным проектам."
    views: Int!
  }

  "Наблюдение оракула: конкретный расчёт на собранных данных."
  type WikiInsight {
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
