import {
  formatCount,
  formatDate,
  formatDateTime,
  formatFraction,
  formatLocationTime,
  formatPercent,
  formatTemperature,
} from './format'
import { locationLabel } from './labels'
import { sourceHash } from './nav'
import { carbonIndexLabel, fxDayText, quakeMetaText } from './sources'

/**
 * Реестр секций «Спросить». Один GraphQL-документ собирается из записей
 * реестра (идентификатор, заголовок, фрагмент запроса, переменные,
 * преобразование строк, адрес перехода), поэтому новый источник добавляется
 * одной записью в askSections — документ и секции ответа появляются сами.
 */

/** Минимум символов вопроса, с которого уходит запрос. */
export const MIN_QUESTION_LENGTH = 2
/** Задержка перед отправкой вопроса, мс. */
export const ASK_DEBOUNCE_MS = 300
/** Строк в секции ответа. */
export const ASK_SECTION_LIMIT = 5

// ---------- Формы ответа ----------

export interface AskHnItem {
  id: string
  title: string
  points: number | null
  comments: number | null
  createdAt: string | null
  author: { name: string }
}

export interface AskWikiItem {
  id: string
  title: string
  viewsTotal: number
  daysTracked: number
}

export interface AskWeatherItem {
  observedAt: string
  temperature: number | null
  humidity: number | null
  windSpeed: number | null
  location: { name: string }
}

export interface AskAirItem {
  id: string
  observedAt: string
  pm25: number | null
  europeanAqi: number | null
  location: { name: string }
}

export interface AskGeoItem {
  id: string
  mag: number | null
  place: string | null
  placeLabel: string | null
  time: string | null
  tsunami: boolean
  depth: number | null
}

export interface AskEnergyItem {
  id: string
  intervalFrom: string
  forecast: number | null
  actual: number | null
  index: string | null
}

export interface AskFxItem {
  id: string
  date: string
  rate: number | null
  currency: { code: string }
}

export interface AskOracleData {
  hn: { total: number; items: AskHnItem[] }
  wiki: { total: number; items: AskWikiItem[] }
  weatherRows: { total: number; items: AskWeatherItem[] }
  weatherLocations: Array<{ name: string }>
  airRows: { total: number; items: AskAirItem[] }
  geoRows: { total: number; items: AskGeoItem[] }
  energyRows: { total: number; items: AskEnergyItem[] }
  fxRows: { total: number; items: AskFxItem[] }
  fxChange: { changePct: number | null }
}

export interface AskOracleVariables {
  term?: string | null
  location?: string | null
  currency?: string | null
  /** Поисковый терм секции землетрясений: вопрос без служебных слов. */
  quakeTerm?: string | null
}

/** Строка ответа: что показать и куда она ведёт. */
export interface AskRow {
  key: string
  title: string
  meta: string | null
  href: string
}

export interface AskSectionResult {
  /** Число совпадений в источнике. */
  total: number
  /** До ASK_SECTION_LIMIT строк. */
  rows: AskRow[]
}

/** Переменная запроса: объявление в документе и значение из вопроса. */
export interface AskVariable {
  name: string
  /** GraphQL-тип, например «String». */
  type: string
  value: (question: string) => string | null
}

export interface AskSection {
  id: string
  /** Заголовок секции в ответе. */
  title: string
  /** Подграфа, откуда секция берёт данные: для строки фактов о числе подграф. */
  subgraph: string
  /** Фрагмент запроса: поля корня с алиасами. */
  selection: string
  variables?: readonly AskVariable[]
  /** Преобразование ответа в строки секции. */
  pick: (data: AskOracleData, question: string) => AskSectionResult
}

// ---------- Распознавание вопроса ----------

/** Вопрос как поисковый терм для ленты и вики. */
export function askTerm(question: string): string {
  return question.trim()
}

/**
 * Локации погоды: слова, по которым локация узнаётся в вопросе, и ключ
 * фильтра. Имя локации в ответе валидируется по тем же словам, поэтому
 * регистр и язык имени в базе не важны.
 */
const WEATHER_LOCATIONS: ReadonlyArray<{ patterns: readonly string[]; key: string }> = [
  { patterns: ['минск', 'minsk'], key: 'minsk' },
  { patterns: ['варшав', 'warsaw', 'warszawa'], key: 'warsaw' },
]

