// Прогоны src-weather и src-forecast: живы ли, что пишут.
import { getDb } from '../../../db.js'

const db = getDb()
const runs = db
  .prepare(
    `SELECT source_id, started_at, finished_at, status, error FROM source_runs WHERE source_id IN ('src-weather','src-forecast','src-air') ORDER BY started_at DESC LIMIT 18`,
  )
  .all() as Array<{
  source_id: string
  started_at: string
  finished_at: string | null
  status: string
  error: string | null
}>
for (const run of runs) {
  console.log(
    `${run.started_at.slice(0, 16)} ${run.source_id.padEnd(12)} ${run.status.padEnd(8)} ${run.error ? run.error.slice(0, 90) : ''}`,
  )
}
const counts = db
  .prepare(
    `SELECT location, count(*) AS c, max(observed_at) AS last FROM weather_observations GROUP BY location ORDER BY location`,
  )
  .all() as Array<{ location: string; c: number; last: string }>
console.log('\nпогода по городам:')
for (const row of counts) {
  console.log(`  ${row.location.padEnd(12)} ${String(row.c).padStart(7)} ${row.last}`)
}
