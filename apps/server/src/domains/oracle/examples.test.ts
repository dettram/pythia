import { describe, expect, it } from 'vitest'

import { decide } from './decide/decide.js'
import { passGates } from './decide/gates.js'
import { ORACLE_EXAMPLES } from './examples.js'

describe('«Что я умею»: примеры отвечают', () => {
  it('все примеры проходят решатель и ворота с исходом answer', () => {
    const broken: string[] = []
    for (const group of ORACLE_EXAMPLES) {
      expect(group.title.length, 'название домена').toBeGreaterThan(0)
      expect(group.questions.length, group.title).toBeGreaterThanOrEqual(1)
      for (const question of group.questions) {
        const gate = passGates(decide(question))
        if (gate.outcome !== 'answer') {
          broken.push(`${group.title}: «${question}» → ${gate.outcome} ${gate.reason ?? ''}`)
        }
      }
    }
    expect(broken).toEqual([])
  })

  it('в каталоге не меньше шести доменов и десяти примеров', () => {
    expect(ORACLE_EXAMPLES.length).toBeGreaterThanOrEqual(6)
    const total = ORACLE_EXAMPLES.reduce((sum, group) => sum + group.questions.length, 0)
    expect(total).toBeGreaterThanOrEqual(10)
  })
})
