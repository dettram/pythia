/**
 * Незнакомая валюта в сравнительной паре («что дороже — тенге или юань»):
 * раньше «тенге» молча выпадало и движок отвечал по одной валюте — наблюдение
 * мутаций 16.12. Теперь слово рядом с «или» при узнанной валюте даёт честный
 * отказ, как «курс тенге». Знакомые пары валют отвечают сравнением.
 */

import { describe, expect, it } from 'vitest'
import { decide } from './decide.js'
import { passGates } from './gates.js'

describe('незнакомая валюта в паре сравнения', () => {
  it('«что дороже — тенге или юань за последние 7 дней» — отказ', () => {
    const gate = passGates(decide('что дороже — тенге или юань за последние 7 дней'))
    expect(gate.outcome).toBe('refuse')
    expect(gate.reason ?? '').toContain('тенге')
  })

  it('знакомые пары валют — сравнение, как прежде', () => {
    const usd = passGates(decide('что дороже — доллар или евро'))
    expect(usd.outcome).toBe('answer')
    expect(usd.frame?.metric).toBe('fx.rate')
    expect(usd.frame?.mode).toBe('compare')
    expect(usd.frame?.aggregate).toBe('compare')
    expect(passGates(decide('что сильнее — фунт или франк')).outcome).toBe('answer')
  })
})
