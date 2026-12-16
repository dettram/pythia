/**
 * Запуск тренировки Femida из командной строки:
 *
 *   pnpm --filter @pythia/server exec tsx src/domains/oracle/train/cli.ts \
 *     --size 50000 --seed 20261208 [--fit] [--apply] [--quick]
 *
 * Отчёт — в reports/femida/ проекта и копией в хранилище Femida.
 */

import { generateCorpus, type CorpusItem } from './corpus.js'
import { evaluateCorpus } from './evaluate.js'
import {
  baseParams,
  fitParams,
  loadFittedParams,
  mergeParams,
  saveFittedParams,
  type FitResult,
} from './fit.js'
import { writeReports } from './report.js'
import { runValueCheck } from './value-check.js'
import {
  calibrateSemantic,
  evaluateStage,
  stageTable,
  stratifiedSample,
  type StageConfig,
  type ThresholdSet,
} from './sample.js'
import { SEMANTIC } from '../decide/params.js'

interface CliArgs {
  size: number
  seed: number
  fit: boolean
  apply: boolean
  quick: boolean
  /** Звенья ADR-012: замер по стадиям на фиксированной выборке. */
  morph: boolean
  semantic: boolean
  llm: boolean
  sample: number
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    size: 50_000,
    seed: 20261208,
    fit: false,
    apply: false,
    quick: false,
    morph: false,
    semantic: false,
    llm: false,
    sample: 1800,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--size') {
      const value = Number(argv[i + 1])
      if (Number.isFinite(value)) args.size = Math.max(10_000, Math.floor(value))
      i += 1
    } else if (arg === '--seed') {
      const value = Number(argv[i + 1])
      if (Number.isFinite(value)) args.seed = Math.floor(value)
      i += 1
    } else if (arg === '--fit') {
      args.fit = true
    } else if (arg === '--apply') {
      args.apply = true
    } else if (arg === '--quick') {
      args.quick = true
    } else if (arg === '--morph') {
      args.morph = true
    } else if (arg === '--semantic') {
      args.semantic = true
    } else if (arg === '--llm') {
      args.llm = true
    } else if (arg === '--sample') {
      const value = Number(argv[i + 1])
      if (Number.isFinite(value)) args.sample = Math.max(100, Math.floor(value))
      i += 1
    }
  }
  if (args.quick) args.size = Math.min(args.size, 2_000)
  if (!args.quick && args.size < 10_000) args.size = 10_000
  return args
}

/**
 * Замер звеньев ADR-012: стадии «правила → +морфология → +векторы → +модель»
 * на фиксированной стратифицированной выборке корпуса. Калибровка порогов
 * векторов — сеткой по выборке: максимум точных рамок при нулевом приросте
 * ловушек с ответом.
 */
