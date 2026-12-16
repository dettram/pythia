/**
 * Двенадцатый круг исправлений решателя (16.12.2026, после сертификата
 * 0 из 770): слоты и долевой контекст, рейтинг валют к евро, грубая
 * гранулярность «сейчас», сравнение макро/Евростата, «обе Википедии»,
 * углеродная тема факт/прогноз, «на душу» и ложные незнакомые сущности.
 * Каждый блок — храповик: правка не должна откатывать поведение молча.
 */

import { describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const gateOf = (question: string) => passGates(decide(question))
const frameFull = (question: string): Frame | null => gateOf(question).frame

describe('слоты и долевой контекст: глагол и числительное — не сущность', () => {
  it('«какую долю … давал ветер» — доля топлива, а не «давал — вид топлива»', () => {
    const gate = gateOf('какую долю в выработке электричества в среднем за неделю давал ветер?')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('energy.fuel_share')
    expect(gate.frame?.aggregate).toBe('avg')
    expect(gate.frame?.entities.fuel).toEqual(['wind'])
  })

  it('«сколько евро дают за 100 иен» — курс пары, «100» не топливо', () => {
    const gate = gateOf('сколько евро дают за 100 иен')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('fx.rate')
    expect(gate.frame?.entities.currency).toEqual(['EUR', 'JPY'])
  })

  it('«какую часть электричества вырабатывает солнце» — топливная доля, не цена', () => {
    const gate = gateOf('какую часть электричества вырабатывает солнце')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('energy.fuel_share')
    expect(gate.frame?.entities.fuel).toEqual(['solar'])
  })
})

describe('рейтинг валют к евро: евро — база, не участник', () => {
  it('«подорожала к евро сильнее всех за месяц» — rank по изменению, без EUR в сущностях', () => {
    const gate = gateOf('какая валюта подорожала к евро за месяц сильнее всех')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('fx.rate')
    expect(gate.frame?.aggregate).toBe('change')
    expect(gate.frame?.mode).toBe('rank')
    expect(gate.frame?.period).toEqual({ kind: 'lastDays', days: 30 })
    expect(gate.frame?.entities.currency).toBeUndefined()
  })

  it('«какая денежная единица подешевела сильнее всех» — тот же рейтинг', () => {
    const gate = gateOf('какая денежная единица подешевела сильнее всех за месяц')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('fx.rate')
    expect(gate.frame?.aggregate).toBe('change')
    expect(gate.frame?.mode).toBe('rank')
  })

  it('«какая валюта выросла больше всех за неделю» — сравнительное слово не валюта', () => {
    const gate = gateOf('какая валюта выросла больше всех за неделю')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.aggregate).toBe('change')
    expect(gate.frame?.mode).toBe('rank')
  })
})

describe('грубая гранулярность: «сейчас» не пустое окно недели', () => {
  it('месячный ряд: безработица рангом по свежему месяцу, период now', () => {
    const frame = frameFull('где сейчас самый высокий уровень безработицы?')
    expect(frame?.metric).toBe('eurostat.unemployment')
    expect(frame?.aggregate).toBe('max')
    expect(frame?.mode).toBe('rank')
    expect(frame?.period).toEqual({ kind: 'now' })
  })

  it('годовой ряд: продолжительность жизни — окно описателя (два года)', () => {
    const frame = frameFull('где люди живут дольше всего')
    expect(frame?.metric).toBe('macro.life_expectancy')
    expect(frame?.aggregate).toBe('max')
    expect(frame?.mode).toBe('rank')
    expect(frame?.period).toEqual({ kind: 'lastDays', days: 730 })
  })
})

