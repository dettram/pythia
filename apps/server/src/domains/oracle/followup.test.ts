import { describe, expect, it } from 'vitest'

import type { Frame } from './catalog.js'
import { applyFollowUp, followUpUnderstood } from './followup.js'

const weather = (): Frame => ({
  metric: 'weather.temperature',
  aggregate: 'last',
  period: { kind: 'now' },
  entities: { location: ['minsk'] },
  mode: 'value',
  direction: null,
})

const rank = (): Frame => ({
  metric: 'weather.temperature',
  aggregate: 'max',
  period: { kind: 'now' },
  entities: {},
  mode: 'rank',
  direction: null,
})

describe('follow-up: чистые уточнения', () => {
  it('«а в Варшаве?» заменяет город в рамке-значении', () => {
    const result = applyFollowUp('а в Варшаве?', weather())
    expect(result?.kind).toBe('entity')
    expect(result?.frame.entities.location).toEqual(['warsaw'])
    expect(result?.frame.metric).toBe('weather.temperature')
    expect(result?.frame.aggregate).toBe('last')
  })

  it('«а за месяц?» меняет период на 30 дней', () => {
    const result = applyFollowUp('а за месяц?', weather())
    expect(result?.kind).toBe('period')
    expect(result?.frame.period).toEqual({ kind: 'lastDays', days: 30 })
  })

  it('«а вчера?» — период вчера', () => {
    const result = applyFollowUp('а вчера?', weather())
    expect(result?.kind).toBe('period')
    expect(result?.frame.period).toEqual({ kind: 'yesterday' })
  })

  it('«а в среднем?» и «а максимум?» меняют действие', () => {
    expect(applyFollowUp('а в среднем?', weather())?.frame.aggregate).toBe('avg')
    expect(applyFollowUp('а максимум?', weather())?.frame.aggregate).toBe('max')
  })

  it('период можно уточнить и у рейтинга', () => {
    const result = applyFollowUp('а за месяц?', rank())
    expect(result?.kind).toBe('period')
    expect(result?.frame.mode).toBe('rank')
    expect(result?.frame.period).toEqual({ kind: 'lastDays', days: 30 })
  })

  it('«а доллар?» меняет валюту, а не город', () => {
    const previous: Frame = {
      metric: 'fx.rate',
      aggregate: 'last',
      period: { kind: 'now' },
      entities: { currency: ['CHF'] },
      mode: 'value',
      direction: null,
    }
    const result = applyFollowUp('а доллар?', previous)
    expect(result?.kind).toBe('entity')
    expect(result?.frame.entities.currency).toEqual(['USD'])
  })

  it('«Понято» перечисляет показатель, город, период и действие', () => {
    const understood = followUpUnderstood(weather())
    expect(understood[0]).toBe('Температура воздуха')
    expect(understood).toContain('Минск')
    expect(understood.some((part) => part.includes('сейчас'))).toBe(true)
    expect(understood).toContain('последнее значение')
  })

  it('«Понято» считает окно периода по поясу города — как в ответе', () => {
    const frame: Frame = { ...weather(), period: { kind: 'lastDays', days: 30 } }
    // 23:55 UTC 18 декабря — в Минске (UTC+3) уже 19 декабря: окно 20 ноя–19 дек.
    const understood = followUpUnderstood(frame, Date.parse('2026-12-18T23:55:00.000Z'))
    expect(understood.some((part) => part.includes('20 ноя–19 дек'))).toBe(true)
  })
})

describe('follow-up: не угадывает чужие вопросы', () => {
  it('новый полный вопрос — не follow-up', () => {
    expect(applyFollowUp('какая инфляция в Польше?', weather())).toBeNull()
  })

  it('сущность и лишнее слово — не follow-up', () => {
    expect(applyFollowUp('а в Варшаве и доллар?', weather())).toBeNull()
  })

  it('сущность для рейтинга не меняет режим ранга молча', () => {
    expect(applyFollowUp('а в Варшаве?', rank())).toBeNull()
  })

  it('неподдерживаемое действие не принимается', () => {
    const previous: Frame = {
      metric: 'weather.temperature',
      aggregate: 'last',
      period: { kind: 'now' },
      entities: { location: ['minsk'] },
      mode: 'value',
      direction: null,
    }
    expect(applyFollowUp('а сумма?', previous)).toBeNull()
  })
})
