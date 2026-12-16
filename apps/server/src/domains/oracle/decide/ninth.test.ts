/**
 * Девятый круг — финальная полировка: неизвестный вид топлива при «даёт /
 * занимает / доля / процентов»; обсуждения → комментарии, набранные очки →
 * очки; записи — top; рейтинги по странам без названной страны → owid;
 * «где грязнее всего» — рейтинг городов; пара валют к евро — сравнение обоих;
 * слова-области и единицы — не необъяснённые; «за последний час» — период;
 * близнецы в причине уточнения и без лишнего уточнения; сравнение/рейтинг —
 * режимы для любого показателя с видом; сумма осадков; праздники без страны —
 * уточнение со странами.
 */

import { describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const outcomeOf = (question: string): string => passGates(decide(question)).outcome
const frameFull = (question: string): Frame | null => passGates(decide(question)).frame

describe('девятый круг: неизвестный вид топлива', () => {
  it('«даёт нефть» — отказа: такого топлива нет', () => {
    expect(outcomeOf('сколько процентов электричества в Британии даёт нефть?')).toBe('refuse')
    expect(outcomeOf('какая доля в генерации у дизеля')).toBe('refuse')
    expect(outcomeOf('мазут какую долю в генерации занимает')).toBe('refuse')
    expect(outcomeOf('сколько даёт сланец в генерации')).toBe('refuse')
  })

  it('известные топлива и предметы не ломаются', () => {
    expect(outcomeOf('сколько процентов электричества в Британии даёт газ')).toBe('answer')
    expect(outcomeOf('ветер даёт сколько процентов от выработки')).toBe('answer')
    expect(outcomeOf('сколько процентов ядерной генерации')).toBe('answer')
    expect(outcomeOf('какая доля зелёной энергии в генерации')).toBe('answer')
    expect(outcomeOf('пора включить посудомойку?')).toBe('answer')
  })
})

describe('девятый круг: обсуждения, просмотры, очки', () => {
  it('«что больше всего обсуждали» — комментарии', () => {
    expect(frameFull('что больше всего обсуждали на хн за неделю')?.metric).toBe('hn.comments')
    expect(frameFull('какие посты обсуждают больше всех')?.metric).toBe('hn.comments')
  })

  it('«что читают больше всего» — просмотры', () => {
    expect(frameFull('какие статьи википедии читают больше всего')?.metric).toBe('wiki.views')
  })

  it('«какой пост набрал больше всего очков» — очки', () => {
    expect(frameFull('какой пост набрал больше всего очков')?.metric).toBe('hn.points')
  })
})

describe('девятый круг: записи — top, не максимум', () => {
  it('«какая статья набрала больше всего просмотров» — запись-рекорд', () => {
    expect(frameFull('какая статья набрала больше всего просмотров за неделю')?.aggregate).toBe(
      'top',
    )
  })

  it('«какая история самая обсуждаемая» — запись, не число', () => {
    expect(frameFull('какая история самая обсуждаемая за неделю')?.aggregate).toBe('top')
  })
})

describe('девятый круг: рейтинги по странам без названной страны', () => {
  it('«где атом занимает самую большую долю» — owid по странам', () => {
    const frame = frameFull('где атом занимает самую большую долю в электричестве')
    expect(frame?.metric).toBe('owid.nuclear_share')
    expect(frame?.mode).toBe('rank')
  })

  it('«в какой стране больше всего возобновляемой энергетики» — owid', () => {
    const frame = frameFull('в какой стране больше всего возобновляемой энергетики')
    expect(frame?.metric).toBe('owid.renewables_share')
    expect(frame?.mode).toBe('rank')
  })

  it('доля Британии остаётся со словами Британии/генерации', () => {
    expect(frameFull('какая доля атома в генерации')?.metric).toBe('energy.fuel_share')
    expect(frameFull('доля ветра в Британии сейчас')?.metric).toBe('energy.fuel_share')
  })
})

describe('девятый круг: рейтинг городов по воздуху', () => {
  it('«где сейчас воздух грязнее всего» — рейтинг городов', () => {
    const frame = frameFull('где сейчас воздух грязнее всего')
    expect(frame?.metric).toBe('air.aqi')
    expect(frame?.mode).toBe('rank')
    expect(frame?.aggregate).toBe('max')
  })

  it('«самый дождливый город» работает как раньше', () => {
    const frame = frameFull('самый дождливый город за неделю')
    expect(frame?.metric).toBe('weather.precipitation')
    expect(frame?.mode).toBe('rank')
  })
})

describe('девятый круг: пара валют к евро', () => {
  it('«что дороже к евро — доллар или франк?» — обе строки к евро', () => {
    const frame = frameFull('что дороже к евро — доллар или швейцарский франк?')
    expect(frame?.metric).toBe('fx.rate')
    expect(frame?.mode).toBe('compare')
    expect(frame?.entities.currency).toEqual(['USD', 'CHF'])
  })

  it('«у какой валюты курс к евро вырос» — рейтинговый вопрос без ложного отказа', () => {
    const gate = passGates(decide('у какой валюты курс к евро вырос'))
    expect(gate.outcome).not.toBe('refuse')
    expect(gate.frame?.metric).toBe('fx.rate')
  })
})

describe('девятый круг: слова-области и единицы — не необъяснённые', () => {
  it('«за последний час», единицы, Британия — без уточнений', () => {
    expect(decide('сколько осадков выпало за последний час').unexplainedContent).toEqual([])
    expect(decide('углеродоёмкость в киловатт-часах').unexplainedContent).toEqual([])
    expect(decide('температура в градусах в Минске').unexplainedContent).toEqual([])
    expect(decide('какая доля у ветра в процентах').unexplainedContent).toEqual([])
    expect(decide('какое электричество в Британии грязнее').unexplainedContent).toEqual([])
    expect(decide('сколько людей живёт в Беларуси').unexplainedContent).toEqual([])
    expect(decide('велопрокат Осло на станциях').unexplainedContent).toEqual([])
  })
})

describe('девятый круг: близнецы — причина и различение', () => {
  it('«что такое ВВП Германии» — причина называет обоих близнецов', () => {
    const gate = passGates(decide('ввп Германии'))
    if (gate.outcome === 'clarify') {
      expect(gate.reason ?? '').toContain('ВВП')
    } else {
      expect(gate.outcome).toBe('answer')
    }
  })

  it('«скорость солнечного ветра» — один показатель, уточнения нет', () => {
    const gate = passGates(decide('какая сейчас скорость солнечного ветра'))
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('space.solar_wind_speed')
  })

  it('вопрос различает близнецов: год — Всемирный банк', () => {
    expect(frameFull('инфляция в Польше за 2025 год')?.metric).toBe('macro.inflation')
    expect(frameFull('инфляция в Польше за март')?.metric).toBe('eurostat.inflation')
  })
})

describe('девятый круг: сравнение и рейтинг — режимы', () => {
  it('«безработица выше — в Польше или в Литве» — победитель рангом по максимуму (ADR-018)', () => {
    const frame = frameFull('безработица выше — в Польше или в Литве')
    expect(frame?.metric).toBe('eurostat.unemployment')
    expect(frame?.mode).toBe('rank')
    expect(frame?.aggregate).toBe('max')
    expect(frame?.entities.economy).toEqual(['POL', 'LTU'])
  })

  it('«население — где больше: в Польше или в Литве» — победитель рангом по максимуму (ADR-018)', () => {
    const frame = frameFull('население — где больше: в Польше или в Литве')
    expect(frame?.metric).toBe('macro.population')
    expect(frame?.mode).toBe('rank')
    expect(frame?.aggregate).toBe('max')
  })
})

describe('девятый круг: сумма осадков и праздники без страны', () => {
  it('«сколько осадков выпало за неделю» — сумма архива', () => {
    const frame = frameFull('сколько осадков выпало в Минске за неделю')
    expect(frame?.metric).toBe('weather.precipitation')
    expect(frame?.aggregate).toBe('sum')
  })

  it('«сколько праздников в этом году» без страны — уточнение со странами', () => {
    const gate = passGates(decide('сколько праздников в этом году'))
    expect(gate.outcome).toBe('clarify')
    expect(gate.known.length).toBeGreaterThan(0)
    expect(gate.reason ?? '').toContain('стран')
  })

  it('праздники с названной страной отвечают как раньше', () => {
    expect(frameFull('сколько праздников в Германии за год')?.metric).toBe('holidays.count')
    expect(outcomeOf('какой праздник следующий в Германии')).toBe('answer')
  })
})