/** Локация погоды в вопросе или null, если вопрос не про погоду. */
export function askLocation(question: string): string | null {
  const lower = question.toLowerCase()
  const found = WEATHER_LOCATIONS.find((entry) =>
    entry.patterns.some((pattern) => lower.includes(pattern)),
  )
  return found?.key ?? null
}

/** Имя локации из ответа, узнанное по словарю локации. */
function locationName(names: ReadonlyArray<{ name: string }>, key: string): string | null {
  const entry = WEATHER_LOCATIONS.find((candidate) => candidate.key === key)
  if (!entry) {
    return null
  }
  const match = names.find((candidate) =>
    entry.patterns.some((pattern) => candidate.name.toLowerCase().includes(pattern)),
  )
  return match?.name ?? null
}

// ---------- Распознавание вопроса: землетрясения ----------

/**
 * Служебные слова вопроса, которые не участвуют в поиске по месту: виды
 * событий, время и предлоги. Сравнение по началу слова, чтобы «в Японии»
 * и «землетрясениях» гасились одним правилом.
 */
const QUAKE_STOP_STEMS: readonly string[] = [
  'землетрясени',
  'толч',
  'магнитуд',
  'эпицентр',
  'последн',
  'сильн',
  'произош',
  'случил',
  'недел',
  'сутки',
  'сегодня',
  'вчера',
  'очаг',
]

const QUAKE_STOP_WORDS: readonly string[] = [
  'в',
  'во',
  'на',
  'с',
  'со',
  'ко',
  'к',
  'по',
  'про',
  'из',
  'за',
  'у',
  'около',
  'рядом',
  'что',
  'где',
  'когда',
  'какой',
  'какие',
  'было',
  'были',
  'мире',
  'мира',
  'район',
  'районе',
  'побережье',
  'побережья',
  'берег',
  'берега',
  'берегов',
  'берегу',
]

/** Служебное слово вопроса? Точное совпадение или начало слова из стем-списка. */
function isQuakeStopWord(word: string): boolean {
  return QUAKE_STOP_WORDS.includes(word) || QUAKE_STOP_STEMS.some((stem) => word.startsWith(stem))
}

/**
 * Поисковый терм землетрясений: вопрос без служебных слов — «землетрясения
 * в Японии» даёт «японии», место ищет сервер по русскому названию и исходной
 * строке. Служебных слов не осталось — null, секция показывает свежие события.
 */
export function askQuakeTerm(question: string): string | null {
  const words = question
    .trim()
    .toLowerCase()
    .split(/\s+/u)
    .map((word) => word.replace(/[.,!?;:]+$/u, ''))
    .filter((word) => word.length > 0 && !isQuakeStopWord(word))
  return words.length > 0 ? words.join(' ') : null
}

// ---------- Распознавание вопроса: воздух, энергия, курсы ----------

/** Слова, после которых вопрос считается вопросом про воздух. */
const AIR_WORDS: readonly string[] = ['воздух', 'качеств', 'aqi', 'pm2', 'pm10', 'загрязн', 'смог']

/** Вопрос про качество воздуха? Локация добавляется отдельно через askLocation. */
export function askAirWord(question: string): boolean {
  const lower = question.toLowerCase()
  return AIR_WORDS.some((word) => lower.includes(word))
}

/** Слова про углеродоёмкость и генерацию. */
const ENERGY_WORDS: readonly string[] = [
  'энерг',
  'углерод',
  'электро',
  'киловатт',
  'квт',
  'генерац',
  'интенсивност',
]

/** Вопрос про энергию? */
export function askEnergyWord(question: string): boolean {
  const lower = question.toLowerCase()
  return ENERGY_WORDS.some((word) => lower.includes(word))
}

/**
 * Коды валют Frankfurter (Frankfurter, база евро; EUR — сама база, котировок
 * EUR → EUR нет, поэтому в распознавании её нет).
 */
const FX_CODES: readonly string[] = [
  'AUD',
  'BRL',
  'CAD',
  'CHF',
  'CNY',
  'CZK',
  'DKK',
  'GBP',
  'HKD',
  'HUF',
  'IDR',
  'ILS',
  'INR',
  'ISK',
  'JPY',
  'KRW',
  'MXN',
  'MYR',
  'NOK',
  'NZD',
  'PHP',
  'PLN',
  'RON',
  'SEK',
  'SGD',
  'THB',
  'TRY',
  'USD',
  'ZAR',
]

