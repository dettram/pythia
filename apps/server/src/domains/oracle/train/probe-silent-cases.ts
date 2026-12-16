// Молчание калибровки: вопросы, где раньше ожидался ответ, но движок молчит.
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getDb, getDataUntil } from '../../../db.js'
import { setOracleStorage } from '../engine.js'
import { passGates } from '../decide/gates.js'
import { decide } from '../decide/decide.js'
import { answerFrame } from '../engine.js'
import { loadBlindSets } from './calibrate.js'

const repoRoot = fileURLToPath(new URL('../../../../../..', import.meta.url))
setOracleStorage({ getDb, getDataUntil })

const sets = loadBlindSets(resolve(repoRoot, 'reports'))
for (const { set, cases } of sets) {
  for (const item of cases) {
    if (!item.outcome.includes('answer')) {
      continue
    }
    const decided = decide(item.q)
    const gate = passGates(decided)
    const hasValue =
      gate.outcome === 'answer' &&
      gate.frame != null &&
      (await answerFrame(gate.frame)).status !== 'unknown'
    if (!hasValue) {
      const why =
        gate.outcome === 'answer'
          ? 'данных нет'
          : `${gate.outcome}: ${gate.reason ?? 'без причины'}`
      console.log(`[молчит] ${set} · ${item.id} · ${item.q}\n   ${why}`)
    }
  }
}
