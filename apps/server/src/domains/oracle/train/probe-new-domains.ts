// Решения по вопросам новых доменов: спорт, новости, политика — ноль правок решателя.
import { decide } from '../decide/decide.js'
import { passGates } from '../decide/gates.js'

const QUESTIONS = [
  'сколько матчей сыграно за неделю',
  'сколько голов забил Ливерпуль за месяц',
  'какая команда забила больше всех за месяц',
  'самый результативный матч за сезон',
  'сколько новостей вышло за сутки',
  'какая новость вышла последней',
  'сколько петиций создано за неделю',
  'сколько подписей собрано за месяц',
  'какая петиция набрала больше всего подписей',
  'какая команда пропускает меньше всех',
]

for (const q of QUESTIONS) {
  const decided = decide(q)
  const gate = passGates(decided)
  console.log(`\n${q}`)
  console.log(
    `  metric=${decided.metric.choice} agg=${decided.aggregate.choice} period=${JSON.stringify(decided.namedPeriod)} side=${decided.side} rank=${decided.rank.p} mode=${decided.mode} outcome=${gate.outcome}`,
  )
  console.log(`  entities=${JSON.stringify(decided.entities)}`)
  console.log(
    `  reason=${gate.reason ?? '—'} strongTie=${decided.strongTie} unexplained=${JSON.stringify(decided.unexplained)}`,
  )
  console.log(
    `  frame=${gate.frame == null ? '—' : `${gate.frame.metric} · ${gate.frame.aggregate} · ${JSON.stringify(gate.frame.period)} · ${gate.frame.mode}`}`,
  )
}
