/**
 * Экспорт списка источника в CSV и JSON — без React и Apollo: чистые
 * преобразования и сбор страниц, их покрывает export.test.ts. Выгрузка
 * идёт через объект-«блоб» и ссылку, сервер участия не принимает.
 */

import { formatNumber, plural } from './format'

/**
 * Предел выгрузки: если строк в выборке больше, в файл попадут первые 5000,
 * а подпись кнопки скажет об этом («Выгружено 5 000 строк из …»).
 */
export const EXPORT_ROW_LIMIT = 5000

/**
 * Страница сбора: схема ограничивает `limit` сверху значением MAX_LIMIT = 500
 * (apps/server/src/query-utils.ts) — большие страницы шлюз обрезал бы сам.
 */
export const EXPORT_PAGE_LIMIT = 500

// ---------- Имя файла ----------

/** Локальная дата «ГГГГ-ММ-ДД» — как файл ляжет на диск у владельца. */
function localDateString(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

/** «pythia-weather-2026-12-08.csv»; источник — короткая метка латиницей. */
export function exportFileName(
  source: string,
  extension: 'csv' | 'json',
  now: Date = new Date(),
): string {
  return `pythia-${source}-${localDateString(now)}.${extension}`
}

// ---------- CSV ----------

const CSV_SEPARATOR = ';'
const CSV_NEWLINE = '\r\n'
/** Метка BOM: Excel по ней открывает файл как UTF-8 и читает кириллицу. */
const CSV_BOM = '\uFEFF'

/** Ячейка CSV: кавычки, разделитель и переводы строк уходят в кавычки, «"» удваивается. */
export function csvCell(value: string): string {
  if (/[;"\r\n]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`
  }
  return value
}

/**
 * Документ CSV: метка BOM, строка заголовков, строки значений — как на экране.
 * Пустые значения пишутся пустыми ячейками: «—» остаётся делом экрана, чтобы
 * числа в таблице остались числами.
 */
export function buildCsv(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const lines = [headers, ...rows].map((cells) => cells.map(csvCell).join(CSV_SEPARATOR))
  return CSV_BOM + lines.join(CSV_NEWLINE) + CSV_NEWLINE
}

export function csvBlob(headers: readonly string[], rows: readonly (readonly string[])[]): Blob {
  return new Blob([buildCsv(headers, rows)], { type: 'text/csv;charset=utf-8' })
}

// ---------- JSON ----------

/** Из значений Apollo убирается служебное `__typename` — остаются поля схемы. */
export function stripTypename(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripTypename)
  }
  if (typeof value === 'object' && value !== null) {
    const result: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
      if (key !== '__typename') {
        result[key] = stripTypename(entry)
      }
    }
    return result
  }
  return value
}

export interface JsonExport<TRow> {
  /** Короткая метка источника — та же, что в имени файла. */
  source: string
  /** Момент выгрузки, ISO 8601. */
  exportedAt: string
  /** Фильтры и сортировка — имена как в схеме, без применённых фильтров — null. */
  filter: Record<string, unknown>
  order?: string
  /** Всего строк в выборке по данным сервера. */
  total: number
  /** Строк в файле — меньше total, если сработал предел. */
  count: number
  /** В выборке больше EXPORT_ROW_LIMIT — в файле первые 5000. */
  truncated: boolean
  /** Исходные значения полей GraphQL без форматирования. */
  items: TRow[]
}

export function buildJson<TRow>(payload: JsonExport<TRow>): string {
  return JSON.stringify({ ...payload, items: stripTypename(payload.items) }, null, 2)
}

export function jsonBlob(payload: JsonExport<unknown>): Blob {
  return new Blob([buildJson(payload)], { type: 'application/json;charset=utf-8' })
}

// ---------- Сбор страниц ----------

export interface ExportPage<TItem> {
  items: TItem[]
  total: number
  hasMore: boolean
}

/**
 * Список целиком страницами по EXPORT_PAGE_LIMIT: тот же запрос списка, что
 * у экрана, но с большой страницей и сдвигом. Останов — по пределу EXPORT_ROW_LIMIT,
 * по hasMore и по пустой странице (страховка от вечного цикла).
 */
export async function collectExportRows<TItem>(
  fetchPage: (offset: number) => Promise<ExportPage<TItem>>,
): Promise<{ rows: TItem[]; total: number; truncated: boolean }> {
  const rows: TItem[] = []
  let offset = 0
  for (;;) {
    const page = await fetchPage(offset)
    const { total } = page
    if (page.items.length === 0) {
      return { rows, total, truncated: total > rows.length }
    }
    for (const item of page.items) {
      if (rows.length >= EXPORT_ROW_LIMIT) {
        return { rows, total, truncated: total > rows.length }
      }
      rows.push(item)
    }
    if (!page.hasMore) {
      return { rows, total, truncated: total > rows.length }
    }
    offset += page.items.length
  }
}

// ---------- Выгрузка ----------

/** Файл уходит браузеру через ссылку с блобом — без сервера. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

/** Подпись после выгрузки: «Выгружена 1 строка», с пределом — «… из 12 345». */
export function exportedRowsText(count: number, total: number): string {
  const lead = plural(count, ['Выгружена', 'Выгружено', 'Выгружено'])
  const base = `${lead} ${formatNumber(count)} ${plural(count, ['строка', 'строки', 'строк'])}`
  return total > count ? `${base} из ${formatNumber(total)}` : base
}
