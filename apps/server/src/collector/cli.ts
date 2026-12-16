import { parseDueFlag } from './cadence.js'
import { dueSourceIds, runCollection } from './run.js'

/** Флаг «только созревшие»: один прогон по созревшим источникам и выход. */
const dueOnly = parseDueFlag(process.argv.slice(2))
if (dueOnly) {
  console.log(`[collector] режим --due: созрели ${dueSourceIds().join(', ') || 'никто'}`)
}
const results = await runCollection({ dueOnly })
const total = results.reduce(
  (acc, result) => {
    acc.inserted += result.inserted
    acc.updated += result.updated
    return acc
  },
  { inserted: 0, updated: 0 },
)
const failed = results.filter((result) => result.status === 'failed').length
console.log(
  `[collector] done: ${results.length - failed}/${results.length} ok, inserted=${total.inserted}, updated=${total.updated}`,
)
process.exit(failed > 0 ? 1 : 0)
