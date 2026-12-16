/**
 * Подгон параметров решателя: покоординатный перебор небольшой сетки вокруг
 * текущих значений на случайной обучающей выборке. Целевая функция —
 * лексикографическая: сначала меньше ловушек с ответом, потом больше точных
 * рамок. Итог проверяется на отложенной и контрольной частях
 * ([[04 — Тренировка и постоянная проверка]] хранилища Femida).
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { CONFIDENCE, GATES, WEIGHTS } from '../decide/params.js'
import type { DecideParams } from '../decide/decide.js'
import type { CorpusItem } from './corpus.js'
import { evaluateCorpus, type EvaluationResult } from './evaluate.js'
import { mulberry32, shuffle } from './rng.js'

export interface ParamPoint {
  group: 'gates' | 'weights' | 'confidence'
  key: string
}

/** Сетки подгона: небольшие окрестности вокруг текущих значений. */
export const GRIDS: Array<{ point: ParamPoint; values: number[] }> = [
  { point: { group: 'gates', key: 'none' }, values: [0.12, 0.18, 0.22] },
  { point: { group: 'gates', key: 'answer' }, values: [0.3, 0.4, 0.45] },
  { point: { group: 'gates', key: 'unknownEntity' }, values: [0.4, 0.6] },
  { point: { group: 'gates', key: 'outOfScope' }, values: [0.5, 0.7] },
  { point: { group: 'gates', key: 'minEvidence' }, values: [1.8, 2.8, 3.2] },
  { point: { group: 'weights', key: 'temperature' }, values: [0.8, 1.25] },
  { point: { group: 'weights', key: 'fuzzy' }, values: [0.55, 0.85] },
  { point: { group: 'weights', key: 'trigram' }, values: [0.2, 0.4] },
  { point: { group: 'weights', key: 'labelPhrase' }, values: [1.4] },
  { point: { group: 'weights', key: 'entityKindMultiplier' }, values: [1.6, 2.4] },
  { point: { group: 'weights', key: 'sourceAliasMultiplier' }, values: [1.2, 1.9] },
  { point: { group: 'weights', key: 'futureForecast' }, values: [1.5, 2.5] },
  { point: { group: 'weights', key: 'futureObservationPenalty' }, values: [1.5, 2.5] },
  { point: { group: 'weights', key: 'pastForecastPenalty' }, values: [2, 3] },
  { point: { group: 'weights', key: 'factPrior' }, values: [0.6, 1.4] },
  { point: { group: 'weights', key: 'aggregateSupport' }, values: [1.2, 1.9] },
  { point: { group: 'weights', key: 'aggregateExplicit' }, values: [0.85, 0.95] },
  { point: { group: 'weights', key: 'aggregateDefault' }, values: [0.6, 0.8] },
  { point: { group: 'confidence', key: 'singleStrongBase' }, values: [0.85, 0.95] },
  { point: { group: 'confidence', key: 'strongFloor' }, values: [0.4, 0.6] },
  { point: { group: 'confidence', key: 'fuzzyCap' }, values: [0.5, 0.7] },
  { point: { group: 'confidence', key: 'weakCap' }, values: [0.25, 0.35] },
]

/** Полное переопределение из значений по умолчанию. */
export function baseParams(): Required<DecideParams> {
  return {
    gates: { ...GATES },
    weights: { ...WEIGHTS },
    confidence: { ...CONFIDENCE },
  }
}

/** Слияние: база + частичное переопределение. */
export function mergeParams(
  base: Required<DecideParams>,
  override: DecideParams | null,
): Required<DecideParams> {
  return {
    gates: { ...base.gates, ...(override?.gates ?? {}) },
    weights: { ...base.weights, ...(override?.weights ?? {}) },
    confidence: { ...base.confidence, ...(override?.confidence ?? {}) },
  }
}

const FITTED_PATH = fileURLToPath(new URL('./params.fitted.json', import.meta.url))

/** Значения из train/params.fitted.json, если файл есть; иначе null. */
export function loadFittedParams(): {
  params: Required<DecideParams>
  meta: Record<string, unknown>
} | null {
  if (!existsSync(FITTED_PATH)) return null
  try {
    const raw = JSON.parse(readFileSync(FITTED_PATH, 'utf8')) as {
      gates?: Record<string, number>
      weights?: Record<string, number>
      confidence?: Record<string, number>
      meta?: Record<string, unknown>
    }
    return {
      params: {
        gates: { ...GATES, ...(raw.gates ?? {}) },
        weights: { ...WEIGHTS, ...(raw.weights ?? {}) },
        confidence: { ...CONFIDENCE, ...(raw.confidence ?? {}) },
      },
      meta: raw.meta ?? {},
    }
  } catch {
    return null
  }
}

