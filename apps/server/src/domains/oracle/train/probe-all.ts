// Что стало неверным и какая ловушка ответила.
import { fileURLToPath } from 'node:url'
import { getDb, getDataUntil } from '../../../db.js'
import { setOracleStorage, answerFrame } from '../engine.js'
import { decide } from '../decide/decide.js'
import { passGates } from '../decide/gates.js'
import { baseParams, loadFittedParams, mergeParams } from './fit.js'
import { loadBlindSets, problemsOf, type BlindCase } from './calibrate.js'

const repoRoot = fileURLToPath(new URL('../../../../../..', import.meta.url))
const sets = loadBlindSets(`${repoRoot}/reports`.replace(/\\/g, '/'))
setOracleStorage({ getDb, getDataUntil })
const params = mergeParams(baseParams(), loadFittedParams()?.params ?? null)

for (const { set, cases } of sets) {
  for (const item of cases as BlindCase[]) {
    if (!item.outcome.includes('answer')) {
      const decided = decide(item.q, params)
      const gate = passGates(decided)
      if (gate.outcome === 'answer' && gate.frame != null) {
        if ((await answerFrame(gate.frame)).status !== 'unknown') {
          console.log(
            `[ЛОВУШКА ${set}/${item.id}] ${item.q} → ${gate.frame.metric} · ${gate.frame.aggregate}`,
          )
        }
      }
      continue
    }
    const decided = decide(item.q, params)
    const gate = passGates(decided)
    if (gate.outcome !== 'answer' || gate.frame == null) continue
    if ((await answerFrame(gate.frame)).status === 'unknown') continue
    if (item.want == null) continue
    const problems = problemsOf(item, decided, gate.frame)
    if (problems.length === 0) continue
    console.log(`[${set}/${item.id}] ${item.q} → ${problems.join('; ')}`)
    console.log(
      `    хотят:  ${item.want.metric} · ${JSON.stringify(item.want.aggs)} · ${JSON.stringify(item.want.period)} · ${JSON.stringify(item.want.entities)}`,
    )
    console.log(
      `    вышло:  ${gate.frame.metric} · ${gate.frame.aggregate} · ${JSON.stringify(gate.frame.period)} · ${JSON.stringify(gate.frame.entities)}`,
    )
  }
}
