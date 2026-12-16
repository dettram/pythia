/**
 * Праздники Nager.Date (`src-holidays`, свободный API с атрибуцией):
 * государственные праздники по годам 2020…(текущий + 1) для всех стран,
 * что отдаёт `/AvailableCountries`. Поставщик работает с кодами ISO 2,
 * хранилище и словарь оракула — ISO 3, соответствие — статичный словарь
 * NAGER_ISO2_TO_ISO3 (сверено с кодами World Bank 08.12.2026; 24 мелкие
 * территории без кода ISO 3 пропускаются).
 *
 * Календарь года у поставщика меняется редко — «страна × год» запрашивается
 * повторно только если маркера сбора ещё нет или записей у него не оказалось
 * (следующий год мог ещё не быть опубликован), а текущий год освежается
 * каждым прогоном. Повторные значения заменяются через upsert.
 */

import { getDb } from '../../db.js'
import { HOLIDAYS } from '../config.js'
import { fetchJson, HttpNotFoundError } from '../http.js'
import { pause } from './history.js'

/** Страна в списке поставщика: код ISO 2 и английское название. */
export interface NagerCountry {
  countryCode: string
  name: string
}

/** Праздник ответа `/publicholidays/{год}/{код страны}`. */
export interface NagerHoliday {
  date: string
  localName: string | null
  name: string
  countryCode: string
  /** Коды регионов (провинций, земель): непустой — праздник региональный. */
  counties?: string[] | null
  types?: string[] | null
}

export interface HolidayRow {
  countryCode: string
  date: string
  name: string
  localName: string | null
  types: string | null
}

/**
 * ISO 2 (Nager.Date) → ISO 3 (словарь оракула). Сверено с живым списком
 * World Bank `/v2/country`: 181 страна из 204; без кода ISO 3 остаются
 * мелкие территории (Джерси, Ангилья, Ватикан…) — их страна-год не
 * запрашивается вовсе, чтобы не хранить недостижимые для оракула строки.
 */
export const NAGER_ISO2_TO_ISO3: Record<string, string> = {
  AD: 'AND',
  AG: 'ATG',
  AL: 'ALB',
  AM: 'ARM',
  AO: 'AGO',
  AR: 'ARG',
  AT: 'AUT',
  AU: 'AUS',
  AW: 'ABW',
  BA: 'BIH',
  BB: 'BRB',
  BD: 'BGD',
  BE: 'BEL',
  BF: 'BFA',
  BG: 'BGR',
  BH: 'BHR',
  BI: 'BDI',
  BJ: 'BEN',
  BM: 'BMU',
  BO: 'BOL',
  BR: 'BRA',
  BS: 'BHS',
  BW: 'BWA',
  BY: 'BLR',
  BZ: 'BLZ',
  CA: 'CAN',
  CD: 'COD',
  CF: 'CAF',
  CG: 'COG',
  CH: 'CHE',
  CI: 'CIV',
  CL: 'CHL',
  CM: 'CMR',
  CN: 'CHN',
  CO: 'COL',
  CR: 'CRI',
  CU: 'CUB',
  CV: 'CPV',
  CW: 'CUW',
  CY: 'CYP',
  CZ: 'CZE',
  DE: 'DEU',
  DJ: 'DJI',
  DK: 'DNK',
  DM: 'DMA',
  DO: 'DOM',
  DZ: 'DZA',
  EC: 'ECU',
  EE: 'EST',
  EG: 'EGY',
  ER: 'ERI',
  ES: 'ESP',
  ET: 'ETH',
  FI: 'FIN',
  FM: 'FSM',
  FO: 'FRO',
  FR: 'FRA',
  GA: 'GAB',
  GB: 'GBR',
  GD: 'GRD',
  GE: 'GEO',
  GH: 'GHA',
  GI: 'GIB',
  GL: 'GRL',
  GM: 'GMB',
  GN: 'GIN',
  GQ: 'GNQ',
  GR: 'GRC',
  GT: 'GTM',
  GW: 'GNB',
  GY: 'GUY',
  HK: 'HKG',
  HN: 'HND',
  HR: 'HRV',
  HT: 'HTI',
  HU: 'HUN',
  ID: 'IDN',
  IE: 'IRL',
  IM: 'IMN',
  IQ: 'IRQ',
  IS: 'ISL',
  IT: 'ITA',
  JM: 'JAM',
  JP: 'JPN',
  KE: 'KEN',
  KH: 'KHM',
  KI: 'KIR',
  KM: 'COM',
  KN: 'KNA',
  KR: 'KOR',
  KY: 'CYM',
  KZ: 'KAZ',
  LC: 'LCA',
  LI: 'LIE',
  LR: 'LBR',
  LS: 'LSO',
  LT: 'LTU',
  LU: 'LUX',
  LV: 'LVA',
  LY: 'LBY',
  MA: 'MAR',
  MC: 'MCO',
  MD: 'MDA',
  ME: 'MNE',
  MF: 'MAF',
  MG: 'MDG',
  MH: 'MHL',
  MK: 'MKD',
  ML: 'MLI',
  MN: 'MNG',
  MP: 'MNP',
  MR: 'MRT',
  MT: 'MLT',
  MW: 'MWI',
  MX: 'MEX',
  MZ: 'MOZ',
  NA: 'NAM',
  NC: 'NCL',
  NE: 'NER',
  NG: 'NGA',
  NI: 'NIC',
  NL: 'NLD',
  NO: 'NOR',
  NR: 'NRU',
  NZ: 'NZL',
  PA: 'PAN',
  PE: 'PER',
  PF: 'PYF',
  PG: 'PNG',
  PH: 'PHL',
  PL: 'POL',
  PR: 'PRI',
  PT: 'PRT',
  PW: 'PLW',
  PY: 'PRY',
  RO: 'ROU',
  RS: 'SRB',
  RU: 'RUS',
  RW: 'RWA',
  SB: 'SLB',
  SC: 'SYC',
  SD: 'SDN',
  SE: 'SWE',
  SG: 'SGP',
  SI: 'SVN',
  SK: 'SVK',
  SL: 'SLE',
  SM: 'SMR',
  SN: 'SEN',
  SO: 'SOM',
  SR: 'SUR',
  SS: 'SSD',
  ST: 'STP',
  SV: 'SLV',
  SX: 'SXM',
  SY: 'SYR',
  SZ: 'SWZ',
  TC: 'TCA',
  TD: 'TCD',
  TG: 'TGO',
  TN: 'TUN',
  TO: 'TON',
  TR: 'TUR',
  TT: 'TTO',
  TV: 'TUV',
  TZ: 'TZA',
  UA: 'UKR',
  UG: 'UGA',
  US: 'USA',
  UY: 'URY',
  VC: 'VCT',
  VE: 'VEN',
  VG: 'VGB',
  VI: 'VIR',
  VN: 'VNM',
  VU: 'VUT',
  WS: 'WSM',
  YE: 'YEM',
  ZA: 'ZAF',
  ZM: 'ZMB',
  ZW: 'ZWE',
}

