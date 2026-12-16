/**
 * Решение владельца 16.12.2026 (ADR-018): «доля атома в британской генерации»
 * — топливная доля Британии (energy.fuel_share), не owid по странам; во
 * Франции и без слов британской генерации остаётся owid.nuclear_share.
 */

import { describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const frameFull = (question: string): Frame | null => passGates(decide(question)).frame

describe('атом в британской генерации — топливная доля', () => {
  it('«Какая сейчас доля атома в британской генерации?» — fuel_share, топливо атом', () => {
    const frame = frameFull('Какая сейчас доля атома в британской генерации?')
    expect(frame?.metric).toBe('energy.fuel_share')
    expect(frame?.aggregate).toBe('last')
    expect(frame?.period).toEqual({ kind: 'now' })
    expect(frame?.entities.fuel).toEqual(['nuclear'])
    expect(frame?.entities.economy ?? []).toEqual([])
  })

  it('«атомной энергетики во Франции» — по-прежнему owid по стране', () => {
    const frame = frameFull('какая доля атомной энергетики во Франции')
    expect(frame?.metric).toBe('owid.nuclear_share')
    expect(frame?.entities.economy).toEqual(['FRA'])
  })

  it('«атомной энергетики в британской генерации» — тоже топливная доля', () => {
    const frame = frameFull('какая доля атомной энергетики в британской генерации?')
    expect(frame?.metric).toBe('energy.fuel_share')
    expect(frame?.entities.fuel).toEqual(['nuclear'])
  })
})
