import { getDb } from '../../db.js'
import { FX } from '../config.js'
import { fetchJson } from '../http.js'
import type { CollectOptions } from '../cadence.js'
import { chunkRanges } from './open-meteo.js'
import { loadHistoryChunks, pause } from './history.js'

interface FrankfurterResponse {
  base?: string
  start_date?: string
  end_date?: string
  rates: Record<string, Record<string, number | null>>
}

export interface FxRow {
  date: string
  base: string
  currency: string
  rate: number | null
}

/** Идентификатор курса в графе: 'дата:база:валюта'. */
export function fxRateId(date: string, base: string, currency: string): string {
  return `${date}:${base}:${currency}`
}

/** Разворачивает дневник Frankfurter в плоские строки, по дате и валюте. */
export function buildFxRows(payload: FrankfurterResponse, fallbackBase: string = FX.base): FxRow[] {
  const rows: FxRow[] = []
  const base = payload.base ?? fallbackBase
  for (const [date, currencies] of Object.entries(payload.rates)) {
    for (const [currency, rate] of Object.entries(currencies)) {
      rows.push({ date, base, currency, rate: rate ?? null })
    }
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.currency.localeCompare(b.currency))
}

/**
 * Курсы ЕЦБ через Frankfurter: история с 1999-01-04 годовыми кусками —
 * ~30 валют за рабочий день; выходные и праздники просто отсутствуют в
 * дневнике («день без котировок» — норма). Повторный сбор освежает те же
 * строки через upsert по (date, base, currency). Плановый прогон передаёт
 * startDate — последние 30 суток вместо всей истории.
 *
 * Дозагрузка глубины идёт после свежего окна: годовые куски назад от
 * минимальной даты в таблице до 1999-01-04, не больше historyChunksPerRun
 * за прогон — перезапущенный процесс продолжает с недостающей даты.
 * Между любыми запросами пауза: Frankfurter просит не больше запроса в секунду.
 */
export async function collectFx(
  options: CollectOptions = {},
): Promise<{ inserted: number; updated: number }> {
  const db = getDb()
  const countBefore = (db.prepare('SELECT count(*) AS c FROM fx_rates').get() as { c: number }).c
  const upsert = db.prepare(`
    INSERT INTO fx_rates (date, base, currency, rate)
    VALUES (@date, @base, @currency, @rate)
    ON CONFLICT (date, base, currency) DO UPDATE SET
      rate = excluded.rate
  `)
  const writeChunk = db.transaction((rows: FxRow[]) => {
    for (const row of rows) {
      upsert.run(row)
    }
  })
  const loadRange = async (rangeStart: string, rangeEnd: string): Promise<number> => {
    const url = new URL(`https://api.frankfurter.dev/v1/${rangeStart}..${rangeEnd}`)
    url.searchParams.set('base', FX.base)
    const payload = await fetchJson<FrankfurterResponse>(url.toString())
    const rows = buildFxRows(payload)
    writeChunk(rows)
    return rows.length
  }

  let processed = 0
  const today = new Date().toISOString().slice(0, 10)
  const startDate = options.startDate ?? FX.startDate
  const ranges = chunkRanges(startDate, today, FX.chunkDays)
  for (const [index, [chunkStart, endDate]] of ranges.entries()) {
    if (index > 0) {
      await pause(FX.requestPauseMs)
    }
    processed += await loadRange(chunkStart, endDate)
  }

  // Строки кусков уже учтены в processed внутри loadChunk; возвращённое число
  // кусков к счётчику строк не прибавляется.
  await loadHistoryChunks({
    chunksPerRun: FX.historyChunksPerRun,
    pauseMs: FX.requestPauseMs,
    targetDate: FX.startDate,
    chunkDays: FX.chunkDays,
    minDate: () =>
      (db.prepare('SELECT min(date) AS v FROM fx_rates').get() as { v: string | null }).v,
    loadChunk: async (chunk) => {
      processed += await loadRange(chunk.start, chunk.end)
    },
  })

  const countAfter = (db.prepare('SELECT count(*) AS c FROM fx_rates').get() as { c: number }).c
  const inserted = countAfter - countBefore
  return { inserted, updated: processed - inserted }
}
