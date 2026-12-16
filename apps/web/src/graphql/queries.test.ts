import { parse, print } from 'graphql'
import { describe, expect, it } from 'vitest'
import {
  ASK_ORACLE_QUERY,
  CARBON_CLEAN_QUERY,
  DEV_QUERY_EXAMPLES,
  ORACLE_INSIGHTS_QUERY,
  PYTHIA_HOME_QUERY,
  SOURCE_RUNS_QUERY,
} from './queries'

describe('документы с фрагментами', () => {
  it('главный документ приносит свежесть и все шесть наборов наблюдений', () => {
    const text = print(PYTHIA_HOME_QUERY)
    expect(text).toContain('dataUntil')
    for (const field of [
      'hnInsights',
      'weatherInsights',
      'wikiInsights',
      'geoInsights',
      'energyInsights',
      'financeInsights',
    ]) {
      expect(text).toContain(field)
    }
    expect(text).toContain('fragment SourceCard on Source')
  })

  it('журнал сборов несёт счётчики статусов и свой фрагмент', () => {
    const text = print(SOURCE_RUNS_QUERY)
    expect(text).toContain('$status: SourceStatus')
    expect(text).toContain('okRuns: sourceRuns')
    expect(text).toContain('fragment SourceRunCard on SourceRun')
    expect(text).toContain('...SourceCard')
  })

  it('наблюдения — отдельным документом с шестью фрагментами-пометами', () => {
    const text = print(ORACLE_INSIGHTS_QUERY)
    expect(text).toContain('fragment HnInsightCard on HnInsight')
    expect(text).toContain('fragment FinanceInsightCard on FinanceInsight')
  })

  it('все документы валидны: парсятся вместе со своими фрагментами', () => {
    for (const document of [
      PYTHIA_HOME_QUERY,
      SOURCE_RUNS_QUERY,
      ORACLE_INSIGHTS_QUERY,
      CARBON_CLEAN_QUERY,
    ]) {
      expect(() => parse(print(document))).not.toThrow()
    }
  })

  it('окно чистого времени берёт прогноз ближайших суток', () => {
    const text = print(CARBON_CLEAN_QUERY)
    expect(text).toContain('kind: FORECAST')
    expect(text).toContain('INTERVAL_ASC')
  })
})

describe('примеры для разработчиков', () => {
  it('это настоящие константы: источники и свежесть, наблюдения, журнал сборов', () => {
    expect(DEV_QUERY_EXAMPLES.map((example) => example.document)).toEqual([
      PYTHIA_HOME_QUERY,
      ORACLE_INSIGHTS_QUERY,
      SOURCE_RUNS_QUERY,
    ])
  })

  it('документ «Спросить» печатается и разбирается — его же покажет экран', () => {
    const text = print(ASK_ORACLE_QUERY)
    expect(text).toContain('query AskOracle')
    expect(() => parse(text)).not.toThrow()
  })
})
