/**
 * Шахта Femida — CLI (ADR-014): журнал неотвеченных вопросов → кандидаты в
 * выученный слой. Запуск: `pnpm femida:mine`. Выход — reports/femida/learn/
 * candidates.json с доказательствами; приём — пометка accepted: true, гейт —
 * `pnpm femida:learn`.
 *
 * Живой сервер пишет журнал в базу (oracle_questions); шахта читает её
 * только по чтению и никогда не трогает канонические словари.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getOracleUnanswered } from '../../../db.js'
import { loadLearnedLayer } from './learned.js'
import { carryStatuses, mineCandidates, type LearnCandidate, type MinerRow } from './mine-core.js'

/** Папка отчётов — от корня репозитория (cwd при tsx может быть apps/server). */
const repoRoot = fileURLToPath(new URL('../../../../../..', import.meta.url))
const candidatesPath = resolve(repoRoot, 'reports/femida/learn/candidates.json')

/** Прежний список кандидатов: пометки человека переносятся на свежий прогон. */
function previousCandidates(): LearnCandidate[] {
  try {
    const parsed = JSON.parse(readFileSync(candidatesPath, 'utf8')) as {
      candidates?: unknown
    }
    return Array.isArray(parsed.candidates) ? (parsed.candidates as LearnCandidate[]) : []
  } catch {
    return []
  }
}

async function main(): Promise<void> {
  const rows: MinerRow[] = getOracleUnanswered(5_000).map((row) => ({
    question: row.question,
    outcome: row.outcome,
    metric: row.metric,
    reason: row.reason,
    unexplained: row.unexplained,
    unknownWord: row.unknown_word,
    unknownKind: row.unknown_kind,
  }))
  const current = loadLearnedLayer()
  const mined = mineCandidates(rows, current)
  const candidates = carryStatuses(previousCandidates(), mined.candidates)

  mkdirSync(resolve(repoRoot, 'reports/femida/learn'), { recursive: true })
  const payload = {
    at: new Date().toISOString(),
    rows: mined.rows,
    candidates,
  }
  writeFileSync(candidatesPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')

  const entityForms = candidates.filter((item) => item.kind === 'entity_form').length
  const metricWords = candidates.filter((item) => item.kind === 'metric_word').length
  const accepted = candidates.filter((item) => item.accepted).length
  console.log(
    `[femida] шахта: неотвеченных ${mined.rows}, кандидатов ${candidates.length} (форм ${entityForms}, слов ${metricWords}), помечено к приёму ${accepted}`,
  )
  for (const candidate of candidates.slice(0, 10)) {
    const target =
      candidate.kind === 'entity_form'
        ? `${candidate.label} (${candidate.value}) ← «${candidate.forms.join('», «')}»`
        : `${candidate.metricLabel} ← «${candidate.word}» (близко к «${candidate.evidence.matchedWord}»)`
    console.log(
      `  [${candidate.evidence.count} вопросов, ${candidate.evidence.similarity}] ${target}`,
    )
  }
  console.log(`[femida] кандидаты: ${candidatesPath}`)
}

main().catch((error) => {
  console.error('[femida] шахта не отработала:', error instanceof Error ? error.message : error)
  process.exitCode = 1
})
