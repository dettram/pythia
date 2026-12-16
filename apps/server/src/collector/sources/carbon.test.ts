import { describe, expect, it } from 'vitest'

import { buildGenerationRows, buildIntervalRows, instantChunks, toInstant } from './carbon.js'

describe('сбор углеродоёмкости', () => {
  it('buildIntervalRows маппит интенсивность: прогноз, факт, категория', () => {
    const rows = buildIntervalRows({
      data: [
        {
          from: '2026-12-08T06:00Z',
          to: '2026-12-08T06:30Z',
          intensity: { forecast: 237, actual: 242, index: 'very high' },
        },
        {
          from: '2026-12-09T00:00Z',
          to: '2026-12-09T00:30Z',
          intensity: { forecast: 147, actual: null, index: 'moderate' },
        },
      ],
    })
    expect(rows).toEqual([
      {
        intervalFrom: '2026-12-08T06:00Z',
        intervalTo: '2026-12-08T06:30Z',
        forecast: 237,
        actual: 242,
        indexName: 'very high',
      },
      {
        intervalFrom: '2026-12-09T00:00Z',
        intervalTo: '2026-12-09T00:30Z',
        forecast: 147,
        actual: null,
        indexName: 'moderate',
      },
    ])
  })

  it('buildGenerationRows разворачивает generationmix в строку на топливо', () => {
    const rows = buildGenerationRows({
      data: [
        {
          from: '2026-12-07T00:00Z',
          to: '2026-12-07T00:30Z',
          generationmix: [
            { fuel: 'gas', perc: 59.4 },
            { fuel: 'wind', perc: null },
          ],
        },
      ],
    })
    expect(rows).toEqual([
      { intervalFrom: '2026-12-07T00:00Z', fuel: 'gas', perc: 59.4 },
      { intervalFrom: '2026-12-07T00:00Z', fuel: 'wind', perc: null },
    ])
  })

  it('toInstant округляет вниз до часа и даёт формат с Z', () => {
    expect(toInstant(new Date('2026-12-08T06:30:41.500Z'))).toBe('2026-12-08T06:00Z')
    expect(toInstant(new Date('2026-12-08T06:00:00.000Z'))).toBe('2026-12-08T06:00Z')
  })

  it('instantChunks режет диапазон по 7 дней и не выходит за конец', () => {
    const chunks = instantChunks(
      new Date('2026-11-24T10:30:00.000Z'),
      new Date('2026-12-08T12:00:00.000Z'),
      7,
    )
    expect(chunks.map(([from, to]) => [from, to])).toEqual([
      ['2026-11-24T10:00Z', '2026-12-01T10:00Z'],
      ['2026-12-01T10:00Z', '2026-12-08T10:00Z'],
      ['2026-12-08T10:00Z', '2026-12-08T12:00Z'],
    ])
  })

  it('instantChunks: окно меньше куска — один диапазон', () => {
    const chunks = instantChunks(
      new Date('2026-12-07T00:10:00.000Z'),
      new Date('2026-12-07T05:50:00.000Z'),
      7,
    )
    expect(chunks).toEqual([['2026-12-07T00:00Z', '2026-12-07T05:00Z']])
  })
})
