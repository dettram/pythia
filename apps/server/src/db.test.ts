import { describe, expect, it } from 'vitest'

import { isStalledRun, RUN_STALL_MS, toStatus, toSourceRun } from './db.js'

const NOW = Date.parse('2026-12-08T00:00:00.000Z')

function run(
  status: string,
  startedAt: string,
): { started_at: string; finished_at: null; status: string } {
  return { started_at: startedAt, finished_at: null, status }
}

describe('статус зависшего запуска (пункт 9)', () => {
  it('running старше 30 минут — сбой (FAILED)', () => {
    const started = new Date(NOW - RUN_STALL_MS - 60_000).toISOString()
    expect(toStatus(run('running', started), NOW)).toBe('FAILED')
  })

  it('свежий running — идёт сбор (RUNNING)', () => {
    const started = new Date(NOW - 60_000).toISOString()
    expect(toStatus(run('running', started), NOW)).toBe('RUNNING')
  })

  it('isStalledRun: порог 30 минут, кривая дата — не зависший', () => {
    expect(isStalledRun(new Date(NOW - 31 * 60_000).toISOString(), NOW)).toBe(true)
    expect(isStalledRun(new Date(NOW - 29 * 60_000).toISOString(), NOW)).toBe(false)
    expect(isStalledRun('не дата', NOW)).toBe(false)
  })

  it('финализированные статусы мапятся как раньше', () => {
    const started = new Date(NOW - 60_000).toISOString()
    expect(toStatus(undefined, NOW)).toBe('NEVER')
    expect(toStatus(run('ok', started), NOW)).toBe('OK')
    expect(toStatus(run('failed', started), NOW)).toBe('FAILED')
    expect(toStatus(run('skipped', started), NOW)).toBe('SKIPPED')
  })
})

describe('строка журнала сборов', () => {
  it('toSourceRun: длительность считается из дат начала и финала', () => {
    const mapped = toSourceRun({
      id: 109,
      source_id: 'src-fx',
      started_at: '2026-12-08T07:25:28.920Z',
      finished_at: '2026-12-08T07:25:29.684Z',
      status: 'ok',
      inserted: 22291,
      updated: 0,
      error: null,
    })
    expect(mapped.sourceId).toBe('src-fx')
    expect(mapped.durationMs).toBe(764)
    expect(mapped.status).toBe('OK')
    expect(mapped.error).toBeNull()
  })

  it('toSourceRun: без финала длительности нет, зависший считается сбоем', () => {
    const started = new Date(NOW - RUN_STALL_MS - 60_000).toISOString()
    const mapped = toSourceRun({
      id: 110,
      source_id: 'src-hn',
      started_at: started,
      finished_at: null,
      status: 'running',
      inserted: 0,
      updated: 0,
      error: null,
    })
    expect(mapped.durationMs).toBeNull()
    expect(mapped.status).toBe('FAILED')
  })

  it('toSourceRun: кривые даты не дают длительности', () => {
    const mapped = toSourceRun({
      id: 111,
      source_id: 'src-wiki',
      started_at: 'не дата',
      finished_at: 'тоже не дата',
      status: 'ok',
      inserted: 0,
      updated: 0,
      error: null,
    })
    expect(mapped.durationMs).toBeNull()
  })
})
