import { getDb } from '../../db.js'
import { MACRO } from '../config.js'
import { fetchJson } from '../http.js'

/** Мета-страница ответа World Bank API v2. */
interface WorldBankMeta {
  page: number
  pages: number
  total: number
}

/** Строка данных ответа World Bank API v2 (country/all/indicator/{code}). */
export interface WorldBankIndicatorRow {
  countryiso3code: string
  /** Год в виде строки, '1990'…'2026'. */
  date: string
  value: number | null
}

export interface MacroRow {
  indicator: string
  countryCode: string
  year: number
  value: number
}

const API = 'https://api.worldbank.org/v2/country/all/indicator'

/**
 * Строки ответа World Bank → записи макропоказателя. Пропуски в данных —
 * норма годового ряда: строки без значения и без кода страны не хранятся
 * (поэтому «данные до» — это max(year), любой сохранённый год имеет значение).
 */
export function buildMacroRows(indicator: string, rows: WorldBankIndicatorRow[]): MacroRow[] {
  const result: MacroRow[] = []
  for (const row of rows) {
    if (row.countryiso3code === '') {
      continue
    }
    if (typeof row.value !== 'number' || !Number.isFinite(row.value)) {
      continue
    }
    const year = Number(row.date)
    if (!Number.isInteger(year)) {
      continue
    }
    result.push({ indicator, countryCode: row.countryiso3code, year, value: row.value })
  }
  return result
}

/** Последний год окна: текущий год по UTC (год WDI закрывается по мере публикации). */
export function macroEndYear(now: Date = new Date()): number {
  return now.getUTCFullYear()
}

/**
 * Макропоказатели World Bank API v2 по всем экономикам (страны и агрегаты),
 * годы с 1990 по текущий. Страницы читаются по meta.pages (обычно одна:
 * ~10 000 строк на показатель при per_page = 20 000). Данные годовые, частота
 * раз в сутки — свежего окна не нужно, каждый прогон переписывает значения
 * через upsert по (indicator, country_code, year): пересмотренные значения
 * заменяют старые, как у землетрясений.
 */
export async function collectMacro(): Promise<{ inserted: number; updated: number }> {
  const db = getDb()
  const countBefore = (db.prepare('SELECT count(*) AS c FROM macro_values').get() as { c: number })
    .c
  const upsert = db.prepare(`
    INSERT INTO macro_values (indicator, country_code, year, value)
    VALUES (@indicator, @countryCode, @year, @value)
    ON CONFLICT (indicator, country_code, year) DO UPDATE SET
      value = excluded.value
  `)
  const writeChunk = db.transaction((rows: MacroRow[]) => {
    for (const row of rows) {
      upsert.run(row)
    }
  })

  const date = `${MACRO.startYear}:${macroEndYear()}`
  let processed = 0
  for (const indicator of MACRO.indicators) {
    let page = 1
    for (;;) {
      const url = new URL(`${API}/${indicator}`)
      url.searchParams.set('format', 'json')
      url.searchParams.set('date', date)
      url.searchParams.set('per_page', String(MACRO.perPage))
      url.searchParams.set('page', String(page))
      const [meta, data] = await fetchJson<[WorldBankMeta, WorldBankIndicatorRow[]]>(url.toString())
      const rows = buildMacroRows(indicator, data ?? [])
      writeChunk(rows)
      processed += rows.length
      const pages = Number.isInteger(meta?.pages) && meta.pages > 0 ? meta.pages : page
      page += 1
      if (page > pages) {
        break
      }
    }
  }

  const countAfter = (db.prepare('SELECT count(*) AS c FROM macro_values').get() as { c: number }).c
  const inserted = countAfter - countBefore
  return { inserted, updated: processed - inserted }
}
