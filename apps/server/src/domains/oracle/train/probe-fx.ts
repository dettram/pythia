// Курс валют: обе формулировки против сырой ставки БД.
import { getDb, getDataUntil } from '../../../db.js'
import { answerFrame, setOracleStorage } from '../engine.js'
import { decide } from '../decide/decide.js'
import { passGates } from '../decide/gates.js'

setOracleStorage({ getDb, getDataUntil })
const db = getDb()
const raw = db
  .prepare(`SELECT rate, date FROM fx_rates WHERE currency = 'USD' ORDER BY date DESC LIMIT 1`)
  .get() as { rate: number; date: string }
console.log(`сырая ставка USD: ${raw.rate} за ${raw.date}`)

for (const q of [
  'какой курс доллара к евро был вчера',
  'сколько долларов за евро было вчера',
  'сколько евро за доллар было вчера',
]) {
  const gate = passGates(decide(q))
  if (gate.outcome !== 'answer' || gate.frame == null) {
    console.log(`${q}: ${gate.outcome} (${gate.reason ?? ''})`)
    continue
  }
  const answer = await answerFrame(gate.frame)
  console.log(
    `${q}: рамка ${JSON.stringify(gate.frame)} → ${answer.status === 'answer' ? `${answer.value} ${answer.unit ?? ''} (${answer.label})` : answer.status}`,
  )
}
