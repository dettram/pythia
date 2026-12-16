export const MAX_LIMIT = 500

export interface PageParams {
  limit: number
  offset: number
}

/**
 * Приводит limit/offset к безопасным границам пагинации.
 * limit: 0 — «пустая страница» (LIMIT 0 в SQLite), отрицательные срезаются до 0,
 * сверху — MAX_LIMIT. Отсутствие limit — страница по умолчанию.
 */
export function clampPage(limit?: number | null, offset?: number | null): PageParams {
  return {
    limit: Math.min(Math.max(limit ?? 50, 0), MAX_LIMIT),
    offset: Math.max(offset ?? 0, 0),
  }
}

/** '2025-06-01' -> '2025-06-01T00:00' (строковое сравнение в SQLite лексикографическое). */
export function dateFromBound(value: string): string {
  return value.length === 10 ? `${value}T00:00` : value
}

/**
 * '2025-06-01' -> '2025-06-01T23:59:59.999' — чтобы весь день попадал в диапазон:
 * created_at хранится с секундами ('…T23:59:59.000Z'), и прежняя граница '…T23:59'
 * отсекала последнюю минуту суток.
 */
export function dateToBound(value: string): string {
  return value.length === 10 ? `${value}T23:59:59.999` : value
}

/** Экранирование LIKE-метасимволов (используется с ESCAPE '\'). */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

export interface Page<T> {
  items: T[]
  total: number
  hasMore: boolean
}

export function buildPage<T>(items: T[], total: number, offset: number): Page<T> {
  return { items, total, hasMore: offset + items.length < total }
}
