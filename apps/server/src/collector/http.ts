export class HttpNotFoundError extends Error {}

/** Ошибки, которые не имеет смысла повторять: 4xx кроме 429. */
export class PermanentHttpError extends Error {}

const RETRY_BASE_MS = 500
const DEFAULT_ATTEMPTS = 3

/** Экспоненциальный backoff с джиттером ±20%: ~0,5 с → ~1 с → ~2 с. */
function backoffDelay(attempt: number): number {
  return RETRY_BASE_MS * 2 ** (attempt - 1) * (0.8 + Math.random() * 0.4)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms))
}

/**
 * fetch c повторами: сетевые ошибки, таймауты, 5xx и 429 — повторяем
 * с экспоненциальной паузой; 404 — сразу наружу (ожидаемое «день недоступен»);
 * остальные 4xx — без повторов (PermanentHttpError).
 */
export async function fetchJson<T>(url: string, attempts = DEFAULT_ATTEMPTS): Promise<T> {
  let lastError: unknown
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { 'user-agent': 'Pythia/0.1 (lab: client-server GraphQL app)' },
        signal: AbortSignal.timeout(30_000),
      })
      if (response.status === 404) {
        throw new HttpNotFoundError(`HTTP 404: ${url}`)
      }
      if (!response.ok) {
        if (response.status >= 500 || response.status === 429) {
          throw new Error(`HTTP ${response.status}: ${url}`)
        }
        throw new PermanentHttpError(`HTTP ${response.status}: ${url}`)
      }
      return (await response.json()) as T
    } catch (error) {
      if (error instanceof HttpNotFoundError || error instanceof PermanentHttpError) {
        throw error
      }
      lastError = error
      if (attempt < attempts) {
        await delay(backoffDelay(attempt))
      }
    }
  }
  throw lastError
}
