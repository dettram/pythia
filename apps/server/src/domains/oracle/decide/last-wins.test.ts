/**
 * «В последний раз / последнее / за последний месяц» — свежайшее значение
 * (ADR-018, решение владельца 16.12): при ряде с `last` и без явного действия
 * вопроса агрегат last сильнее головы записей и умолчаний окна. Явное «сколько»
 * остаётся счётом; множественное «за последние … дней» — окно.
 */

import { describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const frameFull = (question: string): Frame | null => passGates(decide(question)).frame

describe('последнее событие — last, не голова записей', () => {
  it('«Насколько сильно трясло Турцию в последний раз?» — last магнитуды', () => {
    const frame = frameFull('Насколько сильно трясло Турцию в последний раз?')
    expect(frame?.metric).toBe('geo.magnitude')
    expect(frame?.aggregate).toBe('last')
  })

  it('«какой силы было последнее землетрясение в Турции» — last, сейчас', () => {
    const frame = frameFull('какой силы было последнее землетрясение в Турции')
    expect(frame?.metric).toBe('geo.magnitude')
    expect(frame?.aggregate).toBe('last')
    expect(frame?.period).toEqual({ kind: 'now' })
  })

  it('«какая новость вышла последней» — лента без last остаётся записью top', () => {
    const gate = passGates(decide('какая новость вышла последней'))
    if (gate.frame != null) {
      expect(gate.frame.aggregate).toBe('top')
    }
  })
})

describe('«за последний месяц» и границы правила', () => {
  it('«безработица в литве за последний месяц» — last за окно, не среднее', () => {
    const frame = frameFull('безработица в литве за последний месяц')
    expect(frame?.aggregate).toBe('last')
    expect(frame?.period).toEqual({ kind: 'lastDays', days: 30 })
  })

  it('«сколько … за последний день» — «сколько» сильнее: счёт остаётся', () => {
    const frame = frameFull('Сколько просмотров было у Русской Википедии за последний день?')
    expect(frame?.aggregate).toBe('count')
  })

  it('«за последние семь дней» (множественное, число прописью) — окно, не last', () => {
    const frame = frameFull('Какой силы толчки были в Чили за последние семь дней?')
    expect(frame?.metric).toBe('geo.magnitude')
    expect(['max', 'top']).toContain(frame?.aggregate)
  })
})
