// Данные Евростата по США.
import { getDb } from '../../../db.js'
const db = getDb()
const rows = db
  .prepare(
    `SELECT series, geo, MAX(time) AS last FROM eurostat_values WHERE geo IN ('USA','TUR','JPN') GROUP BY series, geo ORDER BY geo, series`,
  )
  .all() as Array<{ series: string; geo: string; last: string }>
for (const row of rows) {
  console.log(`${row.geo} ${row.series} → ${row.last}`)
}