const FX_CODE_TESTS: ReadonlyArray<{ code: string; test: RegExp }> = FX_CODES.map((code) => ({
  code,
  test: new RegExp(`\\b${code}\\b`, 'i'),
}))

/** Русские названия валют: доллар → USD и так далее. */
const FX_NAMED: ReadonlyArray<{ patterns: readonly string[]; code: string }> = [
  { patterns: ['доллар'], code: 'USD' },
  { patterns: ['фунт'], code: 'GBP' },
  { patterns: ['злот'], code: 'PLN' },
  { patterns: ['франк'], code: 'CHF' },
  { patterns: ['юан'], code: 'CNY' },
  { patterns: ['иен', 'йен'], code: 'JPY' },
  { patterns: ['лир'], code: 'TRY' },
  { patterns: ['крон'], code: 'NOK' },
]

/** Валюта в вопросе: латинский код или русское название; null — валюты нет. */
export function askCurrency(question: string): string | null {
  const found = FX_CODE_TESTS.find((entry) => entry.test.test(question))
  if (found) {
    return found.code
  }
  const lower = question.toLowerCase()
  const named = FX_NAMED.find((entry) => entry.patterns.some((pattern) => lower.includes(pattern)))
  return named?.code ?? null
}

/** Слова про курсы: «курс евро» отвечает секцией всех валют к базе. */
const FX_WORDS: readonly string[] = [
  'курс',
  'валют',
  'евро',
  'доллар',
  'фунт',
  'злот',
  'франк',
  'юан',
  'иен',
  'йен',
  'лир',
  'крон',
]

/** Вопрос про курсы валют? */
export function askFxWord(question: string): boolean {
  if (askCurrency(question) != null) {
    return true
  }
  const lower = question.toLowerCase()
  return FX_WORDS.some((word) => lower.includes(word))
}

// ---------- Реестр секций ----------

const STORY_POINTS: [string, string, string] = ['очко', 'очка', 'очков']
const STORY_COMMENTS: [string, string, string] = ['комментарий', 'комментария', 'комментариев']
const WIKI_VIEWS: [string, string, string] = ['просмотр', 'просмотра', 'просмотров']
const WIKI_DAYS: [string, string, string] = ['день', 'дня', 'дней']

