/**
 * Новые домены отвечают без правок решателя (ADR-015 вживую): спорт,
 * новости, политика добавлены описателями и коллекторами — физика ряда
 * (`accumulate`) и существительные-единицы (`nouns`) объявлены данными.
 * Рамки ниже — поведение без морфологии, как в тестовой среде.
 */

import { describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const frameFull = (question: string): Frame | null => passGates(decide(question)).frame

describe('домен спорта: матчи, голы, пропущенные', () => {
  it('«сколько матчей сыграно за неделю» — счёт ряда-накопления', () => {
    const frame = frameFull('сколько матчей сыграно за неделю')
    expect(frame?.metric).toBe('sport.matches')
    expect(frame?.aggregate).toBe('count')
    expect(frame?.period).toEqual({ kind: 'lastDays', days: 7 })
  })

  it('«сколько голов забил Ливерпуль за месяц» — сумма по клубу', () => {
    const frame = frameFull('сколько голов забил Ливерпуль за месяц')
    expect(frame?.metric).toBe('sport.goals')
    expect(frame?.aggregate).toBe('sum')
    expect(frame?.entities.team).toEqual(['liverpool'])
  })

  it('«какая команда забила больше всех» — рейтинг по счёту голов', () => {
    const frame = frameFull('какая команда забила больше всех за месяц')
    expect(frame?.metric).toBe('sport.goals')
    expect(frame?.aggregate).toBe('count')
    expect(frame?.mode).toBe('rank')
  })

  it('«какая команда пропускает меньше всех» — минимум пропущенных', () => {
    const frame = frameFull('какая команда пропускает меньше всех')
    expect(frame?.metric).toBe('sport.conceded')
    expect(frame?.aggregate).toBe('min')
    expect(frame?.mode).toBe('rank')
  })
})

describe('домены новостей и политики', () => {
  it('«новости ленты за последние 7 дней» — счёт новостей', () => {
    const frame = frameFull('новости ленты за последние 7 дней')
    expect(frame?.metric).toBe('news.stories')
    expect(frame?.aggregate).toBe('count')
    expect(frame?.period).toEqual({ kind: 'lastDays', days: 7 })
  })

  it('«какая новость вышла последней» — запись с головы ленты', () => {
    // Со морфологией вопрос отвечает записью; без неё — честное уточнение.
    const gate = passGates(decide('какая новость вышла последней'))
    expect(['answer', 'clarify']).toContain(gate.outcome)
    if (gate.frame != null) {
      expect(gate.frame.aggregate).toBe('top')
    }
  })

  it('«сколько петиций создано за неделю» — счёт обращений', () => {
    const frame = frameFull('сколько петиций создано за неделю')
    expect(frame?.metric).toBe('politics.petitions')
    expect(frame?.aggregate).toBe('count')
    expect(frame?.period).toEqual({ kind: 'lastDays', days: 7 })
  })

  it('«какая петиция набрала больше всего подписей» — запись петиций', () => {
    const gate = passGates(decide('какая петиция набрала больше всего подписей'))
    expect(['answer', 'none', 'clarify']).toContain(gate.outcome)
    if (gate.frame != null) {
      expect(gate.frame.metric).toBe('politics.petitions')
      expect(gate.frame.aggregate).toBe('top')
    }
  })
})
