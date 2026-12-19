import { describe, expect, it } from 'vitest'
import {
  MAX_INSIGHTS,
  MAX_INSIGHTS_PER_SOURCE,
  limitInsights,
  mergeInsights,
  type Insight,
  type InsightItem,
  type InsightSets,
} from './insights'

const item = (overrides: Partial<InsightItem>): InsightItem => ({
  id: 'i1',
  kind: 'fact',
  title: 'Наблюдение',
  detail: 'Пояснение',
  significance: 0.5,
  observedAt: '2026-12-08T10:00:00Z',
  refId: null,
  refLabel: null,
  ...overrides,
})

const sets = (overrides: Partial<Record<keyof InsightSets, InsightItem[]>> = {}): InsightSets => ({
  hnInsights: [],
  weatherInsights: [],
  wikiInsights: [],
  geoInsights: [],
  energyInsights: [],
  financeInsights: [],
  ...overrides,
})

describe('mergeInsights', () => {
  it('сливает шесть наборов и упорядочивает по важности', () => {
    const merged = mergeInsights(
      sets({
        hnInsights: [item({ id: 'h1', significance: 0.3, title: 'Лента' })],
        weatherInsights: [item({ id: 'w1', significance: 0.9, title: 'Погода' })],
        wikiInsights: [item({ id: 'k1', significance: 0.6, title: 'Вики' })],
        geoInsights: [item({ id: 'g1', significance: 0.3, title: 'Земля' })],
        energyInsights: [item({ id: 'e1', significance: 0.1, title: 'Энергия' })],
        financeInsights: [item({ id: 'f1', significance: 0.8, title: 'Курсы' })],
      }),
    )
    expect(merged.map((insight) => insight.title)).toEqual([
      'Погода',
      'Курсы',
      'Вики',
      'Лента',
      'Земля',
      'Энергия',
    ])
  })

  it('при равной важности домены идут в порядке документа (устойчивая сортировка)', () => {
    const merged = mergeInsights(
      sets({
        hnInsights: [item({ id: 'h1', significance: 0.5, title: 'первый' })],
        weatherInsights: [item({ id: 'w1', significance: 0.5, title: 'второй' })],
      }),
    )
    expect(merged.map((insight) => insight.title)).toEqual(['первый', 'второй'])
  })

  it('берёт не больше двух наблюдений от одного источника', () => {
    const merged = mergeInsights(
      sets({
        hnInsights: [
          item({ id: 'h1', significance: 0.99 }),
          item({ id: 'h2', significance: 0.98 }),
          item({ id: 'h3', significance: 0.97 }),
        ],
        wikiInsights: [item({ id: 'k1', significance: 0.2 })],
      }),
    )
    const fromHn = merged.filter((insight) => insight.domain === 'hn')
    expect(fromHn).toHaveLength(MAX_INSIGHTS_PER_SOURCE)
    // Третье наблюдение ленты пропущено, окно заняла вики.
    expect(merged.some((insight) => insight.key === 'hn-h3')).toBe(false)
    expect(merged.some((insight) => insight.key === 'wiki-k1')).toBe(true)
  })

  it('показывает не больше шести наблюдений', () => {
    const merged = mergeInsights(
      sets({
        hnInsights: [item({ id: 'h1', significance: 0.9 }), item({ id: 'h2', significance: 0.8 })],
        weatherInsights: [
          item({ id: 'w1', significance: 0.7 }),
          item({ id: 'w2', significance: 0.6 }),
        ],
        wikiInsights: [
          item({ id: 'k1', significance: 0.5 }),
          item({ id: 'k2', significance: 0.4 }),
        ],
        geoInsights: [item({ id: 'g1', significance: 0.3 })],
      }),
    )
    expect(merged).toHaveLength(MAX_INSIGHTS)
  })

  it('снабжает наблюдение пометой вида, названием источника и адресом экрана', () => {
    const [record, unknown] = mergeInsights(
      sets({
        hnInsights: [item({ id: 'h1', kind: 'record', significance: 0.9 })],
        weatherInsights: [item({ id: 'w1', kind: 'инопланетное', significance: 0.5 })],
      }),
    )
    expect(record?.kindLabel).toBe('рекорд')
    expect(record?.kindTone).toBe('badge--ok')
    expect(record?.sourceLabel).toBe('Лента')
    expect(record?.href).toBe('#source/hn')
    expect(unknown?.kindLabel).toBe('инопланетное')
    expect(unknown?.kindTone).toBe('badge--muted')
  })

  it('пустые наборы дают пустой список', () => {
    expect(mergeInsights(sets())).toEqual([])
  })
})

describe('limitInsights', () => {
  const insight = (domain: Insight['domain'], significance: number, key: string): Insight => ({
    key,
    domain,
    sourceLabel: domain,
    kind: 'fact',
    kindLabel: 'факт',
    kindTone: 'badge--muted',
    title: key,
    detail: '',
    significance,
    observedAt: null,
    href: '#source/' + domain,
  })

  it('архив режется до шести строк и не больше двух от источника', () => {
    const all: Insight[] = []
    for (const domain of ['hn', 'weather', 'wiki', 'geo'] as const) {
      all.push(
        insight(domain, 0.9, `${domain}-1`),
        insight(domain, 0.8, `${domain}-2`),
        insight(domain, 0.7, `${domain}-3`),
      )
    }
    const capped = limitInsights(all)
    expect(capped).toHaveLength(MAX_INSIGHTS)
    const perSource = new Map<string, number>()
    for (const entry of capped) {
      perSource.set(entry.domain, (perSource.get(entry.domain) ?? 0) + 1)
    }
    expect(Math.max(...perSource.values())).toBeLessThanOrEqual(MAX_INSIGHTS_PER_SOURCE)
    expect(capped[0]?.key).toBe('hn-1')
  })
})
