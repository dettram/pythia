// Отладка: счёты решателя на спорных вопросах (порог ничьей, техдолг №34).
// Вопросы можно передать аргументами; без аргументов — стандартный набор пар,
// где сильные свидетели равны и решатель должен различать действием.
import { decide } from '../decide/decide.js'
import { passGates } from '../decide/gates.js'
import { confidenceBand } from '../decide/decide.js'

const questions =
  process.argv.slice(2).length > 0
    ? process.argv.slice(2)
    : [
        'сколько праздников в Беларуси за год',
        'ближайший праздник в Беларуси',
        'сколько матчей сыграно в сентябре',
        'какая новость вышла последней',
        'какой курс евро к доллару был вчера',
      ]

for (const q of questions) {
  const decided = decide(q)
  const gate = passGates(decided)
  const top = decided.levels
    .filter((row) => row.score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, 4)
    .map((row) => ({ id: row.id, s: Math.round(row.score * 100) / 100 }))
  console.log(`\n[${gate.outcome}] ${q}`)
  console.log(
    `  metric=${decided.metric.choice} · band=${confidenceBand(decided)} · strongTie=${decided.strongTie}`,
  )
  console.log(`  топ: ${JSON.stringify(top)}`)
}
