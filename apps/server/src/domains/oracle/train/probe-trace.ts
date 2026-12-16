// Полный разбор решения по двум спорным вопросам.
import { decide } from '../decide/decide.js'

for (const q of [
  'какой минимум температуры в Минск был вчера',
  'сколько осадков выпало в Минск вчера',
]) {
  const decided = decide(q)
  console.log(`\n${q}`)
  console.log(`  metric: ${JSON.stringify(decided.metric)}`)
  console.log(`  aggregate: ${JSON.stringify(decided.aggregate)}`)
  console.log(`  period: ${JSON.stringify(decided.namedPeriod)}`)
  console.log(`  entities: ${JSON.stringify(decided.entities)}`)
  console.log(`  evidenceLevel: ${decided.evidenceLevel}`)
  const top = decided.levels
    .filter((level) => level.score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, 6)
  console.log(`  levels: ${JSON.stringify(top)}`)
}
