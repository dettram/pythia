/**
 * Причина сбоя сбора — по-человечески. То, что попадает в журнал на экране:
 * «Источник не ответил (ETIMEDOUT)», а не сырой «fetch failed».
 */
export function describeFailure(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  // У ошибки Node `fetch failed` настоящая причина — в `cause`.
  const cause = (error as { cause?: unknown } | null)?.cause
  const detail = cause instanceof Error ? cause.message : cause ? String(cause) : ''
  const code = /\b[A-Z]{4,}\b/.exec(detail)?.[0]

  if (/fetch failed/i.test(raw)) {
    return code ? `Источник не ответил (${code})` : 'Источник не ответил'
  }
  if (/timed?\s?out|timeout|abort/i.test(raw)) {
    return 'Источник не ответил вовремя'
  }
  if (/ECONNREFUSED|ENOTFOUND|getaddrinfo|unreachable/i.test(raw)) {
    return 'Источник недоступен'
  }
  return raw
}
