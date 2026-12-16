import { describe, expect, it, vi } from 'vitest'
import type { NextFunction, Request, Response } from 'express'

import { rateLimiter, rateLimitStats } from './rate-limit.js'

interface ResMock {
  statusCode?: number
}

function makeReq(ip: string, headers: Record<string, string> = {}): Request {
  return {
    ip,
    get: (name: string) => headers[name.toLowerCase()],
  } as unknown as Request
}

function makeRes(): { res: Response; headers: Map<string, string>; mock: ResMock } {
  const headers = new Map<string, string>()
  const mock: ResMock = {}
  const handler = {
    setHeader: (name: string, value: string) => {
      headers.set(name.toLowerCase(), value)
    },
    status(code: number) {
      mock.statusCode = code
      return handler
    },
    json(payload: unknown) {
      ;(mock as Record<string, unknown>).jsonBody = payload
      return handler
    },
  }
  return { res: handler as unknown as Response, headers, mock }
}

function makeNext(): NextFunction {
  return vi.fn() as unknown as NextFunction
}

// Лимиты модуля по умолчанию: 200 rps, всплеск 200 (RATE_LIMIT_RPS/RATE_LIMIT_BURST).
const BURST = rateLimitStats().burst

/**
 * Исчерпывает ведро IP до первого 429. Не «ровно BURST запросов»: ведро пополняется
 * по времени (LIMIT_RPS в секунду), поэтому точный номер отказа зависит от скорости
 * цикла, а сам факт отказа — нет.
 */
function exhaustBucket(ip: string): {
  headers: Map<string, string>
  mock: ResMock
  next: NextFunction
} {
  for (let i = 0; i < BURST * 3; i++) {
    const attempt = makeRes()
    const next = makeNext()
    rateLimiter(makeReq(ip), attempt.res, next)
    if (attempt.mock.statusCode === 429) {
      return { headers: attempt.headers, mock: attempt.mock, next }
    }
  }
  throw new Error('ведро не исчерпалось за 3×BURST запросов')
}

describe('rateLimiter', () => {
  it('пропускает всплеск в пределах ведра', () => {
    const ip = '10.7.0.1'
    for (let i = 0; i < BURST; i++) {
      const next = makeNext()
      rateLimiter(makeReq(ip), makeRes().res, next)
      expect(next).toHaveBeenCalledTimes(1)
    }
  })

  it('сверх всплеска — 429 с Retry-After и без вызова next', () => {
    const rejected = exhaustBucket('10.7.0.2')
    expect(rejected.next).not.toHaveBeenCalled()
    expect(rejected.mock.statusCode).toBe(429)
    expect(rejected.headers.get('retry-after')).toBe('1')
  })

  it('у каждого клиента своё ведро: чужой всплеск не топит соседа', () => {
    exhaustBucket('10.7.0.3')
    // Тихий сосед с другим адресом проходит, хотя шумный уже исчерпан.
    const quiet = makeRes()
    const next = makeNext()
    rateLimiter(makeReq('10.7.0.4'), quiet.res, next)
    expect(next).toHaveBeenCalledTimes(1)
    expect(quiet.mock.statusCode).toBeUndefined()
  })

  it('X-Bypass-RateLimit обходит ведро даже после исчерпания', () => {
    const ip = '10.7.0.5'
    exhaustBucket(ip)
    const next = makeNext()
    rateLimiter(makeReq(ip, { 'x-bypass-ratelimit': '1' }), makeRes().res, next)
    expect(next).toHaveBeenCalledTimes(1)
  })

  it('в production заголовок X-Bypass-RateLimit лимит не снимает', () => {
    const previous = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    // Часы заморожены: ведро пополняется на 200 токенов в секунду, и без
    // заморозки пауза ≥5 мс между вызовами успевала вернуть один токен —
    // проверка «одного следующего запроса» иногда проходила (флейк CI).
    vi.useFakeTimers()
    try {
      const ip = '10.7.0.8'
      exhaustBucket(ip)
      const attempt = makeRes()
      rateLimiter(makeReq(ip, { 'x-bypass-ratelimit': '1' }), attempt.res, makeNext())
      expect(attempt.mock.statusCode).toBe(429)
    } finally {
      vi.useRealTimers()
      if (previous === undefined) {
        delete process.env.NODE_ENV
      } else {
        process.env.NODE_ENV = previous
      }
    }
  })

  it('limitedTotal считает только отклонённые', () => {
    const before = rateLimitStats().limitedTotal
    const ip = '10.7.0.6'
    let rejections = 0
    for (let i = 0; i < BURST * 3; i++) {
      const attempt = makeRes()
      rateLimiter(makeReq(ip), attempt.res, makeNext())
      if (attempt.mock.statusCode === 429) {
        rejections += 1
      }
    }
    expect(rejections).toBeGreaterThan(0)
    expect(rateLimitStats().limitedTotal).toBe(before + rejections)
  })
})
