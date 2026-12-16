import { describe, expect, it } from 'vitest'
import { describeFailure } from './failure.js'

const failed = (cause?: unknown) =>
  Object.assign(new Error('fetch failed'), cause === undefined ? {} : { cause })

describe('describeFailure — причина сбоя на экране', () => {
  it('fetch failed без причины — источник не ответил', () => {
    expect(describeFailure(failed())).toBe('Источник не ответил')
  })

  it('fetch failed с кодом причины — код в скобках', () => {
    expect(describeFailure(failed(new Error('connect ETIMEDOUT 1.2.3.4:443')))).toBe(
      'Источник не ответил (ETIMEDOUT)',
    )
  })

  it('таймаут и недоступность распознаются', () => {
    expect(describeFailure(new Error('The operation was aborted due to timeout'))).toBe(
      'Источник не ответил вовремя',
    )
    expect(describeFailure(new Error('getaddrinfo ENOTFOUND example.org'))).toBe(
      'Источник недоступен',
    )
  })

  it('чужой текст остаётся как есть', () => {
    expect(describeFailure(new Error('HTTP 503'))).toBe('HTTP 503')
    expect(describeFailure('plain text')).toBe('plain text')
  })
})
