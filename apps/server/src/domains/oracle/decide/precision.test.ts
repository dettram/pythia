/**
 * Восьмой круг — только точность: автоперестановка внутри семейства-близнеца
 * и никуда дальше; сущность чужого вида — отказ; род без величины — отказ;
 * рейтинги по названной величине; слова изменения; «Испания» ≠ Панама;
 * прошедший период → архив, не прогноз; пара валют — среднее без слова
 * сравнения; полярность цен и уровней.
 */

import { describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const outcomeOf = (question: string): string => passGates(decide(question)).outcome
const frameFull = (question: string): Frame | null => passGates(decide(question)).frame

describe('восьмой круг: перестановка только внутри близнецов', () => {
  it('«сколько землетрясений было в Минске» — уточнение, не ответ про ближайшее', () => {
    const gate = passGates(decide('сколько землетрясений было в Минске за неделю'))
    expect(gate.outcome).not.toBe('answer')
  })

  it('«торф какую долю в генерации» — отказа по слоту топлива', () => {
    expect(outcomeOf('торф какую долю в генерации занимает')).toBe('refuse')
  })

  it('«какая температура в Германии щас» — отказа: Германия не город', () => {
    expect(outcomeOf('какая температура в Германии щас')).toBe('refuse')
    expect(passGates(decide('какая температура в Германии щас')).reason ?? '').toContain('Германия')
  })

  it('«какой ВВП у Риги» — отказа: Рига город, а не страна', () => {
    const gate = passGates(decide('какой ВВП у Риги'))
    expect(gate.outcome).toBe('refuse')
    expect(gate.reason ?? '').toContain('Рига')
    expect(gate.reason ?? '').not.toContain('такой экономики нет')
  })

  it('«сколько безработица в Москве» — не ложное «такой экономики нет»', () => {
    const gate = passGates(decide('сколько безработица в Москве'))
    // девятый круг: Москва — известный город; ложного «такой экономики нет»
    // не утверждаем — исход уточнение или честный отказ
    expect(gate.outcome).not.toBe('answer')
    expect(gate.reason ?? '').not.toContain('такой экономики нет')
  })

  it('«какая страна самая солнечная» — показателя нет: отказ или тишина', () => {
    expect(['refuse', 'none']).toContain(outcomeOf('какая страна самая солнечная'))
  })

  it('«температура воздуха в Минске завтра» без различающих слов — почасовая (12 круг)', () => {
    const gate = passGates(decide('какая температура воздуха в Минске завтра'))
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('forecast.temperature')
  })
})

describe('восьмой круг: рейтинги по названной величине', () => {
  it('«у какой страны население больше всего» — население по странам', () => {
    const frame = frameFull('у какой страны население больше всего')
    expect(frame?.metric).toBe('macro.population')
    expect(frame?.mode).toBe('rank')
  })

  it('«где люди живут дольше всего» — продолжительность жизни, ранжирование', () => {
    const frame = frameFull('где люди живут дольше всего')
    expect(frame?.metric).toBe('macro.life_expectancy')
    expect(frame?.mode).toBe('rank')
  })

  it('«какое топливо главнее всех в генерации» — ранжирование долей', () => {
    const frame = frameFull('какое топливо щас главнее всех в генерации')
    expect(frame?.metric).toBe('energy.fuel_share')
    expect(frame?.mode).toBe('rank')
  })

  it('«кто больше всех выбрасывает CO2» — выбросы стран, максимум', () => {
    const frame = frameFull('кто больше всех выбрасывает CO2')
    expect(frame?.metric).toBe('macro.co2_emissions')
    expect(frame?.mode).toBe('rank')
    expect(['max', 'top']).toContain(frame?.aggregate)
  })

  it('«где за неделю было больше всего землетрясений» — счёт событий, не магнитуда', () => {
    const frame = frameFull('где за неделю было больше всего землетрясений')
    expect(frame?.metric).toBe('geo.quakes')
    expect(frame?.aggregate).toBe('count')
    expect(frame?.mode).toBe('rank')
  })

  it('«где самое дорогое электричество для дома» — максимум цены', () => {
    const frame = frameFull('где самое дорогое электричество для дома')
    expect(frame?.metric).toBe('eurostat.electricity_price')
    expect(frame?.aggregate).toBe('max')
  })
})

describe('восьмой круг: разговорные слова величин', () => {
  it('«сколько людей жило в Польше» — население', () => {
    const gate = passGates(decide('сколько людей жило в Польше'))
    expect(gate.frame?.metric).toBe('macro.population')
    expect(gate.outcome).toBe('answer')
  })

  it('«свободные места на станциях Осло» — свободные парковки', () => {
    expect(frameFull('свободные места на станциях Осло')?.metric).toBe('oslo.docks_free')
  })

  it('«экономика страны растёт быстрее или медленнее» — рост ВВП', () => {
    expect(frameFull('экономика страны растёт быстрее или медленнее')?.metric).toBe(
      'eurostat.gdp_growth',
    )
  })

  it('«инфляция скакнула» — изменение инфляции', () => {
    const frame = frameFull('инфляция скакнула')
    expect(['macro.inflation', 'eurostat.inflation']).toContain(frame?.metric)
    expect(frame?.aggregate).toBe('change')
  })
})

describe('восьмой круг: слова изменения', () => {
  it('«велосипедов стало больше или меньше» — изменение, не последнее значение', () => {
    const frame = frameFull('велосипедов стало больше или меньше')
    expect(frame?.metric).toBe('oslo.bikes_available')
    expect(frame?.aggregate).toBe('change')
  })

  it('«выросло или упало» — изменение', () => {
    const frame = frameFull('выбросы Польши выросло или упало за год')
    expect(frame?.aggregate).toBe('change')
  })
})

describe('восьмой круг: Испания не Панама', () => {
  it('«какая инфляция в Испании» — Испания (ESP), не Панама', () => {
    const decided = decide('какая инфляция в Испании')
    expect(decided.entities.economy).toEqual(['ESP'])
    const gate = passGates(decided)
    expect(gate.frame?.metric ?? decided.metric.choice).not.toBe('owid.renewables_share')
    expect(JSON.stringify(decided.entities)).not.toContain('PAN')
  })

  it('«в Греции или в Испании» — Панамы нет среди сущностей', () => {
    const decided = decide('в Греции или в Испании')
    expect(JSON.stringify(decided.entities)).not.toContain('PAN')
    expect(outcomeOf('в Греции или в Испании')).not.toBe('answer')
  })

  it('псевдонимы и подписи узнаются как раньше: «в Германии», «доллар»', () => {
    expect(decide('какой ввп в Германии').entities.economy).toEqual(['DEU'])
    expect(decide('курс доллара').entities.currency).toEqual(['USD'])
    expect(decide('доля угля в генерации').entities.fuel).toEqual(['coal'])
    expect(decide('сколько людей живёт в Польше').entities.economy).toEqual(['POL'])
  })
})

describe('восьмой круг: прогноз не отвечает о прошлом', () => {
  it('«какая средняя температура была в Берлине за последние семь дней» — архив', () => {
    const gate = passGates(
      decide('какая средняя температура была в Берлине за последние семь дней'),
    )
    expect(gate.frame?.metric).toBe('weather.temperature')
    expect(gate.frame?.aggregate).toBe('avg')
    expect(gate.frame?.period).toEqual({ kind: 'lastDays', days: 7 })
    expect(gate.frame?.metric.startsWith('forecast')).toBe(false)
  })

  it('«средняя температура в Минске за десять дней какая была» — архив', () => {
    const gate = passGates(decide('средняя температура в Минске за десять дней какая была'))
    expect(gate.frame?.metric).toBe('weather.temperature')
    expect(gate.frame?.metric.startsWith('forecast')).toBe(false)
  })

  it('прогноз на будущее остаётся прогнозом', () => {
    expect(
      frameFull('какая средняя температура в Минске на выходных')?.metric.startsWith('forecast'),
    ).toBe(true)
  })
})

describe('восьмой круг: пара валют и среднее', () => {
  it('«средний курс иены к евро за неделю» — среднее, не сравнение', () => {
    const frame = frameFull('средний курс иены к евро за неделю')
    expect(frame?.metric).toBe('fx.rate')
    expect(frame?.aggregate).toBe('avg')
    expect(frame?.mode).not.toBe('compare')
  })

  it('«сколько в среднем стоил доллар к евро за последние 10 дней» — среднее', () => {
    const frame = frameFull('сколько в среднем стоил доллар к евро за последние 10 дней')
    expect(frame?.aggregate).toBe('avg')
    expect(frame?.mode).not.toBe('compare')
  })

  it('слова сравнения по-прежнему сравнивают пару', () => {
    const frame = frameFull('что дороже — доллар или евро')
    expect(frame?.mode).toBe('compare')
  })
})

describe('восьмой круг: полярность цен и уровней', () => {
  it('«самая высокая безработица» — максимум', () => {
    const frame = frameFull('где безработица самая высокая')
    expect(frame?.metric).toBe('eurostat.unemployment')
    expect(frame?.aggregate).toBe('max')
  })

  it('«самая низкая инфляция» — минимум', () => {
    const frame = frameFull('где инфляция самая низкая')
    expect(['eurostat.inflation', 'macro.inflation']).toContain(frame?.metric)
    expect(frame?.aggregate).toBe('min')
  })

  it('«самая дешёвая валюта» — минимум курса', () => {
    const frame = frameFull('какая валюта самая дешёвая сейчас')
    expect(frame?.metric).toBe('fx.rate')
    expect(frame?.aggregate).toBe('min')
  })

  it('оценочная полярность сохранена: «самый грязный воздух» — максимум AQI', () => {
    const frame = frameFull('где воздух самый грязный за неделю')
    expect(frame?.metric).toBe('air.aqi')
    expect(frame?.aggregate).toBe('max')
  })
})
