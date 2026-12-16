// Неверные ответы текущей калибровки — вопросы, рамки и расхождения.
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getDb, getDataUntil } from '../../../db.js'
import { setOracleStorage } from '../engine.js'
import { passGates } from '../decide/gates.js'
import { decide } from '../decide/decide.js'
import { answerFrame } from '../engine.js'
import { loadBlindSets } from './calibrate.js'
import { problemsOf } from './calibrate.js'

const repoRoot = fileURLToPath(new URL('../../../../../..', import.meta.url))
setOracleStorage({ getDb, getDataUntil })

const sets = loadBlindSets(resolve(repoRoot, 'reports'))
for (const { set, cases } of sets) {
  for (const item of cases) {
    const decided = decide(item.q)
    const gate = passGates(decided)
    const hasValue =
      gate.outcome === 'answer' &&
      gate.frame != null &&
      (await answerFrame(gate.frame)).status !== 'unknown'
    if (!hasValue) {
      continue
    }
    if (!item.outcome.includes('answer')) {
      console.log(`[ловушка] ${set} · ${item.id} · ${item.q}`)
      continue
    }
    if (item.want == null) {
      continue
    }
    const problems = problemsOf(item, decided, gate.frame)
    if (problems.length > 0) {
      console.log(
        `[неверно] ${set} · ${item.id} · ${item.q}\n   рамка: ${gate.frame?.metric} · ${gate.frame?.aggregate} · ${JSON.stringify(gate.frame?.period)} · ${JSON.stringify(gate.frame?.entities)}`,
      )
      console.log(`   ждали: ${JSON.stringify(item.want)}`)
      console.log(`   расхождения: ${problems.join('; ')}`)
    }
  }
}
