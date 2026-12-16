// Живая проверка: погода и воздух после перезапуска сбора.
import { getDb, getDataUntil } from '../../../db.js'
import { setOracleStorage, answerFrame } from '../engine.js'
import { decide } from '../decide/decide.js'
import { passGates } from '../decide/gates.js'

setOracleStorage({ getDb, getDataUntil })
for (const q of [
  'качество воздуха в берлине сегодня',
  'а какая средняя температура была в Варшаве за последние 7 дней?',
]) {
  const decided = decide(q)
  const gate = passGates(decided)
  if (gate.outcome !== 'answer' || gate.frame == null) {
    console.log(`[${gate.outcome}] ${q}`)
    continue
  }
  const answer = await answerFrame(gate.frame)
  console.log(`[${answer.status}] ${q} → ${answer.value} ${answer.unit ?? ''}`)
  console.log(`  причина: ${answer.reason ?? '—'}`)
}