/** Записать подобранный набор в train/params.fitted.json. */
export function saveFittedParams(
  params: Required<DecideParams>,
  meta: Record<string, unknown>,
): void {
  writeFileSync(FITTED_PATH, JSON.stringify({ ...params, meta }, null, 2) + '\n', 'utf8')
}

/** Лексикографическая цель: меньше ловушек с ответом, больше точных рамок. */
async function scoreOf(
  sample: CorpusItem[],
  params: Required<DecideParams>,
): Promise<[number, number]> {
  const result = await evaluateCorpus(sample, params)
  return [-result.trapAnswered, result.exactTotal]
}

function better(left: [number, number], right: [number, number]): boolean {
  if (left[0] !== right[0]) return left[0] > right[0]
  return left[1] > right[1]
}

function applyPoint(
  base: Required<DecideParams>,
  point: ParamPoint,
  value: number,
): Required<DecideParams> {
  const merged: Required<DecideParams> = {
    gates: { ...base.gates },
    weights: { ...base.weights },
    confidence: { ...base.confidence },
  }
  ;(merged[point.group] as Record<string, number>)[point.key] = value
  return merged
}

function currentValue(params: Required<DecideParams>, point: ParamPoint): number {
  return (params[point.group] as Record<string, number>)[point.key] ?? 0
}

/** Случайная обучающая выборка фиксированного размера. */
export function trainSample(items: CorpusItem[], size: number, seed: number): CorpusItem[] {
  const rng = mulberry32(seed ^ 0x9e3779b9)
  const train = items.filter((item) => item.split === 'train')
  return shuffle(rng, train).slice(0, size)
}

export interface FitResult {
  before: Required<DecideParams>
  after: Required<DecideParams>
  sampleSize: number
  passes: number
  sampleBefore: EvaluationResult
  sampleAfter: EvaluationResult
  holdout: EvaluationResult
  control: EvaluationResult
  ms: number
}

/**
 * Покоординатный перебор: два прохода по сетке, каждый кандидат — на
 * случайной обучающей выборке (по умолчанию 12 000 вопросов).
 */
export async function fitParams(
  items: CorpusItem[],
  start: Required<DecideParams>,
  seed: number,
  sampleSize = 12_000,
): Promise<FitResult> {
  const started = performance.now()
  const sample = trainSample(
    items,
    Math.min(sampleSize, items.filter((item) => item.split === 'train').length),
    seed,
  )

  let current = start
  let currentScore = await scoreOf(sample, current)
  const sampleBefore = await evaluateCorpus(sample, current)
  let passes = 0

  for (let sweep = 0; sweep < 2; sweep += 1) {
    for (const { point, values } of GRIDS) {
      const original = currentValue(current, point)
      let bestValue = original
      for (const value of values) {
        if (value === original) continue
        passes += 1
        const candidate = applyPoint(current, point, value)
        const candidateScore = await scoreOf(sample, candidate)
        if (better(candidateScore, currentScore)) {
          currentScore = candidateScore
          bestValue = value
        }
      }
      if (bestValue !== original) {
        current = applyPoint(current, point, bestValue)
        currentScore = await scoreOf(sample, current)
      }
    }
  }

  const sampleAfter = await evaluateCorpus(sample, current)
  const holdout = await evaluateCorpus(
    items.filter((item) => item.split === 'holdout'),
    current,
  )
  const control = await evaluateCorpus(
    items.filter((item) => item.split === 'control'),
    current,
  )

  return {
    before: start,
    after: current,
    sampleSize: sample.length,
    passes,
    sampleBefore,
    sampleAfter,
    holdout,
    control,
    ms: Math.round(performance.now() - started),
  }
}

/** Строки «параметр: было → стало» для отчёта (только изменившиеся). */
export function paramDiff(before: Required<DecideParams>, after: Required<DecideParams>): string[] {
  const lines: string[] = []
  for (const group of ['gates', 'weights', 'confidence'] as const) {
    const beforeGroup = before[group] as Record<string, number>
    const afterGroup = after[group] as Record<string, number>
    for (const key of Object.keys(beforeGroup)) {
      const a = beforeGroup[key]
      const b = afterGroup[key]
      if (a !== b) lines.push(`${group}.${key}: ${a} → ${b}`)
    }
  }
  return lines
}
