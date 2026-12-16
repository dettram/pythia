// Свежесть: правильные колонки.
import { getDb } from '../../../db.js'

const db = getDb()
for (const t of [
  'forecast_hours',
  'forecast_days',
  'hn_stories',
  'fx_rates',
  'sunspot_number',
  'wiki_pageviews',
  'oslo_station_status',
  'eurostat_values',
  'macro_values',
  'owid_values',
  'holiday_days',
]) {
  const cols = db.pragma(`table_info(${t})`) as Array<{ name: string }>
  const timeCol =
    cols.find((c) => /at$|date|time|from|published/.test(c.name))?.name ?? cols[2]?.name ?? 'id'
  try {
    const row = db.prepare(`SELECT MAX(${timeCol}) AS last FROM ${t}`).get() as {
      last: unknown
    }
    console.log(`${t.padEnd(22)} ${String(row.last ?? '—').slice(0, 24)}`)
  } catch {
    console.log(`${t.padEnd(22)} ошибка`)
  }
}
const runs = db
  .prepare(
    `SELECT source_id, started_at, status FROM source_runs ORDER BY started_at DESC LIMIT 16`,
  )
  .all() as Array<{ source_id: string; started_at: string; status: string }>
console.log('\nпоследние прогоны:')
for (const run of runs) {
  console.log(`  ${run.started_at.slice(0, 16)} ${run.source_id.padEnd(16)} ${run.status}`)
}
