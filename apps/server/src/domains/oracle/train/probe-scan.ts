// Скан действий по спорным вопросам: какие слова и как распознаны.
import { scanAggregates } from '../decide/aggregates.js'
import { isStopWord } from '../decide/dicts.js'
import { normalizeQuestion } from '../decide/text.js'

for (const q of [
  'Солнечный ветер за последние часы усилился?',
  'интернет в Украине за два года охватил больше людей?',
  'какой раздел Википедии читают больше всех',
  'где сейчас воздух чище — в минске или в варшаве',
  'в каком городе за неделю было теплее всего',
  'где завтра теплее: в праге или в вене',
]) {
  const scan = scanAggregates(normalizeQuestion(q), isStopWord)
  console.log(`\n${q}`)
  console.log(
    `  hits=${JSON.stringify(scan.hits.map((hit) => ({ aggregate: hit.aggregate, index: hit.index, length: hit.length, weak: hit.weak ?? false, pure: hit.pure ?? false })))}`,
  )
  console.log(
    `  rank=${scan.rank} compare=${scan.compare} polar=${JSON.stringify(scan.polar)} direction=${JSON.stringify(scan.direction)} when=${scan.when}`,
  )
}
