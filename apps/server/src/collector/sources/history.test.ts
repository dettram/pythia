import { describe, expect, it } from 'vitest'

import { loadHistoryChunks, nextHistoryChunk } from './history.js'

describe('какой кусок истории грузить следующим (nextHistoryChunk)', () => {
  it('режет назад от минимальной даты кусками: конец — минимум, начало — не раньше цели', () => {
    expect(
      nextHistoryChunk({ minDate: '2026-11-24', targetDate: '2000-01-01', chunkDays: 366 }),
    ).toEqual({ start: '2025-11-23', end: '2026-11-24' })
  })

  it('минимум-дата-время срезается до дня (метки землетрясений и инстантов углерода)', () => {
    expect(
      nextHistoryChunk({
        minDate: '2026-11-24T00:15:06.476Z',
        targetDate: '2000-01-01',
        chunkDays: 366,
      })?.end,
    ).toBe('2026-11-24')
    expect(
      nextHistoryChunk({ minDate: '2026-11-24T06:30Z', targetDate: '2019-01-01', chunkDays: 30 })
        ?.end,
    ).toBe('2026-11-24')
  })

  it('у цели: кусок упирается в целевую дату, дальше null', () => {
    const chunk = nextHistoryChunk({
      minDate: '2000-06-01',
      targetDate: '2000-01-01',
      chunkDays: 366,
    })
    expect(chunk).toEqual({ start: '2000-01-01', end: '2000-06-01' })
    expect(
      nextHistoryChunk({ minDate: '2000-01-01', targetDate: '2000-01-01', chunkDays: 366 }),
    ).toBeNull()
    expect(
      nextHistoryChunk({ minDate: '1999-12-31', targetDate: '2000-01-01', chunkDays: 366 }),
    ).toBeNull()
  })

  it('пустая таблица, нулевой кусок и битые даты — null (дозагрузка не запускается)', () => {
    expect(nextHistoryChunk({ minDate: null, targetDate: '2000-01-01', chunkDays: 366 })).toBeNull()
    expect(
      nextHistoryChunk({ minDate: '2026-11-24', targetDate: '2000-01-01', chunkDays: 0 }),
    ).toBeNull()
    expect(
      nextHistoryChunk({ minDate: 'не дата', targetDate: '2000-01-01', chunkDays: 366 }),
    ).toBeNull()
    expect(
      nextHistoryChunk({ minDate: '2026-11-24', targetDate: 'не дата', chunkDays: 366 }),
    ).toBeNull()
  })

  it('куски стыкуются без дыр: конец следующего — начало предыдущего', () => {
    const first = nextHistoryChunk({
      minDate: '2026-11-24',
      targetDate: '2000-01-01',
      chunkDays: 366,
    })
    const second = nextHistoryChunk({
      minDate: first?.start ?? null,
      targetDate: '2000-01-01',
      chunkDays: 366,
    })
    expect(second?.end).toBe(first?.start)
    const third = nextHistoryChunk({
      minDate: second?.start ?? null,
      targetDate: '2000-01-01',
      chunkDays: 366,
    })
    expect(third?.end).toBe(second?.start)
  })
})

describe('дозагрузка за прогон (loadHistoryChunks)', () => {
  function stubLoader(minDates: Array<string | null>) {
    const loadedChunks: Array<{ start: string; end: string }> = []
    let cursor = 0
    return {
      loadedChunks,
      minDate: () => minDates[Math.min(cursor, minDates.length - 1)] ?? null,
      loadChunk: async (chunk: { start: string; end: string }) => {
        loadedChunks.push(chunk)
        cursor += 1
      },
    }
  }

  it('доливает не больше chunksPerRun кусков и сообщает, сколько долито', async () => {
    const stub = stubLoader(['2026-11-24', '2025-11-23', '2024-11-23', '2023-11-23', '2023-11-23'])
    const loaded = await loadHistoryChunks({
      chunksPerRun: 4,
      pauseMs: 0,
      targetDate: '2000-01-01',
      chunkDays: 366,
      minDate: stub.minDate,
      loadChunk: stub.loadChunk,
    })
    expect(loaded).toBe(4)
    expect(stub.loadedChunks).toHaveLength(4)
  })

  it('история долита до цели — ноль кусков и ноль запросов', async () => {
    const stub = stubLoader(['1999-01-04'])
    const loaded = await loadHistoryChunks({
      chunksPerRun: 8,
      pauseMs: 0,
      targetDate: '1999-01-04',
      chunkDays: 365,
      minDate: stub.minDate,
      loadChunk: stub.loadChunk,
    })
    expect(loaded).toBe(0)
    expect(stub.loadedChunks).toHaveLength(0)
  })

  it('кусок, не сдвинувший минимум, прекращает прогон — без повторных запросов вхолостую', async () => {
    const stub = stubLoader(['2020-01-01', '2020-01-01', '2020-01-01'])
    const loaded = await loadHistoryChunks({
      chunksPerRun: 8,
      pauseMs: 0,
      targetDate: '2000-01-01',
      chunkDays: 366,
      minDate: stub.minDate,
      loadChunk: stub.loadChunk,
    })
    expect(loaded).toBe(1)
    expect(stub.loadedChunks).toHaveLength(1)
  })

  it('пустая таблица — дозагрузка не стартует (пустую закрывает полное окно)', async () => {
    const stub = stubLoader([null])
    const loaded = await loadHistoryChunks({
      chunksPerRun: 4,
      pauseMs: 0,
      targetDate: '2000-01-01',
      chunkDays: 366,
      minDate: stub.minDate,
      loadChunk: stub.loadChunk,
    })
    expect(loaded).toBe(0)
    expect(stub.loadedChunks).toHaveLength(0)
  })
})
