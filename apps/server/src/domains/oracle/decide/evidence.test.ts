import { describe, expect, it } from 'vitest'

import { normalizeQuestion } from './text.js'
import {
  METRIC_WORD_KEYS,
  matchesMetricWord,
  metricDistribution,
  periodSideOf,
  softmax,
  NOT_MENTIONED,
} from './evidence.js'
import type { EntityKind } from '../catalog.js'
const options = (
  question: ReturnType<typeof normalizeQuestion>,
  overrides: Partial<Parameters<typeof metricDistribution>[1]> = {},
) => ({
  consumed: new Array<boolean>(question.tokens.length).fill(false),
  foundKinds: new Set<EntityKind>(),
  sourceAliases: new Set<string>(),
  periodSide: 'any' as const,
  askedAggregate: null,
  forecastEvidence: false,
  aggregateBlocked: [],
  kindHints: [] as ReadonlyArray<ReadonlyArray<EntityKind>>,
  ...overrides,
})

describe('свидетельства и редкость слов', () => {
  it('редкое слово каталога весит больше частого', () => {
    const rare = normalizeQuestion('углеродоёмкость электричества')
    const common = normalizeQuestion('сколько было и сколько стало')
    const rareScores = metricDistribution(rare, options(rare))
    const commonScores = metricDistribution(common, options(common))
    const rareTop = rareScores.probabilities[0]?.p ?? 0
    const commonTop = commonScores.probabilities[0]?.p ?? 0
    expect(rareTop).toBeGreaterThan(commonTop)
  })

  it('точная основа сильнее нечёткого совпадения и триграмм', () => {
    const exact = metricDistribution(
      normalizeQuestion('магнитуда землетрясений'),
      options(normalizeQuestion('магнитуда землетрясений')),
    )
    expect(exact.top.id).toBe('geo.magnitude')
    const typo = metricDistribution(
      normalizeQuestion('магнитуда землетрясений'),
      options(normalizeQuestion('магнитуда землетрясенийй')),
    )
    expect(typo.top.id).toBe('geo.magnitude')
    expect(matchesMetricWord('geo.magnitude', 'магнитуде')).toBe(true)
    expect(matchesMetricWord('space.kp_index', 'магнитуде')).toBe(false)
  })

  it('неизвестные слова уходят в «не назван»', () => {
    const q = normalizeQuestion('xyzzy quux frobnicate')
    const { top } = metricDistribution(q, options(q))
    // при равных нулях выбирается тишина, а не первый показатель каталога
    expect(top.id).toBe(NOT_MENTIONED)
  })

  it('метрики с редкими словами получают распределение, суммирующееся в единицу', () => {
    const q = normalizeQuestion('какая температура воздуха в Минске сейчас')
    const { probabilities } = metricDistribution(q, options(q))
    const sum = probabilities.reduce((acc, variant) => acc + variant.p, 0)
    expect(sum).toBeCloseTo(1, 5)
    const sorted = [...probabilities].sort((left, right) => right.p - left.p)
    expect(probabilities).toEqual(sorted)
  })

  it('softmax: уверенность — отрыв первого от второго', () => {
    const variants = [
      { id: 'a', score: 5 },
      { id: 'b', score: 3 },
      { id: 'c', score: 1 },
    ]
    const distributed = softmax(variants, 1)
    expect(distributed[0]?.id).toBe('a')
    expect(distributed[0]!.p - distributed[1]!.p).toBeCloseTo(0.75, 2)
    const soft = softmax(variants, 100)
    expect(soft[0]!.p - soft[1]!.p).toBeLessThan(0.01)
  })
})

describe('сторона периода и псевдонимы источников', () => {
  it('прогнозные ряды в прошлом штрафуются, в будущем — премируются', () => {
    const q = normalizeQuestion('температура в Минске')
    const past = metricDistribution(q, options(q, { periodSide: 'past' }))
    const future = metricDistribution(q, options(q, { periodSide: 'future' }))
    const p = (dist: ReturnType<typeof metricDistribution>, id: string): number =>
      dist.probabilities.find((variant) => variant.id === id)?.p ?? 0
    expect(p(past, 'weather.temperature')).toBeGreaterThan(p(past, 'forecast.temperature'))
    expect(p(future, 'forecast.temperature')).toBeGreaterThan(p(future, 'weather.temperature'))
  })

  it('сторона периода по его виду', () => {
    expect(periodSideOf({ kind: 'now' })).toBe('past')
    expect(periodSideOf({ kind: 'yesterday' })).toBe('past')
    expect(periodSideOf({ kind: 'today' })).toBe('any')
    expect(periodSideOf({ kind: 'tomorrow' })).toBe('future')
    expect(periodSideOf({ kind: 'weekend' })).toBe('future')
    expect(periodSideOf({ kind: 'nextDays', days: 3 })).toBe('future')
    expect(periodSideOf({ kind: 'lastDays', days: 7 })).toBe('past')
    expect(periodSideOf(null)).toBe('any')
  })

  it('псевдоним источника премирует его показатели', () => {
    const withAlias = normalizeQuestion('сколько новых историй на хн')
    const hit = metricDistribution(withAlias, {
      ...options(withAlias),
      sourceAliases: new Set(['src-hn']),
    })
    expect(hit.top.id).toBe('hn.stories')
    expect(METRIC_WORD_KEYS.size).toBeGreaterThan(10)
  })
})
