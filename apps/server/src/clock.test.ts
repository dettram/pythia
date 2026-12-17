import { afterEach, describe, expect, it } from 'vitest'

import { nowDate, nowMs } from './clock.js'

describe('часы процесса', () => {
  afterEach(() => {
    delete process.env.PYTHIA_FROZEN_NOW_MS
  })

  it('без переменной идут системные часы', () => {
    expect(Math.abs(nowMs() - Date.now())).toBeLessThan(1000)
    expect(Math.abs(nowDate().getTime() - Date.now())).toBeLessThan(1000)
  })

  it('PYTHIA_FROZEN_NOW_MS фиксирует момент замера', () => {
    process.env.PYTHIA_FROZEN_NOW_MS = String(Date.parse('2026-12-16T15:44:08.614Z'))
    expect(nowMs()).toBe(Date.parse('2026-12-16T15:44:08.614Z'))
    expect(nowDate().toISOString()).toBe('2026-12-16T15:44:08.614Z')
  })

  it('мусор в переменной игнорируется', () => {
    process.env.PYTHIA_FROZEN_NOW_MS = 'не число'
    expect(Math.abs(nowMs() - Date.now())).toBeLessThan(1000)
  })
})
