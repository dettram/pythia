/**
 * Пара с сравнительной степенью — победитель рангом (ADR-018, решения
 * владельца 16.12.2026): «где теплее» — ранг по максимуму за окно, «где
 * чище / холоднее» — минимум, накапливаемый ряд — счёт окна, явное «в
 * среднем» — ранг по средней. Валюты и топливо сравниваются собственным
 * действием compare — их это не меняет.
 */

import { describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const frameFull = (question: string): Frame | null => passGates(decide(question)).frame

describe('пара-победитель: география и воздух', () => {
  it('«где теплее: в Минске или в Варшаве» — ранг по максимуму, не значения пары', () => {
    const frame = frameFull('где теплее: в Минске или в Варшаве')
    expect(frame?.metric).toBe('weather.temperature')
    expect(frame?.aggregate).toBe('max')
    expect(frame?.mode).toBe('rank')
    expect(frame?.entities.location).toEqual(['minsk', 'warsaw'])
  })

  it('«где ветер сильнее» — ранг по максимуму', () => {
    const frame = frameFull('где ветер сильнее: в Вильнюсе или в Риге')
    expect(frame?.metric).toBe('weather.wind')
    expect(frame?.aggregate).toBe('max')
    expect(frame?.mode).toBe('rank')
  })

  it('«где воздух чище» — ранг по минимуму, «грязнее» — по максимуму', () => {
    const cleaner = frameFull('где сейчас воздух чище — в Вильнюсе или в Риге')
    expect(cleaner?.aggregate).toBe('min')
    expect(cleaner?.mode).toBe('rank')
    const dirtier = frameFull('где сейчас воздух грязнее: в Софии или в Будапеште')
    expect(dirtier?.aggregate).toBe('max')
    expect(dirtier?.mode).toBe('rank')
  })
})

describe('пара-победитель: накопление, среднее и границы', () => {
  it('«какая Википедия популярнее — английская или русская» — счёт окна, обе сущности', () => {
    const frame = frameFull('какая Википедия популярнее — английская или русская')
    expect(frame?.metric).toBe('wiki.views')
    expect(frame?.aggregate).toBe('count')
    expect(frame?.mode).toBe('rank')
    expect(frame?.entities.project).toEqual(['en.wikipedia', 'ru.wikipedia'])
    expect(frame?.period).toEqual({ kind: 'lastDays', days: 7 })
  })

  it('явное «в среднем теплее» — ранг по средней, не по экстремуму', () => {
    const frame = frameFull('где за неделю было в среднем теплее — в Варшаве или в Берлине?')
    expect(frame?.aggregate).toBe('avg')
    expect(frame?.mode).toBe('rank')
  })

  it('голый вопрос пары у годового ряда — окно описателя (два года)', () => {
    const frame = frameFull('где живут дольше — в Японии или в Италии')
    expect(frame?.metric).toBe('macro.life_expectancy')
    expect(frame?.mode).toBe('rank')
    expect(frame?.period).toEqual({ kind: 'lastDays', days: 730 })
  })

  it('валюты и топливо — собственное действие compare, не ранг', () => {
    expect(frameFull('что дороже — доллар или евро')?.mode).toBe('compare')
    expect(frameFull('что дороже — доллар или евро')?.aggregate).toBe('compare')
    expect(frameFull('чего в генерации больше — ветра или газа')?.mode).toBe('compare')
    expect(frameFull('чего в генерации больше — ветра или газа')?.aggregate).toBe('compare')
  })
})
