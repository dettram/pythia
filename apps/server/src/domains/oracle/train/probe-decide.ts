// Разбор решений по промахам калибровки: что выбрали и в каком режиме.
import { decide } from '../decide/decide.js'
import { passGates } from '../decide/gates.js'

const QUESTIONS = [
  'в каком городе сейчас воздух чище — в Вильнюсе или в Риге?',
  'где сейчас воздух чище — в минске или в варшаве',
  'щас холодно в варшаве?',
  'как холодно было вчера ночью в Вильнюсе',
  'Завтра в Вене тепло будет?',
  'На выходных в Вене тепло будет?',
  'средняя продолжительность жизни в Испании какая',
  'В каком городе неделя в среднем выдалась теплее всего?',
  'в каком городе за неделю было теплее всего',
  'Где сейчас воздух грязнее всего?',
  'какой раздел Википедии читают больше всех',
  'Какая сейчас доля атома в британской генерации?',
  'сколько щас свободных мест на станциях велопроката в Осло',
  'интернет в Украине за два года охватил больше людей?',
  'сколько максимум осадков за день выпадало в Москве за неделю?',
  'Какая статья Английской Википедии читается больше всех за неделю?',
  'когда за последние дни электричество было самое чистое',
  'когда лучше стирку запустить, чтобы электричество чище было',
]

for (const q of QUESTIONS) {
  const decided = decide(q)
  const gate = passGates(decided)
  console.log(`\n${q}`)
  console.log(
    `  metric=${decided.metric.choice} agg=${decided.aggregate.choice} period=${JSON.stringify(decided.namedPeriod)} side=${decided.side} rank=${decided.rank.p} compare=${decided.compare.p} mode=${decided.mode} outcome=${gate.outcome}`,
  )
  console.log(`  entities=${JSON.stringify(decided.entities)}`)
  console.log(
    `  frame=${gate.frame == null ? '—' : `${gate.frame.metric} · ${gate.frame.aggregate} · ${JSON.stringify(gate.frame.period)} · ${gate.frame.mode}`}`,
  )
}
