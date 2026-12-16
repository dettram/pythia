/**
 * Семнадцатый круг — закрытые промахи калибровки 16.12 (23 неверных → 9):
 * двойной период «за день … за неделю»; рейтинг по счёту Википедии; пара
 * городов «чище» — сравнение, не спор о направлении; ночной холод — только
 * прошлый период или «ночью»; рейтинг тепла за окно — среднее, явное «в среднем»
 * старше полярности; прогнозное «тепло» — среднее; «когда лучше» — лучшее
 * время; «свободные места» — парковки; «число постов» — истории; «усилился /
 * охватил» — изменение вверх.
 */

import { describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const frameFull = (question: string): Frame | null => passGates(decide(question)).frame

describe('17.А периоды и рейтинг по счёту', () => {
  it('«сколько максимум осадков за день выпадало за неделю» — окно недели', () => {
    const frame = frameFull('сколько максимум осадков за день выпадало в Москве за неделю?')
    expect(frame?.metric).toBe('weather.precipitation')
    expect(frame?.aggregate).toBe('max')
    expect(frame?.period).toEqual({ kind: 'lastDays', days: 7 })
  })

  it('«какой раздел Википедии читают больше всех» — счёт за неделю, рейтинг', () => {
    const frame = frameFull('какой раздел Википедии читают больше всех')
    expect(frame?.metric).toBe('wiki.views')
    expect(frame?.aggregate).toBe('count')
    expect(frame?.period).toEqual({ kind: 'lastDays', days: 7 })
    expect(frame?.mode).toBe('rank')
  })
})

describe('17.Б сравнение и направление', () => {
  it('«где воздух чище — в Минске или в Варшаве» — победитель рангом (ADR-018), не change', () => {
    const frame = frameFull('где сейчас воздух чище — в минске или в варшаве')
    expect(frame?.metric).toBe('air.aqi')
    expect(frame?.aggregate).toBe('min')
    expect(frame?.mode).toBe('rank')
  })

  it('«усилился / охватил» — изменение вверх', () => {
    expect(frameFull('Солнечный ветер за последние часы усилился?')?.aggregate).toBe('change')
    expect(frameFull('интернет в Украине за два года охватил больше людей')?.aggregate).toBe(
      'change',
    )
  })
})

describe('17.В ночной холод и тепло', () => {
  it('«щас холодно?» — текущее значение, не минимум', () => {
    expect(frameFull('щас холодно в варшаве?')?.aggregate).toBe('last')
  })

  it('«как холодно было вчера ночью» — минимум', () => {
    expect(frameFull('как холодно было вчера ночью в Вильнюсе')?.aggregate).toBe('min')
  })

  it('прогнозное «тепло будет?» — среднее, «пик тепла» — максимум', () => {
    expect(frameFull('Завтра в Вене тепло будет?')?.aggregate).toBe('avg')
    expect(frameFull('На выходных в Вене тепло будет?')?.aggregate).toBe('avg')
    expect(frameFull('пик тепла в Вене на три дня')?.aggregate).toBe('max')
  })

  it('рейтинг тепла за неделю — среднее окна, явное «в среднем» старше полярности', () => {
    const ranked = frameFull('в каком городе за неделю было теплее всего')
    expect(ranked?.aggregate).toBe('avg')
    expect(ranked?.mode).toBe('rank')
    const explicit = frameFull('В каком городе неделя в среднем выдалась теплее всего?')
    expect(explicit?.aggregate).toBe('avg')
    expect(explicit?.mode).toBe('rank')
  })
})

describe('17.Г лучшее время и показатели', () => {
  it('«когда лучше стирку запустить…» — лучшее время', () => {
    expect(
      frameFull('когда лучше стирку запустить, чтобы электричество чище было')?.aggregate,
    ).toBe('best_time')
  })

  it('«свободные места на станциях велопроката» — парковки', () => {
    expect(frameFull('сколько щас свободных мест на станциях велопроката в Осло')?.metric).toBe(
      'oslo.docks_free',
    )
  })

  it('«число постов» — новые истории, не очки', () => {
    const frame = frameFull('Какая тема сейчас самая обсуждаемая по числу постов?')
    expect(frame?.metric).toBe('hn.stories')
  })

  it('правило общее: существительное решает без частных случаев', () => {
    // Синоним, которого нет ни в одном правиле кода: «стойка» объявлена в
    // описателе парковок.
    expect(frameFull('сколько щас свободных стоек на станциях в Осло')?.metric).toBe(
      'oslo.docks_free',
    )
    // Обратный обмен пары: очки, а не истории.
    expect(frameFull('сколько очков набрала тема за неделю')?.metric).toBe('hn.points')
    // Счёт и сила в паре землетрясений.
    expect(frameFull('сколько толчков случилось за неделю')?.metric).toBe('geo.quakes')
    expect(frameFull('какой силы толчки были за неделю')?.metric).toBe('geo.magnitude')
  })
})
