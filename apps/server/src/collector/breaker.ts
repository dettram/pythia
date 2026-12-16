import { getDb } from '../db.js'

export type BreakerState = 'closed' | 'open' | 'half-open'

export interface BreakerSnapshot {
  sourceId: string
  state: BreakerState
  consecutiveFailures: number
  lastFailedAt: string | null
  nextProbeInMs: number | null
}

const FAILURE_THRESHOLD = Number(process.env.BREAKER_FAILURE_THRESHOLD ?? 3)
const COOLDOWN_MS = Number(process.env.BREAKER_COOLDOWN_SEC ?? 900) * 1000

interface RunRow {
  status: string
  started_at: string
}

/**
 * Размыкатель цепи на истории запусков из БД.
 *
 * closed — источник собирается как обычно; open — после порога отказов
 * подряд источнику даётся пауза (сбор пропускается); half-open — после
 * остывания — одна пробная попытка. Состояние хранится в source_runs,
 * поэтому переживает рестарты и одинаково для CLI, cron и collectNow.
 */
export function getBreakerSnapshot(sourceId: string): BreakerSnapshot {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT status, started_at FROM source_runs
       WHERE source_id = ? ORDER BY id DESC LIMIT 50`,
    )
    .all(sourceId) as RunRow[]

  let consecutiveFailures = 0
  let lastFailedAt: string | null = null
  for (const row of rows) {
    if (row.status === 'ok') {
      break
    }
    if (row.status === 'failed') {
      consecutiveFailures += 1
      if (lastFailedAt == null) {
        lastFailedAt = row.started_at
      }
    }
    // «skipped» и «running» историю отказов не меняют
  }

  if (consecutiveFailures < FAILURE_THRESHOLD || lastFailedAt == null) {
    return { sourceId, state: 'closed', consecutiveFailures, lastFailedAt, nextProbeInMs: null }
  }

  const failedAgeMs = Date.now() - new Date(lastFailedAt).getTime()
  if (failedAgeMs < COOLDOWN_MS) {
    return {
      sourceId,
      state: 'open',
      consecutiveFailures,
      lastFailedAt,
      nextProbeInMs: COOLDOWN_MS - failedAgeMs,
    }
  }
  return { sourceId, state: 'half-open', consecutiveFailures, lastFailedAt, nextProbeInMs: null }
}
