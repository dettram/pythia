// Кто созрел прямо сейчас и что видит логика частоты.
import { dueSourceIds } from '../../../collector/run.js'
import { getDb, getLastRunEndAt } from '../../../db.js'

const SOURCES: Array<[string, number]> = [
  ['src-weather', 360],
  ['src-forecast', 60],
  ['src-air', 60],
  ['src-hn', 60],
  ['src-wiki', 360],
  ['src-earthquakes', 15],
  ['src-carbon', 30],
  ['src-spaceweather', 15],
  ['src-oslo', 5],
  ['src-fx', 360],
  ['src-macro', 1440],
  ['src-eurostat', 360],
]

console.log('часы и разбор дат:')
for (const [sourceId, interval] of SOURCES) {
  const last = getLastRunEndAt(sourceId)
  const parsed = last == null ? NaN : Date.parse(last)
  const diffMin = Number.isFinite(parsed) ? Math.round((Date.now() - parsed) / 60000) : NaN
  console.log(
    `  ${sourceId.padEnd(16)} last=${String(last)} parsed=${parsed} прошло=${diffMin} мин интервал=${interval}`,
  )
}

const db = getDb()
const rows = db
  .prepare(
    `SELECT source_id, started_at, finished_at, status FROM source_runs ORDER BY id DESC LIMIT 20`,
  )
  .all() as Array<{
  source_id: string
  started_at: string
  finished_at: string | null
  status: string
}>
console.log('последние строки source_runs:')
for (const row of rows) {
  console.log(
    `  ${row.started_at.slice(0, 16)} ${row.source_id.padEnd(16)} ${row.status.padEnd(8)} finish=${row.finished_at?.slice(0, 16) ?? '—'}`,
  )
}
console.log('\nсозрели:', dueSourceIds().join(', ') || 'никто')
