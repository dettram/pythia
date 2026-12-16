// Временный зонд: вопросы из слепых наборов по идентификаторам → ответ решателя.
// Запуск: tsx probe-cases.ts <файл.json> <ID,ID,...> [папка]
// Временный файл, в git не идёт.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BlindCase } from './calibrate.js'
import { problemsOf } from './calibrate.js'
import { decide } from '../decide/decide.js'
import { passGates } from '../decide/gates.js'

const [fileArg, idsArg, dirArg] = process.argv.slice(2)
const file = fileArg ?? ''
const dir = dirArg ?? process.cwd()
const ids = idsArg ? new Set(idsArg.split(',')) : null
const data = JSON.parse(readFileSync(join(dir, file), 'utf8')) as { cases: BlindCase[] }
for (const item of data.cases) {
  if (ids != null && !ids.has(item.id)) {
    continue
  }
  const decided = decide(item.q)
  const gate = passGates(decided)
  const problems = problemsOf(item, decided, gate.frame)
  const f = gate.frame
  console.log(
    `${item.id} [${gate.outcome}] problems=${problems.length ? problems.join(' | ') : '—'}`,
  )
  console.log(`  q: ${item.q}`)
  console.log(
    `  got: metric=${f?.metric ?? '—'} mode=${f?.mode ?? '—'} aggs=${JSON.stringify(f?.aggregate ?? null)} period=${JSON.stringify(f?.period ?? null)} entities=${JSON.stringify(f?.entities ?? null)}`,
  )
  console.log(
    `  decided: metric=${decided.metric.choice} agg=${decided.aggregate.choice} mode=${decided.mode} entities=${JSON.stringify(decided.entities)}`,
  )
  console.log(`  want: ${JSON.stringify(item.want ?? null)}`)
}
