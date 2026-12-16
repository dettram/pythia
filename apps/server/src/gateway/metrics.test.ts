import { describe, expect, it } from 'vitest'

import { computeLatencyStats, type Sample } from './metrics.js'

const NOW = 1_000_000

function sample(ageMs: number, durationMs: number): Sample {
  return { ts: NOW - ageMs, durationMs }
}

describe('computeLatencyStats (пункт 6)', () => {
  it('total из счётчика всех запросов — не замирает на кольце из 500 проб', () => {
    const probes = Array.from({ length: 500 }, (_, index) => sample(index * 10, 5))
    const stats = computeLatencyStats(probes, 7865, NOW)
    expect(stats.requests).toBe(7865)
  })

  it('avg и перцентили считаются только по свежим пробам окна 10 с', () => {
    const probes: Sample[] = Array.from({ length: 10 }, (_, index) =>
      sample(index * 100, (index + 1) * 10),
    )
    probes.push(sample(60_000, 5000)) // старая проба за пределами окна — не участвует
    const stats = computeLatencyStats(probes, probes.length, NOW)
    expect(stats.avgMs).toBe(55)
    expect(stats.p50Ms).toBe(60)
    expect(stats.p95Ms).toBe(100)
    expect(stats.rps).toBe(1)
  })

  it('пустые пробы — нулевые метрики, total сохраняется', () => {
    expect(computeLatencyStats([], 42, NOW)).toEqual({
      requests: 42,
      rps: 0,
      avgMs: 0,
      p50Ms: 0,
      p95Ms: 0,
    })
  })

  it('полностью остывшее кольцо не показывает призрачную нагрузку', () => {
    const probes = [sample(120_000, 10), sample(130_000, 20)]
    const stats = computeLatencyStats(probes, 2, NOW)
    expect(stats.rps).toBe(0)
    expect(stats.p50Ms).toBe(0)
    expect(stats.requests).toBe(2)
  })
})
