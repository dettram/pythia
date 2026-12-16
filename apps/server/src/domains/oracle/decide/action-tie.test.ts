/**
 * Действие-различитель в ничьей сильных свидетелей (ADR-017, техдолг №34):
 * явное действие вопроса, умеемое ровно одним из двух сильных кандидатов,
 * снимает ничью — слово действия сильнее равных свидетелей имени. Пары, где
 * действие умеют оба или никто, остаются уточнением, как прежде.
 */

import { describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const outcomeOf = (question: string): string => passGates(decide(question)).outcome
const frameFull = (question: string): Frame | null => passGates(decide(question)).frame

describe('действие-различитель: пара праздников', () => {
  it('«сколько праздников за год» — счёт отвечает, а не уточнение', () => {
    expect(outcomeOf('сколько праздников в Беларуси за год')).toBe('answer')
    expect(frameFull('сколько праздников в Беларуси за год')?.metric).toBe('holidays.count')
    expect(decide('сколько праздников в Беларуси за год').strongTie).toBe(false)
  })

  it('«ближайший праздник» отвечал и прежде — не ломается', () => {
    expect(outcomeOf('ближайший праздник в Беларуси')).toBe('answer')
    expect(frameFull('ближайший праздник в Беларуси')?.metric).toBe('holidays.next')
  })
})

describe('действие-различитель: где сигнала нет, ничья остаётся', () => {
  it('действие, умеемое обоими, не снимает ничью', () => {
    const decided = decide('какая новость вышла последней')
    expect(decided.strongTie).toBe(true)
    expect(passGates(decided).outcome).toBe('clarify')
  })

  it('прогнозная пара против факта по-прежнему различается своим правилом', () => {
    const decided = decide('какая температура будет завтра в Минске')
    expect(decided.strongTie).toBe(false)
  })
})
