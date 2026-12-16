/**
 * Словари пользовательских подписей. Значения из данных («REST», «en.wikipedia»,
 * «minsk», «ok») переводятся в русский текст в одном месте; незнакомое значение
 * показывается как в данных. Без React — только преобразования, их покрывает
 * labels.test.ts.
 */

// ---------- Типы источников ----------

export const SOURCE_KIND_LABELS: Record<string, string> = {
  REST: 'REST API',
  OPEN_API: 'открытый API',
  OPEN_DATA: 'открытые данные',
  RSS: 'RSS-лента',
}

/** Тип источника бейджем: «REST», «OPEN_API» → «REST API», «открытый API». */
export function sourceKindLabel(kind: string): string {
  return SOURCE_KIND_LABELS[kind] ?? kind
}

// ---------- Проекты Википедии ----------

export const WIKI_PROJECT_LABELS: Record<string, string> = {
  'en.wikipedia': 'Английская Википедия',
  'ru.wikipedia': 'Русская Википедия',
}

/** Проект Википедии в шапке и переключателе; незнакомый — как в данных. */
export function wikiProjectLabel(project: string): string {
  return WIKI_PROJECT_LABELS[project] ?? project
}

// ---------- Локации погоды и воздуха ----------

export const LOCATION_LABELS: Record<string, string> = {
  minsk: 'Минск',
  warsaw: 'Варшава',
  vilnius: 'Вильнюс',
  riga: 'Рига',
  tallinn: 'Таллин',
  kyiv: 'Киев',
  moscow: 'Москва',
  berlin: 'Берлин',
  prague: 'Прага',
  vienna: 'Вена',
  budapest: 'Будапешт',
  bucharest: 'Бухарест',
  sofia: 'София',
  stockholm: 'Стокгольм',
  helsinki: 'Хельсинки',
}

/** Локация в фильтрах и таблицах: «minsk» → «Минск»; незнакомая — как в данных. */
export function locationLabel(name: string): string {
  return LOCATION_LABELS[name] ?? name
}

// ---------- Названия источников ----------

/** Названия источников на общем экране по каталогу оракула, ключ — адрес (#source/<id>). */
export const SOURCE_TITLE_LABELS: Record<string, string> = {
  forecast: 'Прогноз погоды',
  worldbank: 'Макропоказатели',
  spaceweather: 'Космическая погода',
  eurostat: 'Евростат',
  owid: 'Энергетика мира',
  holidays: 'Праздники',
  oslo: 'Велопрокат Осло',
}

/** Название источника по адресу: «forecast» → «Прогноз погоды»; незнакомое — как в адресе. */
export function sourceTitleLabel(id: string): string {
  return SOURCE_TITLE_LABELS[id] ?? id
}

// ---------- Состояния базы на «Мониторинге» ----------

/** Состояние базы подграфы: ok → «в порядке», unknown → «неизвестно», иное — «сбой». */
export function dbStatusLabel(db: string): string {
  if (db === 'ok') {
    return 'в порядке'
  }
  return db === 'unknown' ? 'неизвестно' : 'сбой'
}

// ---------- Строки фактов ----------

/** Формы «источников» для строк фактов: «Источник», а не «подграфа». */
export const SOURCE_COUNT_FORMS: [string, string, string] = ['источник', 'источника', 'источников']
