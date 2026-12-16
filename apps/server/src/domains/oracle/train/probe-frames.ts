// Рамки провальных вопросов замера значений.
import { decide } from '../decide/decide.js'
import { passGates } from '../decide/gates.js'

for (const q of [
  'какой минимум температуры в Минск был вчера',
  'сколько осадков выпало в Минск вчера',
  'какой курс доллара к евро был вчера',
  'какой курс злотого к евро был вчера',
  'какой курс фунта к евро был вчера',
  'какой курс франка к евро был вчера',
]) {
  const decided = decide(q)
  const gate = passGates(decided)
  console.log(`\n${q}`)
  console.log(`  ворота: ${gate.outcome}${gate.reason ? ` (${gate.reason})` : ''}`)
  if (gate.frame != null) {
    console.log(`  рамка: ${JSON.stringify(gate.frame)}`)
  } else {
    console.log(`  вариант: ${decided.metric.choice} · ${JSON.stringify(decided.aggregate)}`)
  }
}