/**
 * Ответ поставщика → записи хранилища: страна — ISO 3, типы — JSON-строкой.
 * Два уровня отсечения — вопрос о праздниках страны про общенациональные
 * нерабочие дни:
 *  - региональные строки (список counties — дни отдельных провинций и
 *    земель) не хранятся, иначе у федераций счёт разрастается (Канада-2027:
 *    31 строка вместо 8 — проверено живьём);
 *  - памятные и профессиональные даты (types без «Public» — «День учителя»,
 *    «День пожарного») не хранятся: у Латвии-2027 их 33 из 49.
 */
export function buildHolidayRows(countryCode3: string, holidays: NagerHoliday[]): HolidayRow[] {
  const rows: HolidayRow[] = []
  for (const holiday of holidays) {
    if (typeof holiday.date !== 'string' || holiday.date.length === 0) {
      continue
    }
    if (typeof holiday.name !== 'string' || holiday.name.length === 0) {
      continue
    }
    if (Array.isArray(holiday.counties) && holiday.counties.length > 0) {
      continue
    }
    if (
      Array.isArray(holiday.types) &&
      holiday.types.length > 0 &&
      !holiday.types.includes('Public')
    ) {
      continue
    }
    const localName =
      typeof holiday.localName === 'string' && holiday.localName.length > 0
        ? holiday.localName
        : null
    const types =
      Array.isArray(holiday.types) && holiday.types.length > 0
        ? JSON.stringify(holiday.types)
        : null
    rows.push({
      countryCode: countryCode3,
      date: holiday.date,
      name: holiday.name,
      localName,
      types,
    })
  }
  return rows
}

/** Годы окна праздников: с первого года истории по следующий после текущего. */
export function holidayYears(now: Date = new Date()): number[] {
  const last = now.getUTCFullYear() + 1
  const years: number[] = []
  for (let year = HOLIDAYS.firstYear; year <= last; year += 1) {
    years.push(year)
  }
  return years
}

/**
 * Какие «страна × год» запросить: без маркера — всегда; текущий год — каждым
 * прогоном; будущие годы без записей — пока календарь не опубликуют (маркер
 * с пустым ответом не затыкает их навсегда). Собранное и исторические годы
 * без записей не перекачиваются.
 */
