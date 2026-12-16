/**
 * Звено 2 ADR-012 — смысловая близость: свидетельство по векторам с запасом
 * и без, среднее только когда словарных свидетельств нет вовсе, слово
 * объясняется только сильным уровнем, недоступный сервис — прежний результат.
 * Векторизатор — фейк без сети: точные вектора на единичных базисах.
 */

import { beforeEach, describe, expect, it } from 'vitest'
import { decide } from './decide.js'
import { passGates } from './gates.js'
import {
  injectEmbedder,
  passageTexts,
  resetSemantic,
  semanticEvidenceFor,
  semanticLevel,
  type SemanticEvidence,
} from './semantic.js'

const outcomeOf = (question: string): string => passGates(decide(question)).outcome

/** Единичный вектор базиса i в пространстве размером n. */
const unit = (index: number, n: number): number[] => {
  const vector = new Array<number>(n).fill(0)
  if (index >= 0 && index < n) {
    vector[index] = 1
  }
  return vector
}

interface FakePlan {
  target: number
  other: number
  cosTarget: number
  cosOther: number
}

/**
 * Фейк: passage-векторы — базисы по порядку (целевой и чужой — с заданным
 * косинусом к запросу), запрос — базис целевого текста. Косинус и запас
 * контролируются точно, без сети.
 */
function installVectorFake({ target, other, cosTarget, cosOther }: FakePlan): void {
  const texts = passageTexts()
  const n = texts.length
  const spare = n - 1
  const query = unit(target, n)
  const make = (cos: number): number[] => {
    const sin = Math.sqrt(Math.max(0, 1 - cos * cos))
    const vector = new Array<number>(n).fill(0)
    vector[target] = cos
    vector[spare] = sin
    return vector
  }
  const targetVector = make(cosTarget)
  const otherVector = make(cosOther)
  const seen: string[] = []
  injectEmbedder(async (input, role) => {
    if (role === 'passage') {
      const vectors = input.map((text) => {
        const index = seen.length
        seen.push(text)
        if (index === target) {
          return targetVector
        }
        if (index === other) {
          return otherVector
        }
        return unit(index, n)
      })
      return { model: 'test-model', vectors }
    }
    return { model: 'test-model', vectors: input.map(() => query) }
  })
}

/** Индексы passage-текстов: целевой показатель и лучший чужой. */
function targetIndexes(targetMetric: string): { target: number; other: number } {
  const texts = passageTexts()
  const target = texts.findIndex((item) => item.metricId === targetMetric)
  let other = -1
  for (let i = 0; i < texts.length; i += 1) {
    if (texts[i]?.metricId !== targetMetric) {
      other = i
      break
    }
  }
  if (target < 0 || other < 0) {
    throw new Error('в каталоге нет нужных описаний')
  }
  return { target, other }
}

const evidence = (words: string[], dictionaryEvidence: boolean): Promise<SemanticEvidence | null> =>
  semanticEvidenceFor(words, dictionaryEvidence)

beforeEach(() => {
  resetSemantic()
})

describe('пороги смысловой близости', () => {
  it('сильное: близость ≥ 0,88 и запас ≥ 0,06', () => {
    expect(semanticLevel(0.88, 0.06, true)).toBe(1)
    expect(semanticLevel(0.93, 0.2, true)).toBe(1)
    expect(semanticLevel(0.879, 0.06, true)).toBe(0)
    expect(semanticLevel(0.9, 0.059, true)).toBe(0)
  })

  it('среднее: только когда словарных свидетельств нет вовсе', () => {
    expect(semanticLevel(0.82, 0.08, false)).toBe(2)
    expect(semanticLevel(0.82, 0.08, true)).toBe(0)
    expect(semanticLevel(0.819, 0.08, false)).toBe(0)
    expect(semanticLevel(0.85, 0.05, false)).toBe(0)
  })
})

describe('свидетельство по векторам: с запасом и без', () => {
  it('сильное свидетельство достаётся показателю с запасом над вторым', async () => {
    const { target, other } = targetIndexes('air.pm10')
    installVectorFake({ target, other, cosTarget: 0.93, cosOther: 0.5 })
    const result = await evidence(['грязище'], false)
    expect(result).not.toBeNull()
    expect(result?.metricId).toBe('air.pm10')
    expect(result?.level).toBe(1)
    expect(result?.margin).toBeGreaterThanOrEqual(0.06)
  })

  it('без запаса над вторым свидетельства нет', async () => {
    const { target, other } = targetIndexes('air.pm10')
    installVectorFake({ target, other, cosTarget: 0.93, cosOther: 0.88 })
    const result = await evidence(['грязище'], false)
    expect(result).toBeNull()
  })

  it('среднее — только без словарных свидетельств', async () => {
    const { target, other } = targetIndexes('air.pm10')
    installVectorFake({ target, other, cosTarget: 0.84, cosOther: 0.7 })
    const withDictionary = await evidence(['грязище'], true)
    expect(withDictionary).toBeNull()
    const withoutDictionary = await evidence(['грязище'], false)
    expect(withoutDictionary?.level).toBe(2)
    expect(withoutDictionary?.metricId).toBe('air.pm10')
  })
})

describe('решатель: слово объясняется только сильным уровнем', () => {
  const question = 'курс франка пополз за неделю'

  it('без векторов — прежний путь: уточнение с необъяснённым словом', () => {
    expect(outcomeOf(question)).toBe('clarify')
    expect(decide(question).unexplainedContent).toContain('пополз')
  })

  it('сильное смысловое свидетельство победителя объясняет слово — ответ', () => {
    const base = decide(question)
    const aux = {
      semantic: {
        metricId: 'fx.rate',
        cos: 0.93,
        margin: 0.2,
        level: 1 as const,
        words: [...base.unexplainedContent],
      },
    }
    const decided = decide(question, undefined, aux)
    expect(decided.unexplainedContent).toHaveLength(0)
    const gate = passGates(decided)
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('fx.rate')
  })

  it('средний уровень слово не объясняет — уточнение остаётся', () => {
    const base = decide(question)
    const aux = {
      semantic: {
        metricId: 'fx.rate',
        cos: 0.83,
        margin: 0.1,
        level: 2 as const,
        words: [...base.unexplainedContent],
      },
    }
    const decided = decide(question, undefined, aux)
    expect(decided.unexplainedContent).toContain('пополз')
    expect(passGates(decided).outcome).not.toBe('answer')
  })

  it('сильное свидетельство чужого показателя слово не объясняет', () => {
    const base = decide(question)
    const aux = {
      semantic: {
        metricId: 'air.pm10',
        cos: 0.93,
        margin: 0.2,
        level: 1 as const,
        words: [...base.unexplainedContent],
      },
    }
    expect(decide(question, undefined, aux).unexplainedContent).toContain('пополз')
  })
})

describe('векторы недоступны — прежний результат', () => {
  it('векторизатор недоступен: свидетельства нет, решатель как раньше', async () => {
    injectEmbedder(async () => null)
    expect(await evidence(['пополз'], false)).toBeNull()
    const question = 'курс франка пополз за неделю'
    expect(passGates(decide(question)).outcome).toBe('clarify')
  })
})
