import { getDb } from '../../db.js'
import { SUNSPOTS } from '../config.js'

/**
 * SILSO — суточные числа солнечных пятен с 1818 года (Royal Observatory of
 * Belgium, свободное использование с атрибуцией). Один текстовый файл
 * (~76 тыс. строк, фиксированные колонки, разделители — пробелы):
 *
 *   1818  1 01 1818.001   -1  -1.0    0
 *   2026 11 30 2026.914   48   5.3   22 *
 *
 * Колонки: год, месяц, день, дробный год, число пятен, стандартное
 * отклонение, число станций, флаг-пометка у свежих строк. Значение −1 —
 * наблюдения нет (войны, ранние годы): день хранится с пустым значением,
 * чтобы сетка суток оставалась непрерывной.
 */

export interface SunspotRow {
  date: string
  sn: number | null
  std: number | null
  stations: number | null
}

/** Строка файла SILSO → запись; строка без даты пропускается. */
export function buildSunspotRows(text: string): SunspotRow[] {
  const rows: SunspotRow[] = []
  for (const line of text.split('\n')) {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 7) {
      continue
    }
    const year = Number(parts[0])
    const month = Number(parts[1])
    const day = Number(parts[2])
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
      continue
    }
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    // Дата должна существовать: 1818-02-30 и похожие строки не хранятся.
    const parsedMs = Date.parse(`${date}T00:00:00Z`)
    if (!Number.isFinite(parsedMs) || new Date(parsedMs).toISOString().slice(0, 10) !== date) {
      continue
    }
    const sn = Number(parts[4])
    const std = Number(parts[5])
    const stations = Number(parts[6])
    rows.push({
      date,
      sn: Number.isFinite(sn) && sn >= 0 ? sn : null,
      std: Number.isFinite(std) && std >= 0 ? std : null,
      stations: Number.isFinite(stations) && stations >= 0 ? Math.round(stations) : null,
    })
  }
  return rows
}

/**
 * fetch c повторами для текстового файла — повторяет семантику fetchJson
 * (сетевые ошибки, таймауты, 5xx и 429 — повторяем; 404 и остальные 4xx —
 * сразу наружу). Отдельная копия нужна под текст: http.ts отдаёт только JSON.
 */
async function fetchText(url: string, attempts = 3): Promise<string> {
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
 * Суточный ряд солнечных пятен одним файлом: разбирается целиком, записи
 * фиксируются кусками по rowsPerChunk — перезапуск процесса теряет не больше
 * одного куска. Файл SILSO обновляется раз в сутки и публикуется с лагом в
 * несколько дней, поэтому «ряд покрывает сегодня» — не единственный признак
 * свежести: прогон также пропускается, если последний успешный сбор источника
 * (журнал source_runs) был в пределах refreshHours — рестарт процесса не
 * перечитывает файл заново, плановые прогоны остаются лёгкими.
 */
export async function collectSunspots(): Promise<{ inserted: number; updated: number }> {
  const db = getDb()
  const today = new Date().toISOString().slice(0, 10)
  const until = (
    db.prepare('SELECT max(date) AS v FROM sunspot_number').get() as { v: string | null }
  ).v
  const fresh = until !== null && until >= today
  const lastOkRun = db
    .prepare(
      "SELECT finished_at FROM source_runs WHERE source_id = 'src-spaceweather' AND status = 'ok' AND finished_at IS NOT NULL ORDER BY id DESC LIMIT 1",
    )
    .get() as { finished_at: string | null } | undefined
  const lastOkMs = lastOkRun?.finished_at != null ? Date.parse(lastOkRun.finished_at) : Number.NaN
  const recentlyFetched =
    Number.isFinite(lastOkMs) && Date.now() - lastOkMs < SUNSPOTS.refreshHours * 3_600_000
  if (fresh || recentlyFetched) {
    return { inserted: 0, updated: 0 }
  }

  const countBefore = (
    db.prepare('SELECT count(*) AS c FROM sunspot_number').get() as { c: number }
  ).c
  const text = await fetchText(SUNSPOTS.url)
  const rows = buildSunspotRows(text)

  const upsert = db.prepare(`
    INSERT INTO sunspot_number (date, sn, std, stations)
    VALUES (@date, @sn, @std, @stations)
    ON CONFLICT (date) DO UPDATE SET
      sn = excluded.sn,
      std = excluded.std,
      stations = excluded.stations
  `)
  const writeChunk = db.transaction((chunk: SunspotRow[]) => {
    for (const row of chunk) {
      upsert.run(row)
    }
  })
  for (let index = 0; index < rows.length; index += SUNSPOTS.rowsPerChunk) {
    writeChunk(rows.slice(index, index + SUNSPOTS.rowsPerChunk))
  }

  const countAfter = (db.prepare('SELECT count(*) AS c FROM sunspot_number').get() as { c: number })
    .c
  const inserted = countAfter - countBefore
  return { inserted, updated: rows.length - inserted }
}
