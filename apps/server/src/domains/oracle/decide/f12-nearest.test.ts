/**
 * F12 (решение владельца 16.12, ADR-018): «землетрясения в Минске и Варшаве
 * за неделю» — не ответ «ближайшее землетрясение» (города не страны
 * землетрясений; ответ ближайшим вводит в заблуждение), а честное уточнение,
 * как и «сколько землетрясений было в Минске за неделю». Ближайшее
 * землетрясение — только когда спрошена близость: «ближе», «близко»,
 * «эпицентр», «расстояние».
 */

import { describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const frameFull = (question: string): Frame | null => passGates(decide(question)).frame

describe('F12: землетрясения в городе без слов близости — уточнение', () => {
  it('«землетрясения в Минске и Варшаве за неделю» — не ответ', () => {
    const gate = passGates(decide('землетрясения в минске и варшаве за неделю'))
    expect(gate.outcome).not.toBe('answer')
    expect(['clarify', 'refuse', 'none']).toContain(gate.outcome)
  })

  it('«сколько землетрясений было в Минске за неделю» — уточнение', () => {
    expect(passGates(decide('сколько землетрясений было в Минске за неделю')).outcome).toBe(
      'clarify',
    )
  })
})

describe('F12: близость названа — ближайшее землетрясение отвечает', () => {
  it('«насколько близко к Минску трясло в последний раз» — geo.nearest', () => {
    const gate = passGates(decide('насколько близко к Минску трясло в последний раз?'))
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('geo.nearest')
  })

  it('«какое землетрясение ближе всего к Варшаве» — geo.nearest', () => {
    const frame = frameFull('какое землетрясение ближе всего к Варшаве?')
    expect(frame?.metric).toBe('geo.nearest')
  })

  it('«эпицентр ближайшего землетрясения от Минска» — geo.nearest', () => {
    expect(frameFull('эпицентр ближайшего землетрясения от минска')?.metric).toBe('geo.nearest')
  })

  it('страна без города — счёт землетрясений, как и прежде', () => {
    expect(frameFull('землетрясения в японии за неделю')?.metric).toBe('geo.quakes')
  })
})
