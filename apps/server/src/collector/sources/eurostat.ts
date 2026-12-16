/**
 * Евростат (`src-eurostat`, политика повторного использования ЕС):
 * JSON-stat 2.0 dissemination API. Ряд фильтруется до одной размерности
 * (unit/s_adj/…) — остаются geo × time, все страны одним запросом;
 * `lastTimePeriod` отсчитывает окно от последнего периода набора
 * (`sinceTimePeriod` API не поддерживает — проверено живьём, даёт 400).
 *
 * Время наборов — 'YYYY-MM', 'YYYY-Qn', 'YYYY-Sn'; в хранилище — дата конца
 * периода, чтобы ряд ходил по лексикографическим окнам оракула. Коды geo —
 * в основном ISO 2, но есть свои (EL — Греция, UK — Британия) и союзы
 * (EU27_2020, EA21): соответствие — статичный словарь, неизвестные коды
 * пропускаются. Пропуски в значениях — норма: ячейки без числа не хранятся.
 */

import { getDb } from '../../db.js'
import { EUROSTAT } from '../config.js'
import { fetchJson } from '../http.js'

/** Категории размерности JSON-stat: код → позиция. */
interface JsonStatCategory {
  index: Record<string, number>
}

/** Набор JSON-stat 2.0 после фильтров. */
export interface JsonStatDataset {
  id: string[]
  size: number[]
  dimension: Record<string, { category: JsonStatCategory }>
  value: Record<string, number | null>
}

export interface EurostatRow {
  series: string
  geo: string
  time: string
  value: number
}

/**
 * Код geo Евростата → ISO 3 словаря оракула. Союзы идут по кодам
 * Всемирного банка (EUU — Евросоюз, EMU — еврозона, помечены aggregate);
 * EA19/EU28 и прочие устаревшие союзы не мапятся — смешивать ряды
 * разных составов союза нельзя. Сверено с живым списком une_rt_m
 * 08.12.2026 (EA21 «еврозона с 2026»).
 */
export const EUROSTAT_GEO_TO_ISO3: Record<string, string> = {
  AT: 'AUT',
  BE: 'BEL',
  BG: 'BGR',
  CH: 'CHE',
  CY: 'CYP',
  CZ: 'CZE',
  DE: 'DEU',
  DK: 'DNK',
  EE: 'EST',
  EL: 'GRC',
  ES: 'ESP',
  FI: 'FIN',
  FR: 'FRA',
  HR: 'HRV',
  HU: 'HUN',
  IE: 'IRL',
  IS: 'ISL',
  IT: 'ITA',
  LI: 'LIE',
  LT: 'LTU',
  LU: 'LUX',
  LV: 'LVA',
  MT: 'MLT',
  NL: 'NLD',
  NO: 'NOR',
  PL: 'POL',
  PT: 'PRT',
  RO: 'ROU',
  SE: 'SWE',
  SI: 'SVN',
  SK: 'SVK',
  UK: 'GBR',
  ME: 'MNE',
  MK: 'MKD',
  AL: 'ALB',
  RS: 'SRB',
  BA: 'BIH',
  MD: 'MDA',
  UA: 'UKR',
  GE: 'GEO',
  TR: 'TUR',
  US: 'USA',
  JP: 'JPN',
  XK: 'XKX',
  EU27_2020: 'EUU',
  EA21: 'EMU',
  EA20: 'EMU',
}

