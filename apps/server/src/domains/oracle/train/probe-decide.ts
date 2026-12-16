// Временный зонд: подробности decision для вопросов из файла.
import { readFileSync } from 'node:fs'
import { decide } from '../decide/decide.js'
import { passGates } from '../decide/gates.js'

const file = process.argv[2] ?? ''
for (const q of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
  const d = decide(q)
  const g = passGates(d)
  console.log(`\n[${g.outcome}] ${q}`)
  console.log(
    `  metric=${d.metric.choice} agg=${d.aggregate.choice} mode=${d.mode} period=${JSON.stringify(d.namedPeriod)}`,
  )
  console.log(`  entities=${JSON.stringify(d.entities)} labels=${JSON.stringify(d.entityLabels)}`)
  console.log(`  kindHints=${JSON.stringify(d.kindHints.map((h) => h.kinds))}`)
  console.log(
    `  unexplained=${JSON.stringify(d.unexplainedContent)} outOfScope=${JSON.stringify(d.outOfScope)}`,
  )
  console.log(
    `  уровни: ${JSON.stringify(
      d.levels
        .filter((l) => l.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 5)
        .map((l) => `${l.id}:${l.score.toFixed(1)}`),
    )}`,
  )
  if (g.reason) console.log(`  reason=${g.reason}`)
}
