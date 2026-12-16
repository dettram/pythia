/**
 * Десятый круг — последние неверные ответы контрольного набора:
 * «сколько торфа в генерации» — отказ, а не счёт историй ленты; «какой
 * сейчас ветер в Португалии» — погодный ветер, а не энергетика страны;
 * рейтинги («теплее всего», «главное топливо») — главным значением
 * сущность; «экономика больше» — уровень ВВП, «экономика растёт» — рост;
 * «до скольки опускался» — минимум; «больше всего осадков» — сумма;
 * «свободные велосипеды» — велосипеды, «свободные места» — парковки.
 */

import { describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const outcomeOf = (question: string): string => passGates(decide(question)).outcome
const frameFull = (question: string): Frame | null => passGates(decide(question)).frame

describe('десятый круг: незнакомое топливо в долевом контексте', () => {
  it('«в генерации / в выработке / в энергосистеме» — тот же отказ, что при «даёт»', () => {
    expect(outcomeOf('сколько торфа в генерации')).toBe('refuse')
    expect(outcomeOf('сколько иттрию в выработке')).toBe('refuse')
    expect(outcomeOf('сколько пельменей в энергосистеме')).not.toBe('answer')
  })

  it('лента и другие темы не отвечают за топливо', () => {
    const gate = passGates(decide('сколько торфа в генерации'))
    expect(gate.frame?.metric).not.toBe('hn.stories')
  })

  it('известные топлива в том же контексте отвечают', () => {
    expect(outcomeOf('сколько газа в генерации')).toBe('answer')
    expect(outcomeOf('какая доля атома в генерации')).toBe('answer')
  })
})

describe('десятый круг: ветер без энергетики — скорость ветра', () => {
  it('«какой сейчас ветер в Португалии» — не доля возобновляемой энергетики', () => {
    const gate = passGates(decide('какой сейчас ветер в Португалии'))
    expect(gate.frame?.metric).toBe('weather.wind')
    expect(gate.outcome).not.toBe('answer')
  })

  it('ветер с энергетической лексикой остаётся долей', () => {
    expect(frameFull('ветер даёт сколько процентов от выработки')?.metric).toBe('energy.fuel_share')
    expect(frameFull('доля ветра в Британии сейчас')?.metric).toBe('energy.fuel_share')
  })

  it('солнечный ветер — космос, погодный своп не действует', () => {
    expect(frameFull('скорость солнечного ветра сейчас')?.metric).toBe('space.solar_wind_speed')
  })
})

describe('десятый круг: рейтинги — сущность, а не число', () => {
  it('«в каком городе сейчас теплее всего» — температура городов, максимум', () => {
    const frame = frameFull('в каком городе сейчас теплее всего')
    expect(frame?.metric).toBe('weather.temperature')
    expect(frame?.mode).toBe('rank')
    expect(frame?.aggregate).toBe('max')
  })

  it('«какое топливо сейчас главное в генерации» — доля топлива, рейтинг', () => {
    const frame = frameFull('какое топливо сейчас главное в генерации')
    expect(frame?.metric).toBe('energy.fuel_share')
    expect(frame?.mode).toBe('rank')
  })
})

describe('десятый круг: экономика — уровень или рост', () => {
  it('«у кого экономика больше: у Германии или у Польши» — уровень ВВП', () => {
    const frame = frameFull('у кого экономика больше: у Германии или у Польши')
    expect(frame?.metric).toBe('macro.gdp')
  })

  it('«экономика страны растёт быстрее или медленнее» — рост ВВП', () => {
    const frame = frameFull('экономика страны растёт быстрее или медленнее')
    expect(frame?.metric).toBe('eurostat.gdp_growth')
    expect(outcomeOf('экономика страны растёт быстрее или медленнее')).toBe('answer')
  })

  it('«экономика — лидер по население» ведёт названная величина', () => {
    const frame = frameFull('какая экономика — лидер по население сейчас')
    expect(frame?.metric).toBe('macro.population')
  })

  it('«у какой страны население больше всего» — население, не осадки', () => {
    const frame = frameFull('у какой страны население больше всего')
    expect(frame?.metric).toBe('macro.population')
    expect(outcomeOf('у какой страны население больше всего')).toBe('answer')
  })
})

describe('десятый круг: величина, а не соседняя', () => {
  it('«до скольки опускался курс» — минимум', () => {
    const frame = frameFull('до скольки опускался курс доллара за месяц')
    expect(frame?.metric).toBe('fx.rate')
    expect(frame?.aggregate).toBe('min')
  })

  it('«в каком городе ожидается больше всего осадков завтра» — сумма', () => {
    const frame = frameFull('в каком городе ожидается больше всего осадков завтра')
    expect(frame?.metric).toBe('forecast.precipitation_sum')
    // Ров 2 (ADR-014): «Осло» — псевдоним источника велосипедов, а не город
    // прогноза. Прежний ответ молча выбрасывал слово и считал осадки по всем
    // городам; честный отказ лучше неверного ответа.
    expect(outcomeOf('будет ли дождь в Осло завтра')).toBe('refuse')
  })

  it('«свободные велосипеды» — велосипеды, «свободные места» — парковки', () => {
    const bikes = passGates(decide('сколько свободных велосипедов сейчас в Осло'))
    expect(bikes.frame?.metric).toBe('oslo.bikes_available')
    expect(bikes.outcome).toBe('answer')
    const docks = passGates(decide('свободные места на станциях Осло'))
    expect(docks.frame?.metric).toBe('oslo.docks_free')
    expect(docks.outcome).toBe('answer')
  })
})