/** Последний день месяца: '2026-02' → '2026-02-28'. */
function lastDayOfMonth(year: number, month: number): string {
  const day = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/**
 * Метка периода Евростата → дата конца периода: '2025-12' → '2025-12-31',
 * '2026-Q3' → '2026-09-30', '2024-S2' → '2024-12-31'. Неизвестный формат —
 * null (строка не хранится).
 */
export function eurostatTimeToDate(time: string): string | null {
  // Месяц бывает и '2025-12', и '2025M12'; квартал и полугодие — с буквой.
  const match = /^(\d{4})-(?:(?:M|)(\d{2})|Q([1-4])|S([12]))$/.exec(time.trim())
  if (match == null) {
    return null
  }
  const year = Number(match[1])
  const month = match[2] == null ? Number.NaN : Number(match[2])
  if (Number.isFinite(month)) {
    return month >= 1 && month <= 12 ? lastDayOfMonth(year, month) : null
  }
  if (match[3] != null) {
    return lastDayOfMonth(year, Number(match[3]) * 3)
  }
  return lastDayOfMonth(year, match[4] === '1' ? 6 : 12)
}

/**
 * Разворачивает JSON-stat в строки (geo, time, значение). Размерности с
 * одним значением (фильтры) распутываются обратным кодированием плоского
 * индекса; значения без числа и geo вне словаря пропускаются.
 */
export function expandJsonStat(
  dataset: JsonStatDataset,
): Array<{ geo: string; time: string; value: number }> {
  const rows: Array<{ geo: string; time: string; value: number }> = []
  const dims = dataset.id ?? []
  const sizes = dataset.size ?? []
  const total = sizes.reduce((product, size) => product * size, 1)
  const codes: Array<Array<string | null>> = dims.map((dim, position) => {
    const index = dataset.dimension?.[dim]?.category?.index ?? {}
    const byPosition: Array<string | null> = new Array(sizes[position] ?? 0).fill(null)
    for (const [code, i] of Object.entries(index)) {
      if (Number.isInteger(i) && i >= 0 && i < byPosition.length) {
        byPosition[i] = code
      }
    }
    return byPosition
  })
  for (let flat = 0; flat < total; flat += 1) {
    const value = dataset.value?.[String(flat)]
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      continue
    }
    let remainder = flat
    const at: Record<string, string> = {}
    for (let position = dims.length - 1; position >= 0; position -= 1) {
      const size = sizes[position] ?? 1
      const index = remainder % size
      remainder = Math.floor(remainder / size)
      const code = codes[position]?.[index] ?? null
      if (code != null) {
        at[dims[position] ?? ''] = code
      }
    }
    const geo = EUROSTAT_GEO_TO_ISO3[at.geo ?? '']
    const time = eurostatTimeToDate(at.time ?? '')
    if (geo == null || time == null) {
      continue
    }
    rows.push({ geo, time, value })
  }
  return rows
}

/**
 * Четыре ряда Евростата целиком за прогон (по запросу на ряд, все страны
 * сразу): пересмотренные значения заменяют прежние через upsert по
 * (series, geo, time).
 */
export async function collectEurostat(): Promise<{ inserted: number; updated: number }> {
  const db = getDb()
  const countBefore = (
    db.prepare('SELECT count(*) AS c FROM eurostat_values').get() as { c: number }
  ).c
  const upsert = db.prepare(`
    INSERT INTO eurostat_values (series, geo, time, value)
    VALUES (@series, @geo, @time, @value)
    ON CONFLICT (series, geo, time) DO UPDATE SET
      value = excluded.value
  `)
  const writeChunk = db.transaction((rows: EurostatRow[]) => {
    for (const row of rows) {
      upsert.run(row)
    }
  })

  let processed = 0
  for (const series of EUROSTAT.series) {
    const url = new URL(`${EUROSTAT.api}/${series.dataset}`)
    url.searchParams.set('format', 'JSON')
    url.searchParams.set('lang', 'EN')
    for (const [key, value] of Object.entries(series.filters)) {
      url.searchParams.set(key, value)
    }
    url.searchParams.set('lastTimePeriod', String(series.lastPeriods))
    const dataset = await fetchJson<JsonStatDataset>(url.toString())
    const rows: EurostatRow[] = expandJsonStat(
      dataset ?? { id: [], size: [], dimension: {}, value: {} },
    ).map((row) => ({ series: series.id, geo: row.geo, time: row.time, value: row.value }))
    writeChunk(rows)
    processed += rows.length
  }

  const countAfter = (
    db.prepare('SELECT count(*) AS c FROM eurostat_values').get() as { c: number }
  ).c
  const inserted = countAfter - countBefore
  return { inserted, updated: processed - inserted }
}
