// Диагноз шести классов молчания.
import { decide } from '../decide/decide.js'
import { passGates } from '../decide/gates.js'
import { ENTITY_VALUES } from '../catalog.js'

console.log(
  'США в экономиках:',
  ENTITY_VALUES.economy.some((e) => e.value === 'USA' || e.value === 'US'),
)
console.log('экономик:', ENTITY_VALUES.economy.length, '· стран:', ENTITY_VALUES.country.length)

for (const q of [
  'с какой скоростью сейчас дует солнечный ветер?',
  'когда завтра в Будапеште взойдёт солнце?',
  'какой ВВП у Германии за 2023 год?',
  'Какая сейчас инфляция в Турции?',
  'Когда лучше стирку запустить, чтобы электричество было почище?',
  'сколько CO2 на киловатт-час прогнозируют в среднем на ближайшие два дня?',
  'какой сейчас геомагнитный фон?',
  'как изменилась за 2022 год доля атомной энергетики в США?',
]) {
  const decided = decide(q)
  const gate = passGates(decided)
  console.log(`\n[${gate.outcome}] ${q}`)
  console.log(
    `  metric=${decided.metric.choice} · unexplained=${JSON.stringify(decided.unexplainedContent)} · unknown=${decided.unknownEntity?.words?.join(',') ?? '—'} · entities=${JSON.stringify(decided.entities)}`,
  )
  console.log(
    `  топ: ${JSON.stringify(
      decided.levels
        .filter((r) => r.score > 0)
        .sort((l, r) => r.score - l.score)
        .slice(0, 3)
        .map((r) => ({ id: r.id, s: Math.round(r.score * 10) / 10 })),
    )}`,
  )
}
