import type { NextFunction, Request, Response } from 'express'
import { rateLimitedTotal } from './metrics.js'
import { clientBypassAllowed } from './security.js'

const LIMIT_RPS = Number(process.env.RATE_LIMIT_RPS ?? 200)
const BURST = Number(process.env.RATE_LIMIT_BURST ?? 200)
// Ведро неактивного IP удаляем: Map не растёт безвыселению на долгом прогоне.
const BUCKET_IDLE_MS = 10 * 60 * 1000
const SWEEP_INTERVAL_MS = 60_000

const buckets = new Map<string, { tokens: number; lastRefillMs: number }>()
let limitedTotal = 0

const sweepTimer = setInterval(() => {
  const now = Date.now()
  for (const [key, bucket] of buckets) {
    if (now - bucket.lastRefillMs > BUCKET_IDLE_MS) {
      buckets.delete(key)
    }
  }
}, SWEEP_INTERVAL_MS)
// Таймер не должен держать процесс живым.
sweepTimer.unref()

export interface RateLimitStats {
  limitRps: number
  burst: number
  limitedTotal: number
}

export function rateLimitStats(): RateLimitStats {
  return { limitRps: LIMIT_RPS, burst: BURST, limitedTotal }
}

/**
 * Ведро токенов на IP: всплеск до BURST, затем LIMIT_RPS в секунду.
 * Превышение — 429 с подсказкой. Обход для замеров — заголовок
 * X-Bypass-RateLimit, и только вне production (clientBypassAllowed).
 */
export function rateLimiter(req: Request, res: Response, next: NextFunction): void {
  if (clientBypassAllowed() && req.get('x-bypass-ratelimit')) {
    next()
    return
  }
  const key = req.ip ?? 'unknown'
  const now = Date.now()
  const bucket = buckets.get(key) ?? { tokens: BURST, lastRefillMs: now }
  bucket.tokens = Math.min(BURST, bucket.tokens + ((now - bucket.lastRefillMs) / 1000) * LIMIT_RPS)
  bucket.lastRefillMs = now

  if (bucket.tokens < 1) {
    limitedTotal += 1
    rateLimitedTotal.inc()
    const retryAfterMs = Math.ceil(((1 - bucket.tokens) / LIMIT_RPS) * 1000)
    res.setHeader('Retry-After', String(Math.max(1, Math.ceil(retryAfterMs / 1000))))
    res.status(429).json({
      error: 'Слишком много запросов. Повторите через секунду.',
      limitRps: LIMIT_RPS,
      retryAfterMs,
    })
    return
  }

  bucket.tokens -= 1
  buckets.set(key, bucket)
  next()
}