async function runStages(args: CliArgs, items: CorpusItem[]): Promise<void> {
  const answerableN = Math.max(1, Math.floor((args.sample * 2) / 3))
  const trapN = Math.max(1, args.sample - answerableN)
  const sample = stratifiedSample(items, answerableN, trapN, args.seed)
  const traps = sample.filter((item) => item.trap != null).length
  console.log(
    `[femida] выборка: ${sample.length} вопросов (отвечаемых ${sample.length - traps}, ловушек ${traps}), зерно=${args.seed}`,
  )
  const stages: StageConfig[] = [{ label: 'правила', morph: false, semantic: false, llm: false }]
  if (args.morph) {
    stages.push({ label: '+морфология', morph: true, semantic: false, llm: false })
  }
  if (args.semantic) {
    stages.push({ label: '+векторы', morph: true, semantic: true, llm: false })
  }
  if (args.llm) {
    stages.push({ label: '+модель', morph: true, semantic: true, llm: true })
  }
  const stats = []
  for (const stage of stages) {
    const started = Date.now()
    const stageStats = await evaluateStage(sample, stage)
    stats.push(stageStats)
    console.log(
      `[femida] стадия «${stage.label}» за ${Date.now() - started} мс: точных ${stageStats.exact}/${stageStats.answered} · ловушек с ответом ${stageStats.trapAnswered}/${stageStats.trapTotal} · медиана ${stageStats.msMedian.toFixed(1)} мс`,
    )
  }
  if (args.semantic) {
    const floor = stats[0]?.trapAnswered ?? 0
    const baseThresholds: ThresholdSet = {
      strong: SEMANTIC.strong,
      strongMargin: SEMANTIC.strongMargin,
      medium: SEMANTIC.medium,
      mediumMargin: SEMANTIC.mediumMargin,
    }
    console.log('[femida] калибровка порогов векторов (сетка 4×3×3, ловушки не выше базы)...')
    const calibrated = await calibrateSemantic(sample, baseThresholds, floor, args.morph)
    if (calibrated != null) {
      console.log(
        `[femida] пороги: strong=${calibrated.thresholds.strong} ±${calibrated.thresholds.strongMargin}, medium=${calibrated.thresholds.medium} ±${calibrated.thresholds.mediumMargin} → точных ${calibrated.exact}, ловушек с ответом ${calibrated.trapAnswered}`,
      )
      SEMANTIC.strong = calibrated.thresholds.strong
      SEMANTIC.strongMargin = calibrated.thresholds.strongMargin
      SEMANTIC.medium = calibrated.thresholds.medium
      SEMANTIC.mediumMargin = calibrated.thresholds.mediumMargin
      const final = await evaluateStage(sample, {
        label: '+векторы (откалибр.)',
        morph: args.morph,
        semantic: true,
        llm: false,
      })
      stats.push(final)
      console.log(
        `[femida] выбранные пороги записать в decide/params.ts (SEMANTIC): strong ${calibrated.thresholds.strong}/${calibrated.thresholds.strongMargin}, medium ${calibrated.thresholds.medium}/${calibrated.thresholds.mediumMargin}`,
      )
    } else {
      console.log('[femida] калибровка не нашла варианта лучше базовых порогов.')
    }
  }
  console.log('[femida] таблица стадий:')
  console.log(stageTable(stats))
  console.log(
    `[femida] исходы по стадиям: ${stats
      .map(
        (row) =>
          `${row.label}: answer=${row.outcomes.answer} clarify=${row.outcomes.clarify} refuse=${row.outcomes.refuse} none=${row.outcomes.none}`,
      )
      .join(' · ')}`,
  )
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))
  const dateIso = new Date().toISOString().slice(0, 10)

  const fitted = loadFittedParams()
  const base = baseParams()
  const params = mergeParams(base, fitted?.params ?? null)
  const paramsSource = fitted != null ? 'train/params.fitted.json' : 'decide/params.ts (база)'

  console.log(`[femida] корпус: размер=${args.size} зерно=${args.seed} параметры=${paramsSource}`)
  const corpus = generateCorpus({ size: args.size, seed: args.seed })
  console.log(
    `[femida] корпус готов за ${corpus.generationMs} мс: вопросов=${corpus.items.length} клеток=${corpus.cells} мин/клетку=${corpus.minCellCount} дублей снято=${corpus.duplicatesSkipped}`,
  )

  // Замер звеньев ADR-012: стадии на фиксированной стратифицированной выборке.
  if (args.morph || args.semantic || args.llm) {
    await runStages(args, corpus.items)
    return
  }

  const evaluation = await evaluateCorpus(corpus.items, params)
  const qps = Math.round((corpus.items.length / Math.max(1, evaluation.ms)) * 1000)
  console.log(
    `[femida] прогон за ${evaluation.ms} мс (${qps} вопр/с): точная рамка ${(evaluation.exactRate * 100).toFixed(2)}% · ловушек с ответом ${evaluation.trapAnswered}/${evaluation.trapTotal} · отзывчивость ${(evaluation.responsiveRate * 100).toFixed(2)}%`,
  )

  let fit: FitResult | null = null
  let paramsAfter = { ...params.gates, ...params.weights, ...params.confidence }
  if (args.fit) {
    console.log('[femida] подгон параметров (покоординатная сетка, выборка 12 000)...')
    fit = await fitParams(corpus.items, params, args.seed)
    paramsAfter = { ...fit.after.gates, ...fit.after.weights, ...fit.after.confidence }
    console.log(
      `[femida] подгон за ${fit.ms} мс (${fit.passes} кандидатов): точная рамка на выборке ${(fit.sampleAfter.exactRate * 100).toFixed(2)}% (было ${(fit.sampleBefore.exactRate * 100).toFixed(2)}%) · ловушек с ответом ${fit.sampleAfter.trapAnswered} (было ${fit.sampleBefore.trapAnswered})`,
    )
    console.log(
      `[femida] отложенная: ${(fit.holdout.exactRate * 100).toFixed(2)}% точная рамка, ловушек с ответом ${fit.holdout.trapAnswered} · контрольная: ${(fit.control.exactRate * 100).toFixed(2)}%, ловушек с ответом ${fit.control.trapAnswered}`,
    )
    if (args.apply) {
      saveFittedParams(fit.after, {
        date: dateIso,
        seed: args.seed,
        size: args.size,
        passes: fit.passes,
      })
      console.log('[femida] сохранено в train/params.fitted.json')
    } else {
      console.log('[femida] флага --apply нет: подобранный набор только в отчёте')
    }
  }

  console.log('[femida] value-check на живых данных...')
  const valueCheck = await runValueCheck()
  console.log(
    `[femida] value-check: ok=${valueCheck.ok} · честное «не знает»=${valueCheck.unknown} · провал=${valueCheck.fail} (${valueCheck.ms} мс)`,
  )

  // Заметка в хранилище знаний — только когда каталог задан явно
  // (FEMIDA_VAULT_DIR): путь к чужому хранилищу в коде не зашит.
  const vaultDir = process.env.FEMIDA_VAULT_DIR
  const vaultNotePath = vaultDir
    ? `${vaultDir}\\02-Наработки\\Тренировки\\${dateIso} — ${args.size}.md`
    : null
  const {
    markdownPath,
    jsonPath,
    vaultPath: written,
  } = writeReports({
    dateIso,
    seed: args.seed,
    size: args.size,
    generationMs: corpus.generationMs,
    corpus,
    evaluation,
    evaluationMs: evaluation.ms,
    fit,
    paramsBefore: { ...params.gates, ...params.weights, ...params.confidence },
    paramsAfter,
    paramsSource,
    valueCheck,
    vaultPath: vaultNotePath,
  })
  console.log(`[femida] отчёт: ${markdownPath}`)
  console.log(`[femida] json: ${jsonPath}`)
  console.log(`[femida] хранилище: ${written ?? 'не записано'}`)
}

main().catch((error) => {
  console.error('[femida] ошибка:', error instanceof Error ? error.message : error)
  process.exitCode = 1
})
