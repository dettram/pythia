// Зависшие прогоны: начаты, но не завершены.
import { getDb } from '../../../db.js'

const db = getDb()
const open = db
  .prepare(
    `SELECT source_id, started_at, status FROM source_runs WHERE finished_at IS NULL ORDER BY started_at`,
  )
  .all() as Array<{ source_id: string; started_at: string; status: string }>
console.log('незавершённые прогоны:', open.length)
for (const run of open) {
  console.log(`  ${run.started_at.slice(0, 16)} ${run.source_id} ${run.status}`)
}
const last = db
  .prepare(
    `SELECT source_id, max(started_at) AS last FROM source_runs GROUP BY source_id ORDER BY last DESC LIMIT 6`,
  )
  .all() as Array<{ source_id: string; last: string }>
console.log('\nпоследние по источникам:')
for (const row of last) {
  console.log(`  ${row.source_id.padEnd(16)} ${row.last.slice(0, 16)}`)
}