export const askSections: readonly AskSection[] = [
  {
    id: 'hn',
    title: 'Hacker News',
    subgraph: 'hn',
    selection: `
  hn: hnStories(filter: { search: $term }, order: POINTS_DESC, limit: ${ASK_SECTION_LIMIT}) {
    total
    items {
      id
      title
      points
      comments
      createdAt
      author { name }
    }
  }`,
    variables: [{ name: 'term', type: 'String', value: askTerm }],
    pick: (data, question) => ({
      total: data.hn.total,
      rows: data.hn.items.map((story) => ({
        key: `hn-${story.id}`,
        title: story.title,
        meta: [
          formatCount(story.points ?? 0, STORY_POINTS),
          formatCount(story.comments ?? 0, STORY_COMMENTS),
          formatDateTime(story.createdAt) ?? '—',
          story.author.name,
        ].join(' · '),
        href: sourceHash('hn', { search: askTerm(question) }),
      })),
    }),
  },
  {
    id: 'wiki',
    title: 'Википедия',
    subgraph: 'wiki',
    selection: `
  wiki: wikiArticles(filter: { search: $term }, order: VIEWS_TOTAL_DESC, limit: ${ASK_SECTION_LIMIT}) {
    total
    items {
      id
      title
      viewsTotal
      daysTracked
    }
  }`,
    variables: [{ name: 'term', type: 'String', value: askTerm }],
    pick: (data, question) => ({
      total: data.wiki.total,
      rows: data.wiki.items.map((article) => ({
        key: `wiki-${article.id}`,
        title: article.title.replaceAll('_', ' '),
        meta: `${formatCount(article.viewsTotal, WIKI_VIEWS)} за ${formatCount(article.daysTracked, WIKI_DAYS)}`,
        href: sourceHash('wiki', { search: askTerm(question) }),
      })),
    }),
  },
  {
    id: 'weather',
    title: 'Погода',
    subgraph: 'weather',
    // Погода ищет не по свободному тексту, а по локации: вопрос узнаёт «Минск»
    // и «Варшава», наблюдения приходят уже отфильтрованными тем же запросом.
    selection: `
  weatherLocations: weatherLocations { name }
  weatherRows: weatherObservations(
    filter: { location: $location },
    order: OBSERVED_AT_DESC,
    limit: ${ASK_SECTION_LIMIT}
  ) {
    total
    items {
      observedAt
      temperature
      humidity
      windSpeed
      location { name }
    }
  }`,
    variables: [{ name: 'location', type: 'String', value: askLocation }],
    pick: (data, question) => {
      const key = askLocation(question)
      const name = key == null ? null : locationName(data.weatherLocations, key)
      if (name == null) {
        return { total: 0, rows: [] }
      }
      return {
        total: data.weatherRows.total,
        rows: data.weatherRows.items
          .filter((observation) => observation.location.name === name)
          .map((observation) => ({
            key: `weather-${observation.location.name}-${observation.observedAt}`,
            title: `${locationLabel(observation.location.name)} · ${
              formatLocationTime(observation.observedAt) ?? observation.observedAt
            }`,
            meta: [
              formatTemperature(observation.temperature),
              observation.humidity == null
                ? null
                : `влажность ${formatFraction(observation.humidity, 0)} %`,
              observation.windSpeed == null
                ? null
                : `ветер ${formatFraction(observation.windSpeed, 1)} м/с`,
            ]
              .filter((part): part is string => part != null)
              .join(' · '),
            href: sourceHash('weather'),
          })),
      }
    },
  },
  {
    id: 'air',
    title: 'Качество воздуха',
    subgraph: 'weather',
    // Воздух живёт в той же подграфе, что и погода: локация берётся из того же
    // вопроса, а список локаций в ответе уже есть у секции «Погода».
    selection: `
  airRows: airObservations(
    filter: { location: $location },
    order: EUROPEAN_AQI_DESC,
    limit: ${ASK_SECTION_LIMIT}
  ) {
    total
    items {
      id
      observedAt
      pm25
      europeanAqi
      location { name }
    }
  }`,
    pick: (data, question) => {
      const key = askLocation(question)
      if (key == null || !askAirWord(question)) {
        return { total: 0, rows: [] }
      }
      const name = locationName(data.weatherLocations, key)
      if (name == null) {
        return { total: 0, rows: [] }
      }
      return {
        total: data.airRows.total,
        rows: data.airRows.items
          .filter((row) => row.location.name === name)
          .map((row) => ({
            key: `air-${row.id}`,
            title: `${locationLabel(row.location.name)} · ${
              formatLocationTime(row.observedAt) ?? row.observedAt
            }`,
            meta: [
              row.europeanAqi == null ? null : `индекс ${row.europeanAqi}`,
              row.pm25 == null ? null : `PM2,5 ${formatFraction(row.pm25, 1)}`,
            ]
              .filter((part): part is string => part != null)
              .join(' · '),
            href: sourceHash('air', { search: key }),
          })),
      }
    },
  },
  {
    id: 'geo',
    title: 'Землетрясения',
    subgraph: 'geo',
    // Место ищется на сервере и по русской строке, и по исходной: вопрос
    // «землетрясения в Японии» уходит туда как «японии», служебные слова
    // (вид события, предлоги, время) отрезает askQuakeTerm.
    selection: `
  geoRows: quakeEvents(filter: { search: $quakeTerm }, order: TIME_DESC, limit: ${ASK_SECTION_LIMIT}) {
    total
    items {
      id
      mag
      place
      placeLabel
      time
      tsunami
      depth
    }
  }`,
    variables: [{ name: 'quakeTerm', type: 'String', value: askQuakeTerm }],
    pick: (data, question) => {
      const term = askQuakeTerm(question)
      return {
        total: data.geoRows.total,
        rows: data.geoRows.items.map((event) => ({
          key: `geo-${event.id}`,
          title: event.placeLabel ?? event.place ?? 'Место не указано',
          meta: quakeMetaText(event),
          href: term == null ? sourceHash('geo') : sourceHash('geo', { search: term }),
        })),
      }
    },
  },
  {
    id: 'energy',
    title: 'Углеродоёмкость',
    subgraph: 'energy',
    selection: `
  energyRows: carbonIntervals(filter: { actualGte: 0 }, order: INTERVAL_DESC, limit: ${ASK_SECTION_LIMIT}) {
    total
    items {
      id
      intervalFrom
      forecast
      actual
      index
    }
  }`,
    pick: (data, question) => {
      if (!askEnergyWord(question)) {
        return { total: 0, rows: [] }
      }
      return {
        total: data.energyRows.total,
        rows: data.energyRows.items.map((row) => {
          const time = formatLocationTime(row.intervalFrom)
          return {
            key: `energy-${row.id}`,
            title: time != null ? `${time} UTC` : '—',
            meta: [
              `факт ${formatFraction(row.actual, 0)}`,
              `прогноз ${formatFraction(row.forecast, 0)} гCO₂/кВт·ч`,
              carbonIndexLabel(row.index),
            ]
              .filter((part): part is string => part != null)
              .join(' · '),
            href: sourceHash('energy'),
          }
        }),
      }
    },
  },
  {
    id: 'fx',
    title: 'Курсы ЕЦБ',
    subgraph: 'finance',
    selection: `
  fxRows: fxRates(filter: { currency: $currency }, order: DATE_DESC, limit: ${ASK_SECTION_LIMIT}) {
    total
    items {
      id
      date
      rate
      currency { code }
    }
  }
  fxChange: fxStats(currency: $currency, periodDays: 30) {
    changePct
  }`,
    variables: [{ name: 'currency', type: 'String', value: askCurrency }],
    pick: (data, question) => {
      if (!askFxWord(question)) {
        return { total: 0, rows: [] }
      }
      const currency = askCurrency(question)
      // «Курс евро» — это курсы всех валют к базе: фильтр остаётся пустым.
      const change = currency == null ? null : data.fxChange.changePct
      return {
        total: data.fxRows.total,
        rows: data.fxRows.items.map((row) => ({
          key: `fx-${row.id}`,
          title: currency == null ? row.currency.code : (formatDate(row.date) ?? row.date),
          meta: [
            formatFraction(row.rate, 4),
            currency == null ? fxDayText(row.date) : null,
            change == null ? null : `${formatPercent(change)} за 30 дней`,
          ]
            .filter((part): part is string => part != null)
            .join(' · '),
          href: sourceHash('finance', currency == null ? undefined : { search: currency }),
        })),
      }
    },
  },
]

