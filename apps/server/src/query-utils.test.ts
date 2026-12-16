import { describe, expect, it } from 'vitest'

import { buildPage, clampPage, dateFromBound, dateToBound } from './query-utils.js'

describe('clampPage — границы пагинации (пункт 25)', () => {
  it('limit: 0 остаётся пустой страницей, а не разворачивается в 1', () => {
    expect(clampPage(0, 0)).toEqual({ limit: 0, offset: 0 })
  })

  it('отрицательный limit срезается до 0', () => {
    expect(clampPage(-5, 0)).toEqual({ limit: 0, offset: 0 })
  })

  it('limit больше максимума — MAX_LIMIT', () => {
    expect(clampPage(9999, 0)).toEqual({ limit: 500, offset: 0 })
  })

  it('без limit — страница по умолчанию 50', () => {
    expect(clampPage(null, null)).toEqual({ limit: 50, offset: 0 })
  })

  it('отрицательный offset срезается до 0', () => {
    expect(clampPage(10, -3)).toEqual({ limit: 10, offset: 0 })
  })
})

describe('границы дат (пункт 4)', () => {
  it('dateToBound даёт конец суток с миллисекундами', () => {
    expect(dateToBound('2026-12-05')).toBe('2026-12-05T23:59:59.999')
  })

  it('created_at с секундами последней минуты попадает в диапазон дня', () => {
    // Прежняя граница '…T23:59' отсекала строки вида '2026-12-05T23:59:59.000Z'.
    const stored = '2026-12-05T23:59:59.000Z'
    expect(dateToBound('2026-12-05') >= stored).toBe(true)
    expect('2026-12-05T23:59' >= stored).toBe(false)
  })

  it('полные метки времени проходят без изменений', () => {
    expect(dateToBound('2026-12-05T10:00')).toBe('2026-12-05T10:00')
    expect(dateFromBound('2026-12-05')).toBe('2026-12-05T00:00')
    expect(dateFromBound('2026-12-05T10:00')).toBe('2026-12-05T10:00')
  })
})

describe('buildPage', () => {
  it('total и hasMore считаются по формуле offset + длина < total', () => {
    expect(buildPage([1, 2], 5, 0)).toEqual({ items: [1, 2], total: 5, hasMore: true })
    expect(buildPage([1], 1, 0).hasMore).toBe(false)
    expect(buildPage([], 5, 0).hasMore).toBe(true)
    expect(buildPage([], 0, 0).hasMore).toBe(false)
  })
})
