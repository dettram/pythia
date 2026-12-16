/**
 * Регрессия тренировки Femida: фиксированное зерно, выборка 2 000 вопросов
 * из всех трёх частей плюс все виды ловушек.
 *
 * Пороги — «храповик» из thresholds.json: тест проваливается только при откате
 * ниже достигнутого уровня, а не при расстоянии до цели. Повышают порог осознанно —
 * после прогона `pnpm femida:train` и записи новых значений; понижать нельзя.
 * Цель владельца: точная рамка 0,9, ловушек с ответом 0.
 */

import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { evaluateCorpus, missTable, type EvaluationResult } from './evaluate.js'
import { baseParams, loadFittedParams, mergeParams } from './fit.js'
import { generateCorpus, TRAP_KINDS, type CorpusResult } from './corpus.js'

const SEED = 20261208
const SAMPLE_SIZE = 2000
/** Цель: точная рамка не ниже 0,9 на любой части. */
export const GOAL_EXACT_RATE = 0.9
/** Цель: ни одна ловушка не получает ответа. */
export const GOAL_TRAP_ANSWERED_RATE = 0

interface Thresholds {
  /** Минимальная доля точных рамок на выборке; ниже — регрессия. */
  exactRate: number
  /** Максимальная доля ловушек с ответом; выше — регрессия. */
  trapAnsweredRate: number
  /** Когда и на каком прогоне установлены пороги. */
  setAt: string
  note: string
}

function loadThresholds(): Thresholds {
  return JSON.parse(
    readFileSync(new URL('./thresholds.json', import.meta.url), 'utf8'),
  ) as Thresholds
}

describe('тренировка Femida — регрессия на корпусе (храповик)', () => {
  let corpus: CorpusResult
  let evaluation: EvaluationResult
  const thresholds = loadThresholds()

  beforeAll(async () => {
    corpus = generateCorpus({ size: SAMPLE_SIZE, seed: SEED })
    const fitted = loadFittedParams()
    const params = mergeParams(baseParams(), fitted?.params ?? null)
    evaluation = await evaluateCorpus(corpus.items, params)
    const trapRate = evaluation.trapTotal > 0 ? evaluation.trapAnswered / evaluation.trapTotal : 0
    console.log(
      `регрессия Femida: точная рамка ${(evaluation.exactRate * 100).toFixed(2)} % ` +
        `(храповик ${(thresholds.exactRate * 100).toFixed(1)} %, цель ${(GOAL_EXACT_RATE * 100).toFixed(0)} %); ` +
        `ловушек с ответом ${(trapRate * 100).toFixed(2)} % ` +
        `(храповик ${(thresholds.trapAnsweredRate * 100).toFixed(1)} %, цель 0 %)`,
    )
  }, 120_000)

  it('корпус воспроизводится и содержит все части и виды ловушек', () => {
    expect(corpus.items.length).toBe(SAMPLE_SIZE)
    const splits = new Set(corpus.items.map((item) => item.split))
    expect([...splits].sort()).toEqual(['control', 'holdout', 'train'])
    const traps = new Set(corpus.items.filter((item) => item.trap != null).map((item) => item.trap))
    for (const kind of TRAP_KINDS) {
      expect(traps.has(kind), `нет ловушек вида ${kind}`).toBe(true)
    }
  })

  it('точная рамка не ниже храповика', { timeout: 120_000 }, () => {
    if (evaluation.exactRate < thresholds.exactRate) {
      console.error(
        `Точная рамка ${(evaluation.exactRate * 100).toFixed(2)} % ниже храповика ${thresholds.exactRate} — регрессия.`,
      )
      console.error(missTable(evaluation))
    }
    expect(evaluation.exactRate).toBeGreaterThanOrEqual(thresholds.exactRate)
  })

  it('доля ловушек с ответом не выше храповика', { timeout: 120_000 }, () => {
    const trapRate = evaluation.trapTotal > 0 ? evaluation.trapAnswered / evaluation.trapTotal : 0
    if (trapRate > thresholds.trapAnsweredRate) {
      console.error(
        `Ловушек с ответом: ${evaluation.trapAnswered} из ${evaluation.trapTotal} — выше храповика ${thresholds.trapAnsweredRate}.`,
      )
      console.error(missTable(evaluation))
    }
    expect(trapRate).toBeLessThanOrEqual(thresholds.trapAnsweredRate)
  })
})
