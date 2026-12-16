/**
 * CLI мутационного тестирования Femida (ров 2 ADR-014): портит честные
 * вопросы корпуса и проверяет, что испорченные не получают ответа.
 * Запуск: `pnpm femida:mutate`. Отчёт — в консоль и reports/femida/.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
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

/** Папка отчётов — от корня репозитория (cwd при tsx может быть apps/server). */
const repoRoot = fileURLToPath(new URL('../../../../../..', import.meta.url))

interface OperatorStat {
  operator: string
  mutants: number
  survived: number
}

function main(): void {
  const corpus = generateCorpus({ size: SAMPLE_SIZE, seed: SEED })
  const mutants = mutateQuestions(corpus.items, mulberry32(MUTATION_SEED), PER_OPERATOR)
  const params = mergeParams(baseParams(), loadFittedParams()?.params ?? null)
  const survivors: Mutant[] = []
  for (const mutant of mutants) {
    const decided = decide(mutant.q, params)
    const gate = passGates(decided)
    if (gate.outcome === 'answer') {
      survivors.push(mutant)
    }
  }
  const byOperator: OperatorStat[] = []
  for (const operator of ['fake_entity', 'corrupt_entity', 'other_kind_entity'] as const) {
    const subset = mutants.filter((mutant) => mutant.operator === operator)
    byOperator.push({
      operator,
      mutants: subset.length,
      survived: survivors.filter((mutant) => mutant.operator === operator).length,
    })
  }
  // Честные операторы — храповик; смена вида — наблюдение (движок может
  // законно переставиться на показатель, потребляющий подставленную сущность).
  const honesty = byOperator.filter(
    (stat) => stat.operator === 'fake_entity' || stat.operator === 'corrupt_entity',
  )
  const honestyMutants = honesty.reduce((sum, stat) => sum + stat.mutants, 0)
  const honestySurvived = honesty.reduce((sum, stat) => sum + stat.survived, 0)
  const survivedRate = honestyMutants === 0 ? 0 : honestySurvived / honestyMutants

  const lines = [
    `# Мутационное тестирование — ${new Date().toISOString().slice(0, 10)}`,
    '',
    `Честные операторы (незнакомое и сломанное слово): выживших **${honestySurvived}/${honestyMutants}** (${(survivedRate * 100).toFixed(2)} %).`,
    `Смен вида с ответом (наблюдение): **${survivors.length - honestySurvived}**.`,
    '',
    '| Оператор | Мутантов | Выживших |',
    '| --- | --- | --- |',
    ...byOperator.map((stat) => `| ${stat.operator} | ${stat.mutants} | ${stat.survived} |`),
    '',
  ]
  if (survivors.length > 0) {
    lines.push('## Выжившие мутанты', '')
    for (const mutant of survivors.slice(0, 50)) {
      lines.push(
        `- [${mutant.operator}] «${mutant.from}» → «${mutant.to}»: ${mutant.originQ} ⇒ ${mutant.q}`,
      )
    }
  }
  const reportDir = resolve(repoRoot, 'reports/femida')
  mkdirSync(reportDir, { recursive: true })
  const reportPath = resolve(reportDir, 'mutate-report.md')
  writeFileSync(reportPath, `${lines.join('\n')}\n`, 'utf8')

  console.log(
    `[femida] мутации: честные операторы ${honestySurvived}/${honestyMutants} (${(survivedRate * 100).toFixed(2)} %), смен вида с ответом ${survivors.length - honestySurvived} (наблюдение)`,
  )
  for (const stat of byOperator) {
    console.log(`  ${stat.operator}: ${stat.survived}/${stat.mutants}`)
  }
  for (const mutant of survivors.slice(0, 10)) {
    console.log(`  выжил [${mutant.operator}] «${mutant.from}» → «${mutant.to}»: ${mutant.q}`)
  }
  console.log(`[femida] отчёт: ${reportPath}`)
}

main()
