/**
 * Гейт Femida — CLI (ADR-014): применяет помеченных кандидатов к выученному
 * слою и запускает храповик. Запуск: `pnpm femida:learn`.
 *
 * Порядок строгий:
 *  1. кандидат помечен accepted: true в candidates.json (решение человека);
 *  2. слой learned.json дописывается (дубль и мусор отбрасываются);
 *  3. храповик `pnpm test` — регрессия и ловушки обязаны остаться зелёными;
 *  4. провал — слой откатывается к резервной копии, кандидат помечается
 *     rejected: обучение не имеет права делать движок хуже.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  EMPTY_LEARNED,
  isValidEntityForm,
  isValidMetricWord,
  learnedPath,
  loadLearnedLayer,
  writeLearnedLayer,
  type LearnedLayer,
} from './learned.js'
import type { LearnCandidate } from './mine-core.js'

const repoRoot = fileURLToPath(new URL('../../../../../..', import.meta.url))
const learnDir = resolve(repoRoot, 'reports/femida/learn')
const candidatesPath = resolve(learnDir, 'candidates.json')
const backupPath = resolve(learnDir, 'learned.backup.json')
const logPath = resolve(learnDir, 'apply-log.md')

interface CandidatesFile {
  at: string
  rows: number
  candidates: LearnCandidate[]
}

function readCandidates(): CandidatesFile | null {
  try {
    const parsed = JSON.parse(readFileSync(candidatesPath, 'utf8')) as CandidatesFile
    return Array.isArray(parsed.candidates) ? parsed : null
  } catch {
    return null
  }
}

/** Слияние: только помеченные и валидные, дубли не плодятся. */
function mergeIntoLayer(
  layer: LearnedLayer,
  candidates: readonly LearnCandidate[],
): {
  next: LearnedLayer
  applied: LearnCandidate[]
} {
  const applied: LearnCandidate[] = []
  const entityForms = [...layer.entityForms]
  const metricWords = [...layer.metricWords]
  for (const candidate of candidates) {
    if (!candidate.accepted || candidate.applied != null) {
      continue
    }
    if (candidate.kind === 'entity_form') {
      const entry = { forms: candidate.forms, kind: candidate.entityKind, value: candidate.value }
      if (!isValidEntityForm(entry)) {
        continue
      }
      const existing = entityForms.find(
        (item) => item.kind === entry.kind && item.value === entry.value,
      )
      if (existing != null) {
        for (const form of entry.forms) {
          if (!existing.forms.includes(form)) {
            existing.forms.push(form)
          }
        }
      } else {
        entityForms.push(entry)
      }
      applied.push(candidate)
    } else {
      const entry = { word: candidate.word, metricId: candidate.metricId }
      if (!isValidMetricWord(entry)) {
        continue
      }
      const exists = metricWords.some(
        (item) => item.metricId === entry.metricId && item.word === entry.word,
      )
      if (!exists) {
        metricWords.push(entry)
      }
      applied.push(candidate)
    }
  }
  return {
    next: { version: 1, entityForms, metricWords },
    applied,
  }
}

function writeCandidates(file: CandidatesFile, candidates: LearnCandidate[]): void {
  writeFileSync(candidatesPath, `${JSON.stringify({ ...file, candidates }, null, 2)}\n`, 'utf8')
}

function writeLog(at: string, applied: readonly LearnCandidate[], ratchet: string): void {
  const lines = applied.map((candidate) => {
    const target =
      candidate.kind === 'entity_form'
        ? `форма «${candidate.forms.join('», «')}» → ${candidate.label} (${candidate.value})`
        : `слово «${candidate.word}» → ${candidate.metricLabel}`
    return `- ${target} · ${candidate.evidence.count} вопросов · близость ${candidate.evidence.similarity}`
  })
  const text = [
    `# Гейт выученного слоя — ${at}`,
    '',
    `Храповик: ${ratchet}`,
    '',
    ...(lines.length > 0 ? ['Принято:', '', ...lines] : ['Нечего было применять.']),
    '',
  ].join('\n')
  mkdirSync(learnDir, { recursive: true })
  writeFileSync(logPath, text, 'utf8')
}

function main(): void {
  const file = readCandidates()
  if (file == null) {
    console.error('[femida] кандидатов нет — сначала прогоните шахту: pnpm femida:mine')
    process.exitCode = 1
    return
  }
  const path = learnedPath()
  const current = loadLearnedLayer(path)
  const { next, applied } = mergeIntoLayer(current, file.candidates)
  if (applied.length === 0) {
    console.log('[femida] помеченных к приёму кандидатов нет — слой не менялся')
    writeLog(new Date().toISOString(), [], 'не запускался (нечего применять)')
    return
  }

  // Резервная копия старого слоя — откат при провале храповика.
  mkdirSync(learnDir, { recursive: true })
  writeFileSync(backupPath, JSON.stringify(current, null, 2), 'utf8')
  writeLearnedLayer(path, next)
  console.log(`[femida] применяю ${applied.length} кандидатов, запускаю храповик (pnpm test)...`)

  const ratchet = spawnSync('pnpm', ['test'], {
    cwd: repoRoot,
    shell: true,
    encoding: 'utf8',
    timeout: 300_000,
  })
  const at = new Date().toISOString()
  if (ratchet.status !== 0) {
    const backup = loadLearnedLayer(backupPath)
    writeLearnedLayer(path, backup === EMPTY_LEARNED ? backup : backup)
    const tail = (ratchet.stdout ?? '').split('\n').filter((line) => line.trim().length > 0)
    console.error('[femida] храповик провалился — слой откачен к резервной копии')
    for (const line of tail.slice(-6)) {
      console.error(`  ${line}`)
    }
    const rejected = file.candidates.map((candidate) =>
      applied.includes(candidate) ? { ...candidate, applied: 'rejected' as const } : candidate,
    )
    writeCandidates(file, rejected)
    writeLog(at, applied, 'провален — слой откачен')
    process.exitCode = 1
    return
  }

  const marked = file.candidates.map((candidate) =>
    applied.includes(candidate) ? { ...candidate, applied: 'applied' as const } : candidate,
  )
  writeCandidates(file, marked)
  writeLog(at, applied, 'зелёный')
  console.log(`[femida] храповик зелёный — слой принят: ${path}`)
  console.log(`[femida] журнал гейта: ${logPath}`)
}

main()
