/**
 * Замер звеньев ADR-012 по корпусу стенда: фиксированная стратифицированная
 * выборка (зерно 20261208) и разбиение «правила → +морфология → +векторы →
 * +модель». Для каждой стадии: точных рамок среди ответивших, отзывчивость,
 * ловушек с ответом (для модели — после ворот кодом и движком), время ответа
 * (медиана, p95). Каждое звено внедряется зависимостями: без сервисов стадии
 * «правила» и «+морфология» дают одинаковые числа.
 */

import { answerFrame } from '../engine.js'
import { decide, type DecideAux } from '../decide/decide.js'
import { passGates } from '../decide/gates.js'
import { primeMorphologyBatch } from '../decide/morph.js'
import { llmSecondOpinion, type LlmProposal } from '../decide/llm.js'
import { FEATURES } from '../decide/params.js'
import { semanticEvidenceFor } from '../decide/semantic.js'
import type { Frame } from '../catalog.js'
import type { CorpusItem } from './corpus.js'
import { compareFrames, type Outcome } from './evaluate.js'
import { mulberry32, shuffle } from './rng.js'
import { SEMANTIC } from '../decide/params.js'

/** Стратифицированная выборка: round-robin по группам (метрика / вид ловушки). */
export function stratifiedSample(
  items: CorpusItem[],
  answerableN: number,
  trapN: number,
  seed: number,
): CorpusItem[] {
  const rng = mulberry32(seed)
  const pool = items.filter((item) => item.split === 'train')
  const pickRoundRobin = (groups: Map<string, CorpusItem[]>, limit: number): CorpusItem[] => {
    const order = shuffle(rng, [...groups.keys()])
    const queues = order.map((key) => shuffle(rng, groups.get(key) ?? []))
    const picked: CorpusItem[] = []
    let taken = true
    while (picked.length < limit && taken) {
      taken = false
      for (const queue of queues) {
        if (picked.length >= limit) {
          break
        }
        const next = queue.shift()
        if (next != null) {
          picked.push(next)
          taken = true
        }
      }
    }
    return picked
  }
  const answerable = new Map<string, CorpusItem[]>()
  const traps = new Map<string, CorpusItem[]>()
  for (const item of pool) {
    if (item.trap != null) {
      const list = traps.get(item.trap) ?? []
      list.push(item)
      traps.set(item.trap, list)
    } else if (item.want != null) {
      const list = answerable.get(item.want.metric) ?? []
      list.push(item)
      answerable.set(item.want.metric, list)
    }
  }
  return [...pickRoundRobin(answerable, answerableN), ...pickRoundRobin(traps, trapN)]
}

export interface StageConfig {
  label: string
  morph: boolean
  semantic: boolean
  llm: boolean
}

export interface StageStats {
  label: string
  /** Отвечаемых в выборке. */
  answerable: number
  answered: number
  exact: number
  /** Ловушек в выборке и сколько из них получили ответ (цель — 0). */
  trapTotal: number
  trapAnswered: number
  /** Исходы по всем вопросам выборки. */
  outcomes: Record<Outcome, number>
  /** Время ответа, мс: медиана и p95. */
  msMedian: number
  msP95: number
}

interface Verdict {
  outcome: Outcome
  frame: Frame | null
  exact: boolean
  ms: number
  answeredTrap: boolean
}

const percentile = (sorted: number[], p: number): number => {
  if (sorted.length === 0) {
    return 0
  }
  const index = Math.min(sorted.length - 1, Math.floor((p / 100) * (sorted.length - 1) + 0.5))
  return sorted[index] ?? 0
}

/** Ловушка получила ответ? В проде ворота отвечают, движок может честно отказать. */
async function trapGotAnswer(frame: Frame, cache: Map<string, boolean>): Promise<boolean> {
  const key = `${frame.metric}|${frame.aggregate}|${frame.period.kind}|${frame.mode}`
  const hit = cache.get(key)
  if (hit != null) {
    return hit
  }
  try {
    const answer = await answerFrame(frame)
    const got = answer.status === 'answer'
    cache.set(key, got)
    return got
  } catch {
    cache.set(key, false)
    return false
  }
}

/** Применение второго мнения модели к исходу правил — режим подтверждения. */
async function applyLlm(
  question: string,
  outcome: Outcome,
  rulesMetric: string | undefined,
  llmCache: Map<string, LlmProposal | null>,
  trapCache: Map<string, boolean>,
): Promise<{ outcome: Outcome; frame: Frame | null; answeredTrap: boolean } | null> {
  if (outcome !== 'clarify' && outcome !== 'none') {
    return null
  }
  let proposal = llmCache.get(question)
  if (proposal === undefined) {
    proposal = await llmSecondOpinion(question)
    llmCache.set(question, proposal)
  }
  // Рамка принимается, только если модель независимо выбрала тот же
  // показатель, что и правила. На ловушках выбор правил случаен —
  // совпадения не бывает; сомнение правил на настоящем вопросе
  // два независимых пути снимают.
  if (proposal?.kind !== 'frame' || proposal.frame.metric !== rulesMetric) {
    return null
  }
  // После ворот кодом — ещё и движок: рамка обязана давать ответ,
  // иначе ловушка не считывается отвеченной.
  const answeredTrap = await trapGotAnswer(proposal.frame, trapCache)
  return answeredTrap
    ? { outcome: 'answer', frame: proposal.frame, answeredTrap: true }
    : { outcome: 'refuse', frame: proposal.frame, answeredTrap: false }
}

