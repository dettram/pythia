/**
 * Our World in Data (`src-owid`, CC BY 4.0): CSV-экспорт графиков grapher.
 * Один график — один запрос, файл отдаёт всю историю сразу (история
 * «кусками» не нужна, как у SILSO). Форма: `Entity,Code,Year,<значение>` —
 * имя четвёртой колонки у каждого графика своё ('Renewables', 'Nuclear'…),
 * парсер читает её по позиции. Строки без кода (агрегаты графиков:
 * «World», «ASEAN (Ember)») и без числа не хранятся — код уже ISO 3.
 */

import { getDb } from '../../db.js'
import { OWID } from '../config.js'

export interface OwidRow {
  indicator: string
  countryCode: string
  year: number
  value: number
}

/**
 * CSV-файл графика → записи показателя. Значение — четвёртая колонка,
 * год — третья, код страны (ISO 3) — вторая; строка заголовка, агрегаты
 * без кода и неполные строки пропускаются.
 */
export function buildOwidRows(indicator: string, csv: string): OwidRow[] {
  const rows: OwidRow[] = []
  const lines = csv.trim().split('\n')
  for (const [index, line] of lines.entries()) {
    // первая строка — заголовок; пустые строки пропускаем
    if (index === 0 || line.trim().length === 0) {
      continue
    }
    const cells = line.split(',')
    const code = cells[1]?.trim() ?? ''
    const yearRaw = cells[2]?.trim() ?? ''
    const valueRaw = cells[3]?.trim() ?? ''
    // Пустая ячейка значения — пропуск данных, а не ноль.
    if (
      code.length === 0 ||
      yearRaw.length === 0 ||
      valueRaw.length === 0 ||
      !Number.isInteger(Number(yearRaw)) ||
      !Number.isFinite(Number(valueRaw))
    ) {
      continue
    }
    rows.push({ indicator, countryCode: code, year: Number(yearRaw), value: Number(valueRaw) })
  }
  return rows
}

/**
 * fetch c повторами для CSV — повторяет семантику fetchJson (сетевые
 * ошибки, таймауты, 5xx и 429 — повторяем; 404 и остальные 4xx — сразу
 * наружу). Отдельная копия нужна под текст: http.ts отдаёт только JSON.
 */
async function fetchCsv(url: string, attempts = 3): Promise<string> {
  let lastError: unknown
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { 'user-agent': 'Pythia/0.1 (lab: client-server GraphQL app)' },
        signal: AbortSignal.timeout(60_000),
      })
      if (!response.ok) {
        if (response.status >= 500 || response.status === 429) {
          throw new Error(`HTTP ${response.status}: ${url}`)
        }
        const error = new Error(`HTTP ${response.status}: ${url}`)
        error.name = 'PermanentHttpError'
        throw error
      }
      return await response.text()
    } catch (error) {
      if (error instanceof Error && error.name === 'PermanentHttpError') {
        throw error
      }
      lastError = error
      if (attempt < attempts) {
        await new Promise((resolvePause) => setTimeout(resolvePause, 500 * 2 ** (attempt - 1)))
      }
    }
  }
  throw lastError
}

/**
 * Три графика OWID целиком за прогон: CSV (~0,2 МБ на график) разбирается
 * и пишется транзакцией на график; пересмотренные значения заменяют
 * прежние через upsert по (indicator, country_code, year), как у макро.
 */
export async function collectOwid(): Promise<{ inserted: number; updated: number }> {
  const db = getDb()
  const countBefore = (db.prepare('SELECT count(*) AS c FROM owid_values').get() as { c: number }).c
  const upsert = db.prepare(`
    INSERT INTO owid_values (indicator, country_code, year, value)
    VALUES (@indicator, @countryCode, @year, @value)
    ON CONFLICT (indicator, country_code, year) DO UPDATE SET
      value = excluded.value
  `)
  const writeChunk = db.transaction((rows: OwidRow[]) => {
    for (const row of rows) {
      upsert.run(row)
    }
  })

  let processed = 0
  for (const chart of OWID.charts) {
    const csv = await fetchCsv(`${OWID.csvUrl}/${chart.slug}.csv`)
    const rows = buildOwidRows(chart.indicator, csv)
    writeChunk(rows)
    processed += rows.length
  }

  const countAfter = (db.prepare('SELECT count(*) AS c FROM owid_values').get() as { c: number }).c
  const inserted = countAfter - countBefore
  return { inserted, updated: processed - inserted }
}
