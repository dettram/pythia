import { gql } from 'graphql-tag'

export const financeTypeDefs = gql`
  type Query {
    "Курсы ЕЦБ (Frankfurter): фильтры, сортировка, пагинация."
    fxRates(filter: FxRateFilter, order: FxRateOrder, limit: Int = 50, offset: Int = 0): FxRatePage!
    "Курс по идентификатору 'дата:база:валюта'."
    fxRate(id: ID!): FxRate
    "Валюты с числом котировок; поиск по коду."
    fxCurrencies(search: String, limit: Int = 30, offset: Int = 0): FxCurrencyPage!
    "Валюта по коду."
    fxCurrency(code: String!): Currency
    "Агрегаты по валюте за период: currency — код или null для всех, periodDays — окно."
    fxStats(currency: String, periodDays: Int): FxStats!
    "Что заметил оракул в курсах: до трёх наблюдений."
    financeInsights: [FinanceInsight!]!
    "Курс пары EUR → валюта по дням котировок; последние N дней (до 30) или сколько есть."
    fxDays(currency: String!, days: Int = 30): [FxDayRate!]!
  }

  input FxRateFilter {
    "Код валюты: 'USD', 'PLN'."
    currency: String
    "Поиск по коду валюты (подстрока)."
    search: String
    "База котировок: 'EUR'."
    base: String
    rateGte: Float
    rateLte: Float
    "Дата, с которой брать котировки (YYYY-MM-DD)."
    dateFrom: String
    "Дата, по которую брать котировки (YYYY-MM-DD)."
    dateTo: String
  }

  enum FxRateOrder {
    DATE_DESC
    DATE_ASC
    RATE_DESC
    RATE_ASC
    CURRENCY_ASC
  }

  type FxRatePage {
    items: [FxRate!]!
    total: Int!
    hasMore: Boolean!
  }

  type FxCurrencyPage {
    items: [Currency!]!
    total: Int!
    hasMore: Boolean!
  }

  type FxRate @key(fields: "id") {
    "Идентификатор: 'дата:база:валюта'."
    id: ID!
    "День котировки (YYYY-MM-DD); выходные и праздники ЕЦБ пропускает."
    date: String!
    "База котировки: 'EUR'."
    base: String!
    currency: Currency!
    rate: Float
  }

  type Currency @key(fields: "code") {
    "Код валюты: 'USD', 'PLN'."
    code: String!
    "Число собранных котировок; null у ссылки без пересчёта."
    ratesCount: Int
    "День первой и последней котировки."
    firstDate: String
    lastDate: String
    stats(periodDays: Int): FxStats!
    rates(filter: FxRateFilter, order: FxRateOrder, limit: Int = 50, offset: Int = 0): FxRatePage!
  }

  type FxStats {
    "Валюта, если статистика по одной; null — по всем."
    currency: String
    "Окно агрегата в днях; null — по всем собранным котировкам."
    periodDays: Int
    rates: Int!
    avgRate: Float
    minRate: Float
    maxRate: Float
    "День минимального и максимального курса."
    minRateDate: String
    maxRateDate: String
    "Первый и последний день котировок периода."
    firstDate: String
    lastDate: String
    "Изменение за период: (последний − первый) / первый, %."
    changePct: Float
  }

  "Точка дневного ряда курсов: день котировки и курс пары."
  type FxDayRate {
    "День котировки, YYYY-MM-DD."
    day: String!
    "Курс EUR → валюта на этот день."
    rate: Float
  }

  "Наблюдение оракула: конкретный расчёт на собранных данных."
  type FinanceInsight {
    id: ID!
    "Тип наблюдения: record | change | extreme | anomaly | fact."
    kind: String!
    title: String!
    detail: String!
    "Важность 0–1 — для общего упорядочивания."
    significance: Float!
    "Когда замечено: день котировки (YYYY-MM-DD)."
    observedAt: String
    "Идентификатор связанной записи — для перехода."
    refId: ID
    refLabel: String
  }
`