export function planHolidayFetches(input: {
  countries: string[]
  years: number[]
  /** Маркеры прошлых успешных запросов: 'CODE:год' → метка запроса. */
  markers: Record<string, string>
  /** «Страна:год», у которых записей нет (календарь ещё не опубликован). */
  emptyPairs: ReadonlySet<string>
  currentYear: number
}): Array<{ countryCode: string; year: number }> {
  const planned: Array<{ countryCode: string; year: number }> = []
  for (const countryCode of input.countries) {
    for (const year of input.years) {
      const pair = `${countryCode}:${year}`
      const marker = input.markers[pair]
      const awaitingPublication = year > input.currentYear && input.emptyPairs.has(pair)
      if (marker == null || year === input.currentYear || awaitingPublication) {
        planned.push({ countryCode, year })
      }
    }
  }
  return planned
}

/**
 * Праздники по всем странам поставщика: список стран одним запросом, затем
 * по плановым парам «страна × год». Одиночный 404 (у территории нет года)
 * считается «записей нет»: маркер пишется, прогон продолжается; сетевые
 * сбои и 5xx — наружу, отказ роняет прогон целиком (следующий продолжит
 * с собранного — маркеры уже стоят).
 */
export async function collectHolidays(): Promise<{ inserted: number; updated: number }> {
  const db = getDb()
  const countBefore = (db.prepare('SELECT count(*) AS c FROM holiday_days').get() as { c: number })
    .c
  const upsert = db.prepare(`
    INSERT INTO holiday_days (country_code, date, name, local_name, holiday_types)
    VALUES (@countryCode, @date, @name, @localName, @types)
    ON CONFLICT (country_code, date, name) DO UPDATE SET
      local_name = excluded.local_name,
      holiday_types = excluded.holiday_types
  `)
  const mark = db.prepare(
    `INSERT INTO holiday_fetch (country_code, year, fetched_at)
     VALUES (?, ?, ?)
     ON CONFLICT (country_code, year) DO UPDATE SET fetched_at = excluded.fetched_at`,
  )
  const writeCountryYear = db.transaction(
    (rows: HolidayRow[], countryCode: string, year: number) => {
      for (const row of rows) {
        upsert.run(row)
      }
      mark.run(countryCode, year, new Date().toISOString())
    },
  )

  const countries = await fetchJson<NagerCountry[]>(`${HOLIDAYS.url}/AvailableCountries`)
  const iso3: string[] = []
  for (const country of countries ?? []) {
    const mapped = NAGER_ISO2_TO_ISO3[country.countryCode]
    if (mapped != null) {
      iso3.push(mapped)
    }
  }

  const markers: Record<string, string> = {}
  for (const row of db
    .prepare('SELECT country_code, year, fetched_at FROM holiday_fetch')
    .all() as Array<{ country_code: string; year: number; fetched_at: string }>) {
    markers[`${row.country_code}:${row.year}`] = row.fetched_at
  }
  const collected = new Set(
    (
      db
        .prepare('SELECT DISTINCT country_code, substr(date, 1, 4) AS year FROM holiday_days')
        .all() as Array<{ country_code: string; year: string }>
    ).map((row) => `${row.country_code}:${row.year}`),
  )
  const plan = planHolidayFetches({
    countries: iso3,
    years: holidayYears(),
    markers,
    emptyPairs: new Set(
      [...new Set(iso3.flatMap((code) => holidayYears().map((year) => `${code}:${year}`)))].filter(
        (pair) => !collected.has(pair),
      ),
    ),
    currentYear: new Date().getUTCFullYear(),
  })

  let processed = 0
  const byIso2 = new Map(
    countries.map((country) => [
      NAGER_ISO2_TO_ISO3[country.countryCode] ?? '',
      country.countryCode,
    ]),
  )
  for (const [index, job] of plan.entries()) {
    if (index > 0) {
      await pause(HOLIDAYS.requestPauseMs)
    }
    const iso2 = byIso2.get(job.countryCode)
    if (iso2 == null) {
      continue
    }
    let holidays: NagerHoliday[]
    try {
      holidays = await fetchJson<NagerHoliday[]>(
        `${HOLIDAYS.url}/publicholidays/${job.year}/${iso2}`,
      )
    } catch (error) {
      // У территории нет такого года — считаем «записей нет», маркер ставим.
      if (error instanceof HttpNotFoundError) {
        writeCountryYear([], job.countryCode, job.year)
        continue
      }
      throw error
    }
    const rows = buildHolidayRows(job.countryCode, holidays ?? [])
    writeCountryYear(rows, job.countryCode, job.year)
    processed += rows.length
  }

  const countAfter = (db.prepare('SELECT count(*) AS c FROM holiday_days').get() as { c: number }).c
  const inserted = countAfter - countBefore
  return { inserted, updated: processed - inserted }
}