// ---------- Сборка запроса ----------

/**
 * Один GraphQL-документ из реестра: выборки секций идут подряд, переменные
 * секций собираются без повторов.
 */
export function buildAskQueryString(sections: readonly AskSection[]): string {
  const variables = new Map<string, string>()
  const fields: string[] = []
  for (const section of sections) {
    for (const variable of section.variables ?? []) {
      if (!variables.has(variable.name)) {
        variables.set(variable.name, variable.type)
      }
    }
    fields.push(section.selection.trim())
  }
  const header = [...variables].map(([name, type]) => `$${name}: ${type}`).join(', ')
  return `query AskOracle(${header}) {\n${fields.join('\n')}\n}`
}

/**
 * Переменные одного запроса по вопросу: значение задаёт первая секция,
 * объявившая переменную.
 */
export function buildAskVariables(
  sections: readonly AskSection[],
  question: string,
): AskOracleVariables {
  const variables: Record<string, string | null> = {}
  for (const section of sections) {
    for (const variable of section.variables ?? []) {
      if (!(variable.name in variables)) {
        variables[variable.name] = variable.value(question)
      }
    }
  }
  return variables
}

/** Число подграф, которых касается документ: уникальные подграфы секций реестра. */
export function countAskSubgraphs(sections: readonly AskSection[]): number {
  return new Set(sections.map((section) => section.subgraph)).size
}

/** Секции ответа: реестр × ответ × вопрос. */
export function collectAskSections(
  sections: readonly AskSection[],
  data: AskOracleData,
  question: string,
): Array<{ section: AskSection; result: AskSectionResult }> {
  return sections.map((section) => ({ section, result: section.pick(data, question) }))
}