describe('сравнение макро и Евростата', () => {
  it('«сравни рост ВВП Польши и Чехии по Евростату» — compare двух экономик', () => {
    const frame = frameFull('сравни рост ВВП Польши и Чехии по Евростату')
    expect(frame?.metric).toBe('eurostat.gdp_growth')
    expect(frame?.aggregate).toBe('compare')
    expect(frame?.mode).toBe('compare')
    expect(frame?.entities.economy).toEqual(['POL', 'CZE'])
  })

  it('«выбросы углекислого газа китая против сша» — compare выбросов', () => {
    const frame = frameFull('выбросы углекислого газа китая против сша')
    expect(frame?.metric).toBe('macro.co2_emissions')
    expect(frame?.aggregate).toBe('compare')
    expect(frame?.mode).toBe('compare')
    expect(frame?.entities.economy).toEqual(['CHN', 'USA'])
  })

  it('сравнительная пара без своего compare остаётся победителем рангом (ADR-018)', () => {
    const frame = frameFull('безработица выше — в Польше или в Литве')
    expect(frame?.metric).toBe('eurostat.unemployment')
    expect(frame?.mode).toBe('rank')
    expect(frame?.aggregate).toBe('max')
  })
})

describe('язык вопросов: обе Википедии, на душу, европейская статистика', () => {
  it('«в обеих Википедиях» — оба проекта', () => {
    const frame = frameFull(
      'Какая статья в обеих Википедиях собрала больше всего просмотров за неделю?',
    )
    expect(frame?.metric).toBe('wiki.views')
    expect(frame?.period).toEqual({ kind: 'lastDays', days: 7 })
    expect(frame?.entities.project).toEqual(['en.wikipedia', 'ru.wikipedia'])
  })

  it('«в среднем приходится на человека» — душевой ВВП последним значением', () => {
    const frame = frameFull('сколько в среднем приходится на человека в Чехии')
    expect(frame?.metric).toBe('macro.gdp_per_capita')
    expect(frame?.aggregate).toBe('last')
    expect(frame?.entities.economy).toEqual(['CZE'])
  })

  it('«по европейской статистике» — инфляция Евростата без уточнения', () => {
    const gate = gateOf('какая сейчас инфляция в Чехии по европейской статистике?')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('eurostat.inflation')
    expect(gate.frame?.entities.economy).toEqual(['CZE'])
  })
})

describe('углеродная тема: факт и прогноз', () => {
  it('«CO2 на киловатт-час прогнозируют на ближайшие два дня» — прогноз, не температура', () => {
    const gate = gateOf('сколько CO2 на киловатт-час прогнозируют в среднем на ближайшие два дня?')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('energy.intensity_forecast')
    expect(gate.frame?.aggregate).toBe('avg')
  })

  it('«самый грязный час генерации завтра» — прогноз углеродоёмкости, максимум', () => {
    const frame = frameFull('каким будет самый грязный час генерации завтра')
    expect(frame?.metric).toBe('energy.intensity_forecast')
    expect(frame?.aggregate).toBe('max')
    expect(frame?.period).toEqual({ kind: 'tomorrow' })
  })

  it('«углеродный след электросети по сравнению с недельным средним» — изменение факта', () => {
    const frame = frameFull(
      'углеродный след электросети в данный момент по сравнению с недельным средним',
    )
    expect(frame?.metric).toBe('energy.intensity')
    expect(frame?.aggregate).toBe('change')
  })
})

describe('ложные незнакомые сущности: местоимения, прокат, климат, спад', () => {
  it('«из наших городов» — не незнакомое место', () => {
    const gate = gateOf('какой из наших городов сейчас самый тёплый')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('weather.temperature')
    expect(gate.frame?.mode).toBe('rank')
  })

  it('«в прокате Осло» — прокат услуга, а не место', () => {
    const gate = gateOf('Сколько свободных велосипедов сейчас в прокате Осло?')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('oslo.bikes_available')
  })

  it('«от климатической нормы» — характеристика погоды, не место', () => {
    const gate = gateOf('на сколько градусов минск сегодня отклоняется от климатической нормы')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('weather.temperature')
    expect(gate.frame?.aggregate).toBe('vs_normal')
  })

  it('«идут на спад» — осадки меняются, «спад» не место', () => {
    const gate = gateOf('Осадки в Киеве в последние дни — растут или идут на спад?')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('weather.precipitation')
    expect(gate.frame?.aggregate).toBe('change')
  })

  it('«когда дул самый крепкий ветер» — ветер, максимум за неделю', () => {
    const gate = gateOf('когда дул самый крепкий ветер в варшаве за неделю')
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('weather.wind')
    expect(gate.frame?.aggregate).toBe('max')
    expect(gate.frame?.period).toEqual({ kind: 'lastDays', days: 7 })
  })
})
