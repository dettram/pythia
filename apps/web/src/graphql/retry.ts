/**
 * Спокойная реакция на перегрузку шлюза. При 503 OVERLOADED и 429 шлюз отвечает
 * заголовком Retry-After: обёртка fetch ждёт (не дольше пяти секунд) и повторяет
 * запрос один раз; второй отказ доходит до Apollo, и describeError объясняет
 * его словами («Шлюз перегружен…»). Пока обёртка ждёт, опрос состояния
 * приостанавливается: isOverloadWaiting() подмешивается в skipPollAttempt.
 */

/** Статусы, которые шлюз отдаёт при отказе допуска. */
const OVERLOAD_STATUSES: ReadonlyArray<number> = [429, 503]

/** Потолок ожидания по Retry-After — дольше интерфейс ждать не будет. */
export const MAX_RETRY_DELAY_MS = 5000

/** Если заголовка Retry-After нет, ждём секунду и пробуем ещё раз. */
export const DEFAULT_RETRY_DELAY_MS = 1000

/** Сколько обёрток прямо сейчас ждут своего повтора. */
let waitingCount = 0

/** true, пока хоть одна обёртка ждёт Retry-After — на это время опрос приостанавливается. */
export function isOverloadWaiting(): boolean {
  return waitingCount > 0
}

/**
 * Retry-After в миллисекундах: секунды («1») или HTTP-дата. Больше пяти секунд
 * не ждём; без заголовка — секунда по умолчанию.
 */
export function retryDelayMs(headerValue: string | null, now: number = Date.now()): number {
  let raw: number | null = null
  if (headerValue != null) {
    const seconds = Number(headerValue)
    if (Number.isFinite(seconds)) {
      raw = Math.max(0, seconds * 1000)
    } else {
      const date = Date.parse(headerValue)
      if (!Number.isNaN(date)) {
        raw = Math.max(0, date - now)
      }
    }
  }
  return Math.min(raw ?? DEFAULT_RETRY_DELAY_MS, MAX_RETRY_DELAY_MS)
}

function isOverloadStatus(status: number): boolean {
  return OVERLOAD_STATUSES.includes(status)
}

const wait = (ms: number): Promise<void> => {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

/**
 * fetch с одним повтором при отказе шлюза: первый ответ с 429/503 съедается,
 * второй доходит до Apollo как есть. Задержка и база передаются явно — юнит-тест
 * подставляет свои ответы и свою задержку без таймеров.
 */
export function createOverloadRetryFetch(
  base: typeof fetch,
  delay: (ms: number) => Promise<void> = wait,
): typeof fetch {
  return async (input, init) => {
    const first = await base(input, init)
    if (!isOverloadStatus(first.status)) {
      return first
    }
    const header = first.headers?.get('retry-after') ?? null
    const ms = retryDelayMs(header)
    waitingCount += 1
    try {
      await delay(ms)
    } finally {
      waitingCount -= 1
    }
    return base(input, init)
  }
}
