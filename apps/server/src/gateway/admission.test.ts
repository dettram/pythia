import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NextFunction, Request, Response } from 'express'

import { admissionControl, admissionInFlight, admissionLimit } from './admission.js'

interface TestRes {
  res: Response
  headers: Map<string, string>
  statusCode: number | null
  body: unknown
  emit(event: string): void
}

function makeRes(): TestRes {
  const headers = new Map<string, string>()
  const listeners = new Map<string, Array<() => void>>()
  const state: { statusCode: number | null; body: unknown } = { statusCode: null, body: null }
  const handler = {
    once(event: string, fn: () => void) {
      const list = listeners.get(event) ?? []
      list.push(fn)
      listeners.set(event, list)
      return handler
    },
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value)
    },
    status(code: number) {
      state.statusCode = code
      return handler
    },
    json(payload: unknown) {
      state.body = payload
      return handler
    },
  }
  return {
    res: handler as unknown as Response,
    headers,
    emit(event: string) {
      for (const fn of listeners.get(event) ?? []) {
        fn()
      }
    },
    get statusCode() {
      return state.statusCode
    },
    get body() {
      return state.body
    },
  }
}

function makeReq(): Request {
  return {} as unknown as Request
}

function makeNext(): NextFunction {
  return vi.fn() as unknown as NextFunction
}

function setLimit(value: string | undefined): void {
  if (value === undefined) {
    delete process.env.GATEWAY_MAX_INFLIGHT
  } else {
    process.env.GATEWAY_MAX_INFLIGHT = value
  }
}

afterEach(() => {
  setLimit(undefined)
})

describe('admissionControl', () => {
  it('пропускает запросы ниже предела и отвечает 503 OVERLOADED сверх', () => {
    setLimit('2')
    const first = makeRes()
    admissionControl(makeReq(), first.res, makeNext())
    const second = makeRes()
    admissionControl(makeReq(), second.res, makeNext())
    expect(admissionInFlight()).toBe(2)

    const third = makeRes()
    const next = makeNext()
    admissionControl(makeReq(), third.res, next)
    expect(next).not.toHaveBeenCalled()
    expect(third.statusCode).toBe(503)
    expect(third.headers.get('retry-after')).toBe('1')
    const body = third.body as { errors: Array<{ message: string; extensions: { code: string } }> }
    expect(body.errors[0]?.extensions.code).toBe('OVERLOADED')
    expect(body.errors[0]?.message).toContain('перегружен')
    // Счётчик одновременных не изменился: отказ не занимает слот.
    expect(admissionInFlight()).toBe(2)
    first.emit('finish')
    second.emit('finish')
  })

  it('finish освобождает слот', () => {
    setLimit('1')
    const first = makeRes()
    admissionControl(makeReq(), first.res, makeNext())
    expect(admissionInFlight()).toBe(1)
    first.emit('finish')
    expect(admissionInFlight()).toBe(0)

    const second = makeRes()
    admissionControl(makeReq(), second.res, makeNext())
    expect(admissionInFlight()).toBe(1)
    second.emit('finish')
  })

  it('close (обрыв клиента) тоже освобождает слот и не списывает дважды', () => {
    setLimit('1')
    const first = makeRes()
    admissionControl(makeReq(), first.res, makeNext())
    first.emit('close')
    first.emit('close')
    expect(admissionInFlight()).toBe(0)
  })

  it('GATEWAY_MAX_INFLIGHT=0 выключает допуск', () => {
    setLimit('0')
    const admitted: ReturnType<typeof makeRes>[] = []
    for (let i = 0; i < 10; i++) {
      const next = makeNext()
      const attempt = makeRes()
      admissionControl(makeReq(), attempt.res, next)
      admitted.push(attempt)
      expect(next).toHaveBeenCalledTimes(1)
    }
    // Счётчик одновременных ведётся и при выключенном допуске — освобождаем слоты.
    expect(admissionInFlight()).toBe(10)
    for (const attempt of admitted) {
      attempt.emit('finish')
    }
    expect(admissionInFlight()).toBe(0)
  })

  it('некорректное значение откатывается к умолчанию 256', () => {
    setLimit('abc')
    expect(admissionLimit()).toBe(256)
  })
})
