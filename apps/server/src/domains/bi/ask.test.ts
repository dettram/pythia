import { describe, expect, it } from 'vitest'

import { parseBiQuestion } from './ask.js'
import { demoBiRegistry } from './demo.js'

const NOW = Date.parse('2026-12-17T12:00:00.000Z')
const registry = demoBiRegistry()

function parsed(question: string) {
  const result = parseBiQuestion(registry, question, NOW)
  if ('error' in result) {
    throw new Error(`ожидался разбор: ${result.error}`)
  }
  return result
}

function refused(question: string): string {
  const result = parseBiQuestion(registry, question, NOW)
  if (!('error' in result)) {
    throw new Error(`ожидался отказ, получено: ${JSON.stringify(result.input)}`)
  }
  return result.error
}

describe('BI-вопрос: слоты по реестру metrics-as-code', () => {
  it('выручка за последние 30 дней — период и действие по умолчанию', () => {
    const { input, understood } = parsed('какая выручка за последние 30 дней?')
    expect(input).toMatchObject({
      metric: 'sales.revenue',
      period: { kind: 'lastDays', days: 30 },
      filters: [],
      groupBy: null,
      action: 'value',
    })
    expect(understood).toContain('Выручка')
  })

  it('фильтр по значению измерения в родительном/предложном падеже', () => {
    const { input } = parsed('сколько заказов было в Москве за последние 30 дней?')
    expect(input.metric).toBe('sales.orders')
    expect(input.filters).toEqual([{ dimension: 'region', values: ['moscow'] }])
  })

  it('несколько значений одного измерения', () => {
    const { input } = parsed('выручка в Москве и Санкт-Петербурге за вчера')
    expect(input.filters).toEqual([{ dimension: 'region', values: ['moscow', 'spb'] }])
    expect(input.period).toEqual({ kind: 'yesterday' })
  })

  it('рейтинг по региону: разрез и порядок', () => {
    const { input } = parsed('какой регион дал больше всего выручки за последние 30 дней?')
    expect(input.metric).toBe('sales.revenue')
    expect(input.groupBy).toBe('region')
    expect(input.order).toBe('desc')
  })

  it('топ-3 ограничивает срез', () => {
    const { input } = parsed('топ-3 региона по выручке за последние 30 дней')
    expect(input.groupBy).toBe('region')
    expect(input.limit).toBe(3)
  })

  it('«по каналам» — срез без превосходной степени', () => {
    const { input } = parsed('выручка по каналам за 7 дней')
    expect(input.groupBy).toBe('channel')
    expect(input.period).toEqual({ kind: 'lastDays', days: 7 })
  })

  it('самый прибыльный товар', () => {
    const { input } = parsed('какой товар самый прибыльный за последние 30 дней?')
    expect(input.metric).toBe('sales.profit')
    expect(input.groupBy).toBe('product')
  })

  it('изменение к предыдущему периоду', () => {
    const { input, understood } = parsed('как изменилась маржинальность за последние 30 дней?')
    expect(input.metric).toBe('sales.margin')
    expect(input.action).toBe('change')
    expect(understood.join(' ')).toContain('изменение')
  })

  it('«на сколько выросли заказы» — тоже изменение', () => {
    const { input } = parsed('на сколько выросли заказы за последние 30 дней?')
    expect(input.metric).toBe('sales.orders')
    expect(input.action).toBe('change')
  })

  it('фильтр по товару и средняя цена единицы', () => {
    const { input } = parsed('какая средняя цена единицы ноутбука за последние 30 дней?')
    expect(input.metric).toBe('sales.avg_price')
    expect(input.filters).toEqual([{ dimension: 'product', values: ['laptop'] }])
  })

  it('длинный алиас не оставляет лишних слов', () => {
    const { input } = parsed('какое среднее количество товаров в заказе за последние 30 дней?')
    expect(input.metric).toBe('sales.avg_units')
  })

  it('средний чек и клиенты', () => {
    expect(parsed('средний чек в Онлайне за 7 дней').input).toMatchObject({
      metric: 'sales.avg_check',
      filters: [{ dimension: 'channel', values: ['online'] }],
      period: { kind: 'lastDays', days: 7 },
    })
    expect(parsed('сколько клиентов было в Сибири за прошлый месяц?').input).toMatchObject({
      metric: 'sales.customers',
      filters: [{ dimension: 'region', values: ['siberia'] }],
      period: { kind: 'month', year: 2026, month: 11 },
    })
  })

  it('«продажи» — это выручка, а не штуки; худший регион — рейтинг по возрастанию', () => {
    expect(parsed('какие продажи в Москве за 30 дней?').input).toMatchObject({
      metric: 'sales.revenue',
      filters: [{ dimension: 'region', values: ['moscow'] }],
    })
    expect(parsed('какой регион худший по выручке за 30 дней?').input).toMatchObject({
      metric: 'sales.revenue',
      groupBy: 'region',
      order: 'asc',
    })
  })
})

describe('BI-вопрос: периоды', () => {
  it('месяц с годом и без года', () => {
    expect(parsed('выручка за ноябрь 2026').input.period).toEqual({
      kind: 'month',
      year: 2026,
      month: 11,
    })
    expect(parsed('выручка за ноябрь').input.period).toEqual({
      kind: 'month',
      year: 2026,
      month: 11,
    })
  })

  it('календарный год: «за 2026 год», «за этот год», «за прошлый год»', () => {
    expect(parsed('выручка за 2026 год').input.period).toEqual({ kind: 'year', year: 2026 })
    expect(parsed('выручка за этот год').input.period).toEqual({ kind: 'year', year: 2026 })
    expect(parsed('выручка за прошлый год').input.period).toEqual({ kind: 'year', year: 2025 })
  })

  it('сегодня и вчера', () => {
    expect(parsed('заказы за сегодня').input.period).toEqual({ kind: 'today' })
    expect(parsed('выручка за вчера').input.period).toEqual({ kind: 'yesterday' })
  })

  it('число дней и относительные окна', () => {
    expect(parsed('выручка за 14 дней').input.period).toEqual({ kind: 'lastDays', days: 14 })
    expect(parsed('выручка за неделю').input.period).toEqual({ kind: 'lastDays', days: 7 })
    expect(parsed('выручка за квартал').input.period).toEqual({ kind: 'lastDays', days: 90 })
  })
})

describe('BI-вопрос: честный отказ вместо догадки', () => {
  it('неизвестный показатель', () => {
    expect(refused('какая погода в Минске?')).toContain('показател')
  })

  it('непонятное слово в вопросе', () => {
    expect(refused('какая выручка в Антарктиде?')).toContain('антарктиде')
  })

  it('неподдерживаемый период «за прошлую неделю»', () => {
    expect(refused('выручка за прошлую неделю')).toContain('не понял')
  })

  it('произвольный интервал дат', () => {
    expect(refused('выручка с 1 по 30 ноября')).toContain('интервалы')
  })

  it('пустой вопрос', () => {
    expect(refused('  ')).toContain('пустой')
  })
})
