/**
 * Решение владельца 16.12.2026 (ADR-018): «самая сильная буря» без
 * различающего слова — уточнение с двумя вариантами: магнитная (индекс Kp)
 * или ветер. «Магнитная / солнечная» — Kp, «ветер / порывы» — ветер.
 */

import { describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const frameFull = (question: string): Frame | null => passGates(decide(question)).frame

describe('буря без различающего слова — уточнение', () => {
  it('«самая сильная буря за неделю» — два варианта: Kp и ветер', () => {
    const gate = passGates(decide('самая сильная буря за неделю'))
    expect(gate.outcome).toBe('clarify')
    const metrics = gate.alternatives.map((item) => item.frame.metric).sort()
    expect(metrics).toEqual(['space.kp_index', 'weather.wind'])
  })

  it('«магнитная буря» — Kp без уточнения, «ветер» — ветер', () => {
    expect(passGates(decide('была ли магнитная буря вчера')).outcome).toBe('answer')
    expect(frameFull('была ли магнитная буря вчера')?.metric).toBe('space.kp_index')
    expect(frameFull('какая сейчас скорость ветра в Минске')?.metric).toBe('weather.wind')
  })
})
