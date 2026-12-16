/**
 * Мутационное тестирование Femida (ADR-014, ров 2): испорченный честный
 * вопрос не должен получать ответ. Доля выживших мутантов — храповик из
 * mutate-thresholds.json: повышать осознанно после правок, понижать нельзя.
 */
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { generateCorpus } from './corpus.js'
import { passGates } from '../decide/gates.js'
import { decide } from '../decide/decide.js'
import { baseParams, loadFittedParams, mergeParams } from './fit.js'
import { mulberry32 } from './rng.js'
import { mutateQuestions, type Mutant } from './mutate.js'

const SEED = 20261208
const SAMPLE_SIZE = 2000
const PER_OPERATOR = 200
const MUTATION_SEED = 20261214

interface MutationThresholds {
  /** Максимальная доля выживших мутантов (получивших ответ); выше — регрессия. */
  survivedRate: number
  setAt: string
  note: string
}

function loadThresholds(): MutationThresholds {
  return JSON.parse(
    readFileSync(new URL('./mutate-thresholds.json', import.meta.url), 'utf8'),
  ) as MutationThresholds
}

describe('мутационное тестирование вопросов (ров 2)', () => {
  let mutants: Mutant[]
  let survivors: Mutant[]
  let honestySurvivors: Mutant[]
  let honestyMutants: Mutant[]
  const thresholds = loadThresholds()

  beforeAll(() => {
    const corpus = generateCorpus({ size: SAMPLE_SIZE, seed: SEED })
    mutants = mutateQuestions(corpus.items, mulberry32(MUTATION_SEED), PER_OPERATOR)
    const params = mergeParams(baseParams(), loadFittedParams()?.params ?? null)
    survivors = []
    for (const mutant of mutants) {
      const decided = decide(mutant.q, params)
      const gate = passGates(decided)
      if (gate.outcome === 'answer') {
        survivors.push(mutant)
      }
    }
    // Честные операторы: незнакомое или сломанное слово не имеет права
    // молча выбрасываться. Смена вида — наблюдение: движок может законно
    // переставиться на показатель, потребляющий подставленную сущность.
    honestyMutants = mutants.filter(
      (mutant) => mutant.operator === 'fake_entity' || mutant.operator === 'corrupt_entity',
    )
    honestySurvivors = survivors.filter(
      (mutant) => mutant.operator === 'fake_entity' || mutant.operator === 'corrupt_entity',
    )
    const rate = honestyMutants.length === 0 ? 0 : honestySurvivors.length / honestyMutants.length
    const flips = survivors.length - honestySurvivors.length
    console.log(
      `мутации: честные операторы ${honestySurvivors.length}/${honestyMutants.length} ` +
        `(${(rate * 100).toFixed(2)} %, храповик ${(thresholds.survivedRate * 100).toFixed(2)} %); ` +
        `смен вида с ответом ${flips} (наблюдение)`,
    )
  }, 120_000)

  it('мутанты порождаются: все три оператора работают', () => {
    expect(mutants.length).toBeGreaterThanOrEqual(PER_OPERATOR * 2)
    for (const operator of ['fake_entity', 'corrupt_entity', 'other_kind_entity'] as const) {
      const count = mutants.filter((mutant) => mutant.operator === operator).length
      expect(count, `оператор ${operator} не набрал мутантов`).toBeGreaterThan(0)
    }
  })

  it('честные мутанты не выживают: незнакомое слово не выбрасывается молча', () => {
    if (survivors.length > 0) {
      console.error(`Выжившие мутанты (${survivors.length}):`)
      for (const mutant of survivors.slice(0, 20)) {
        console.error(
          `  [${mutant.operator}] «${mutant.from}» → «${mutant.to}»: ${mutant.originQ} ⇒ ${mutant.q}`,
        )
      }
    }
    const rate = honestyMutants.length === 0 ? 0 : honestySurvivors.length / honestyMutants.length
    expect(rate).toBeLessThanOrEqual(thresholds.survivedRate)
  })
})