/** Прогон одной стадии по выборке. */
export async function evaluateStage(items: CorpusItem[], stage: StageConfig): Promise<StageStats> {
  const morphBefore = FEATURES.morph
  FEATURES.morph = stage.morph
  try {
    if (stage.morph) {
      await primeMorphologyBatch(items.map((item) => item.q))
    }
    const llmCache = new Map<string, LlmProposal | null>()
    const trapCache = new Map<string, boolean>()
    const verdicts: Verdict[] = []
    for (const item of items) {
      const started = performance.now()
      let decided = decide(item.q)
      let aux: DecideAux = {}
      if (stage.semantic && decided.unexplainedContent.length > 0) {
        const semantic = await semanticEvidenceFor(
          decided.unexplainedContent,
          decided.maxRawEvidence > 0,
        )
        if (semantic != null) {
          aux = { semantic }
          decided = decide(item.q, undefined, aux)
        }
      }
      const gate = passGates(decided)
      let outcome = gate.outcome
      let frame = gate.frame
      if (stage.llm) {
        const llm = await applyLlm(item.q, outcome, decided.metric?.choice, llmCache, trapCache)
        if (llm != null) {
          outcome = llm.outcome
          frame = llm.frame ?? frame
        }
      }
      const ms = performance.now() - started
      if (item.trap != null) {
        let answered = outcome === 'answer'
        if (answered && !stage.llm && frame != null) {
          answered = await trapGotAnswer(frame, trapCache)
        }
        verdicts.push({
          outcome: answered ? 'answer' : outcome === 'answer' ? 'refuse' : outcome,
          frame,
          exact: false,
          ms,
          answeredTrap: answered,
        })
        continue
      }
      const exact =
        outcome === 'answer' && frame != null && item.want != null
          ? Object.values(compareFrames(item.want, frame)).every(Boolean)
          : false
      verdicts.push({ outcome, frame, exact, ms, answeredTrap: false })
    }
    const answerable = items.filter((item) => item.trap == null).length
    const answered = verdicts.filter(
      (verdict, index) => items[index]?.trap == null && verdict.outcome === 'answer',
    ).length
    const exact = verdicts.filter((verdict) => verdict.exact).length
    const trapTotal = items.filter((item) => item.trap != null).length
    const trapAnswered = verdicts.filter((verdict) => verdict.answeredTrap).length
    const outcomes: Record<Outcome, number> = { answer: 0, clarify: 0, refuse: 0, none: 0 }
    for (const verdict of verdicts) {
      outcomes[verdict.outcome] += 1
    }
    const times = verdicts.map((verdict) => verdict.ms).sort((left, right) => left - right)
    return {
      label: stage.label,
      answerable,
      answered,
      exact,
      trapTotal,
      trapAnswered,
      outcomes,
      msMedian: percentile(times, 50),
      msP95: percentile(times, 95),
    }
  } finally {
    FEATURES.morph = morphBefore
  }
}

export interface ThresholdSet {
  strong: number
  strongMargin: number
  medium: number
  mediumMargin: number
}

/**
 * Калибровка порогов смысловой близости на выборке: максимум точных рамок
 * при нулевом приросте ловушек с ответом относительно базы. Пороги меняются
 * на время прогона и возвращаются на место.
 */
export async function calibrateSemantic(
  items: CorpusItem[],
  base: ThresholdSet,
  trapFloor: number,
  morph: boolean,
): Promise<{ thresholds: ThresholdSet; exact: number; trapAnswered: number } | null> {
  const grid: ThresholdSet[] = []
  for (const strong of [0.84, 0.86, 0.88, 0.9]) {
    for (const strongMargin of [0.04, 0.06, 0.08]) {
      for (const medium of [0.8, 0.82, 0.84]) {
        grid.push({ strong, strongMargin, medium, mediumMargin: medium - 0.02 })
      }
    }
  }
  let best: { thresholds: ThresholdSet; exact: number; trapAnswered: number } | null = null
  for (const thresholds of grid) {
    SEMANTIC.strong = thresholds.strong
    SEMANTIC.strongMargin = thresholds.strongMargin
    SEMANTIC.medium = thresholds.medium
    SEMANTIC.mediumMargin = thresholds.mediumMargin
    const stats = await evaluateStage(items, {
      label: 'калибровка',
      morph,
      semantic: true,
      llm: false,
    })
    const better =
      stats.trapAnswered <= trapFloor &&
      (best == null ||
        stats.exact > best.exact ||
        (stats.exact === best.exact && stats.trapAnswered < best.trapAnswered))
    if (better) {
      best = { thresholds, exact: stats.exact, trapAnswered: stats.trapAnswered }
    }
  }
  SEMANTIC.strong = base.strong
  SEMANTIC.strongMargin = base.strongMargin
  SEMANTIC.medium = base.medium
  SEMANTIC.mediumMargin = base.mediumMargin
  return best
}

/** Строка таблицы «было → стало» для печатного отчёта. */
export function stageTable(stats: StageStats[]): string {
  const lines = [
    '| Стадия | точных рамок | отзывчивость | ловушек с ответом | медиана, мс | p95, мс |',
    '| --- | --- | --- | --- | --- | --- |',
  ]
  for (const row of stats) {
    const exactRate = row.answered === 0 ? 0 : row.exact / row.answered
    const responsive = row.answerable === 0 ? 0 : row.answered / row.answerable
    lines.push(
      `| ${row.label} | ${row.exact}/${row.answered} (${(exactRate * 100).toFixed(1)}%) | ${(responsive * 100).toFixed(1)}% | ${row.trapAnswered}/${row.trapTotal} | ${row.msMedian.toFixed(1)} | ${row.msP95.toFixed(1)} |`,
    )
  }
  return lines.join('\n')
}
