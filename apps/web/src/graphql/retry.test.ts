import { describe, expect, it, vi } from 'vitest'
import {
  createOverloadRetryFetch,
  isOverloadWaiting,
  MAX_RETRY_DELAY_MS,
  retryDelayMs,
} from './retry'

/** Ответ с заданным статусом и заголовком Retry-After. */
const response = (status: number, retryAfter?: string): Response => {
  const headers = new Headers()
  if (retryAfter != null) {
    headers.set('Retry-After', retryAfter)
  }
  return new Response('{"errors":[{"message":"отказ"}]}', { status, headers })
}

describe('retryDelayMs', () => {
  it('секунды из заголовка, с потолком в пять секунд', () => {
    expect(retryDelayMs('1', 0)).toBe(1000)
    expect(retryDelayMs('2', 0)).toBe(2000)
    expect(retryDelayMs('30', 0)).toBe(MAX_RETRY_DELAY_MS)
  })

  it('HTTP-дата в заголовке считается от переданного момента', () => {
    const now = Date.parse('2026-12-08T12:00:00Z')
    expect(retryDelayMs(new Date(now + 3000).toUTCString(), now)).toBe(3000)
    // Дата в прошлом — ждать нечего.
    expect(retryDelayMs(new Date(now - 9000).toUTCString(), now)).toBe(0)
  })

  it('дробные секунды и мусор: без заголовка — секунда по умолчанию', () => {
    expect(retryDelayMs('0.5', 0)).toBe(500)
    expect(retryDelayMs(null, 0)).toBe(1000)
    expect(retryDelayMs('не дата', 0)).toBe(1000)
  })
})

describe('createOverloadRetryFetch', () => {
  it('503 с Retry-After ждёт и повторяет один раз', async () => {
    const calls: number[] = []
    const waits: number[] = []
    const fetchBase = vi.fn(async () => {
      calls.push(calls.length)
      return calls.length === 1 ? response(503, '2') : response(200)
    })
    const fetchWithRetry = createOverloadRetryFetch(fetchBase, async (ms) => {
      waits.push(ms)
    })

    const result = await fetchWithRetry('http://localhost:4000/graphql')
    expect(result.status).toBe(200)
    expect(fetchBase).toHaveBeenCalledTimes(2)
    expect(waits).toEqual([2000])
  })

  it('429 без заголовка — секунда по умолчанию', async () => {
    const fetchBase = vi.fn(async () => response(429))
    const waits: number[] = []
    const fetchWithRetry = createOverloadRetryFetch(fetchBase, async (ms) => {
      waits.push(ms)
    })
    const result = await fetchWithRetry('http://localhost:4000/graphql')
    expect(result.status).toBe(429) // второй отказ доходит как есть
    expect(waits).toEqual([1000])
    expect(fetchBase).toHaveBeenCalledTimes(2)
  })

  it('второй отказ возвращается без третьего захода', async () => {
    const fetchBase = vi.fn(async () => response(503, '1'))
    const fetchWithRetry = createOverloadRetryFetch(fetchBase, async () => {})
    const result = await fetchWithRetry('http://localhost:4000/graphql')
    expect(result.status).toBe(503)
    expect(fetchBase).toHaveBeenCalledTimes(2)
  })

  it('успешный ответ не повторяется вовсе', async () => {
    const fetchBase = vi.fn(async () => response(200))
    const fetchWithRetry = createOverloadRetryFetch(fetchBase, async () => {})
    await fetchWithRetry('http://localhost:4000/graphql')
    expect(fetchBase).toHaveBeenCalledTimes(1)
  })

  it('другие статусы (500) не считаются перегрузкой', async () => {
    const fetchBase = vi.fn(async () => response(500))
    const fetchWithRetry = createOverloadRetryFetch(fetchBase, async () => {})
    const result = await fetchWithRetry('http://localhost:4000/graphql')
    expect(result.status).toBe(500)
    expect(fetchBase).toHaveBeenCalledTimes(1)
  })

  it('пока обёртка ждёт, isOverloadWaiting() истинна, после — ложь', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const fetchBase = vi.fn(async () => {
      if (fetchBase.mock.calls.length === 1) {
        return response(503, '1')
      }
      return response(200)
    })
    const fetchWithRetry = createOverloadRetryFetch(fetchBase, async () => {
      expect(isOverloadWaiting()).toBe(true)
      await gate
    })
    const pending = fetchWithRetry('http://localhost:4000/graphql')
    // Микротаски разошлись: задержка началась, флаг ещё поднят.
    await Promise.resolve()
    expect(isOverloadWaiting()).toBe(true)
    release()
    const result = await pending
    expect(result.status).toBe(200)
    expect(isOverloadWaiting()).toBe(false)
  })
})
