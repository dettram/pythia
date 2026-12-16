/**
 * Микро-круг — четыре точечных дефекта после живой пробы: глагол изменения
 * в слоте рода — не неизвестная валюта; «стало ли больше землетрясений» —
 * счёт событий, не магнитуда; «стало ли теплее» — изменение температуры;
 * расплывчатый вопрос о важном — наблюдения оракула или уточнение, а не
 * число одного показателя с уверенностью 0,50.
 */

import { describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const outcomeOf = (question: string): string => passGates(decide(question)).outcome
const frameFull = (question: string): Frame | null => passGates(decide(question)).frame

describe('микро-круг: глагол изменения в слоте «курс»', () => {
  it('«упал ли курс франка за неделю» — изменение франка к евро', () => {
    const frame = frameFull('упал ли курс франка за неделю')
    expect(frame?.metric).toBe('fx.rate')
    expect(frame?.aggregate).toBe('change')
    expect(outcomeOf('упал ли курс франка за неделю')).toBe('answer')
  })

  it('«вырос ли курс иены» и «подешевел ли фунт» — те же формы', () => {
    expect(outcomeOf('вырос ли курс иены')).toBe('answer')
    expect(outcomeOf('подешевел ли фунт за месяц')).toBe('answer')
  })

  it('«упала ли крона» — не отказ по глаголу (омоним ведёт к уточнению)', () => {
    const gate = passGates(decide('упала ли крона'))
    expect(gate.outcome).not.toBe('refuse')
    expect(gate.frame?.metric === 'fx.rate' || gate.outcome === 'clarify').toBe(true)
  })
})

describe('микро-круг: счёт событий, а не магнитуда', () => {
  it('«стало ли больше землетрясений» — счёт событий с изменением', () => {
    const frame = frameFull('стало ли больше землетрясений в японии за месяц')
    expect(frame?.metric).toBe('geo.quakes')
    expect(frame?.aggregate).toBe('change')
    expect(outcomeOf('стало ли больше землетрясений в японии за месяц')).toBe('answer')
  })

  it('магнитуда остаётся при словах силы', () => {
    expect(frameFull('самое сильное землетрясение за месяц')?.metric).toBe('geo.magnitude')
    expect(frameFull('какое землетрясение самое мощное за тридцать дней')?.metric).toBe(
      'geo.magnitude',
    )
    expect(frameFull('какая магнитуда землетрясений в Японии за месяц')?.metric).toBe(
      'geo.magnitude',
    )
  })

  it('рейтинг счёта по странам не сломан', () => {
    const frame = frameFull('где за неделю было больше всего землетрясений')
    expect(frame?.metric).toBe('geo.quakes')
    expect(frame?.aggregate).toBe('count')
    expect(frame?.mode).toBe('rank')
  })
})

describe('микро-круг: «стало ли теплее» — изменение', () => {
  it('«стало ли теплее в варшаве за ноябрь» — изменение температуры', () => {
    const frame = frameFull('стало ли теплее в варшаве за ноябрь')
    expect(frame?.metric).toBe('weather.temperature')
    expect(frame?.aggregate).toBe('change')
    expect(outcomeOf('стало ли теплее в варшаве за ноябрь')).toBe('answer')
  })

  it('«выросла ли температура» и «изменилась ли» работают как раньше', () => {
    expect(frameFull('выросла ли температура в варшаве за ноябрь')?.aggregate).toBe('change')
    expect(outcomeOf('изменилась ли температура в Минске за неделю')).not.toBe('refuse')
  })
})

describe('микро-круг: расплывчатый вопрос — наблюдения, не число', () => {
  it('«что в мире сегодня случилось важного?» — наблюдения оракула', () => {
    const frame = frameFull('что в мире сегодня случилось важного?')
    expect(frame?.metric).toBe('meta.insights')
    expect(outcomeOf('что в мире сегодня случилось важного?')).toBe('answer')
  })

  it('«что интересного произошло» — наблюдения или уточнение, не число', () => {
    const gate = passGates(decide('что интересного произошло на этой неделе'))
    expect(gate.frame?.metric).toBe('meta.insights')
    expect(gate.outcome === 'answer' || gate.outcome === 'clarify').toBe(true)
  })

  it('вопрос с названной величиной отвечает как раньше', () => {
    expect(outcomeOf('сколько было землетрясений в японии за месяц')).toBe('answer')
  })
})

describe('микро-круг 3: незнакомое топливо и полярность энергии', () => {
  it('«дров / торфа / энергобаланса» — отказ, не уголь и не лента', () => {
    expect(outcomeOf('какова доля дров в генерации за сегодня')).toBe('refuse')
    expect(outcomeOf('каков уровень топливной смеси дров за последние 10 дней')).toBe('refuse')
    expect(outcomeOf('пик генерации дров сегодня')).toBe('refuse')
    expect(outcomeOf('энергобаланс торфа за 14 дней в среднем')).toBe('refuse')
    expect(frameFull('какова доля дров в генерации за сегодня')?.metric).not.toBe('fuel_share_coal')
    expect(frameFull('энергобаланс торфа за 14 дней в среднем')?.metric).not.toBe('hn.stories')
  })

  it('известное топливо в тех же формулировках отвечает', () => {
    expect(outcomeOf('каков уровень топливной смеси газа за последние 10 дней')).toBe('answer')
    expect(outcomeOf('какова доля угля в генерации за сегодня')).toBe('answer')
  })

  it('«самый грязный момент по энергии» — максимум углеродоёмкости', () => {
    const frame = frameFull('Какой был самый грязный момент по энергии за последние семь дней?')
    expect(frame?.metric).toBe('energy.intensity')
    expect(frame?.aggregate).toBe('max')
    expect(frameFull('когда энергия грязнее всего')?.aggregate).toBe('max')
    expect(frameFull('самый чистый момент по энергии за неделю')?.aggregate).toBe('min')
  })
})

describe('микро-круг 3: агрегат Всемирного банка и богаче', () => {
  it('«Смешанные страны МАР» — агрегат, не Сан-Марино', () => {
    const gate = passGates(decide('следующий праздник по стране Смешанные страны МАР'))
    expect(gate.outcome).toBe('refuse')
    expect(gate.reason ?? '').toContain('агрегат')
  })

  it('«Восточной и Южной Африке» — агрегат со связкой «и», а не ЮАР', () => {
    // Подпись «Восточная и Южная Африка» со связкой внутри: подряд стоящие
    // слова фразы её не находили, и побеждала короткая подпись «Южная Африка».
    const gate = passGates(decide('сколько населения в восточной и южной африке'))
    expect(gate.outcome).toBe('refuse')
    expect(gate.reason ?? '').toContain('агрегат')
    expect(gate.reason ?? '').toContain('восточной и южной африке')
  })

  it('«Западной и Центральной Африке» — та же связка', () => {
    const gate = passGates(decide('интернет в западной и центральной африке'))
    expect(gate.outcome).toBe('refuse')
    expect(gate.reason ?? '').toContain('агрегат')
  })

  it('ЮАР без агрегата остаётся ЮАР', () => {
    const frame = frameFull('население южной африки')
    expect(frame?.entities.economy).toEqual(['ZAF'])
  })

  it('«Где живут богаче — в Австрии или в Венгрии?» — душевой ВВП сравнением', () => {
    const frame = frameFull('Где живут богаче — в Австрии или в Венгрии?')
    expect(frame?.metric).toBe('macro.gdp_per_capita')
    expect(frame?.mode).toBe('compare')
    expect(frame?.entities.economy).toEqual(['AUT', 'HUN'])
    expect(outcomeOf('Где живут богаче — в Австрии или в Венгрии?')).toBe('answer')
  })
})
