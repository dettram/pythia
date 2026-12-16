// Отладка: распределение показателей на спорном вопросе.
import { normalizeQuestion } from '../decide/text.js'
import { metricDistribution } from '../decide/evidence.js'
import { isStopWord } from '../decide/dicts.js'

const q = process.argv[2] ?? 'сколько праздников в Беларуси за год'
const question = normalizeQuestion(q)
const distribution = metricDistribution(question, {
  isStopWord,
  periodSide: 'any',
  consumed: new Array(question.tokens.length).fill(false),
  semantic: undefined,
} as never)
const rows = [...distribution.evidence.entries()]
  .filter(([, score]) => score > 0)
  .sort((left, right) => right[1] - left[1])
  .slice(0, 10)
for (const [id, score] of rows) {
  console.log(`${score}\t${id}`)
}
console.log(
  'strongTie=',
  distribution.strongTie,
  'top=',
  distribution.top.id,
  'second=',
  distribution.second.id,
)
