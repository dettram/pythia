import { describe, expect, it } from 'vitest'

import { isDue, parseDueFlag, pickWindowMode, planTick, selectDue } from './cadence.js'

const MIN = 60_000
const DAY = 86_400_000

/** Два источника: «a» чаще (15 минут), «b» реже (час) — как землетрясения и воздух. */
const cadences = [
  { sourceId: 'a', intervalMs: 15 * MIN },
  { sourceId: 'b', intervalMs: 60 * MIN },
]

describe('isDue — созрел ли источник', () => {
  it('запусков не было — созрел сразу', () => {
    expect(isDue(null, 15 * MIN, 1_000)).toBe(true)
  })

  it('прошло ровно интервал — созрел («не меньше интервала»)', () => {
    expect(isDue(0, 15 * MIN, 15 * MIN)).toBe(true)
  })

  it('прошло меньше интервала — не созрел', () => {
    expect(isDue(0, 15 * MIN, 15 * MIN - 1)).toBe(false)
  })

  it('давний запуск — созрел', () => {
    expect(isDue(1_000, 60 * MIN, 1_000 + 10 * DAY)).toBe(true)
  })

  it('статус запуска не важен: скип тоже отсрочивает следующий запуск', () => {
    // время окончания берётся из последней строки source_runs любого статуса
    expect(isDue(0, 15 * MIN, 14 * MIN)).toBe(false)
  })
})

describe('selectDue — кто созрел', () => {
  it('отбирает только созревших и держит порядок списка', () => {
    const now = 10_000 * MIN
    const due = selectDue(cadences, { a: now - 16 * MIN, b: now - 30 * MIN }, now)
    expect(due.map((cadence) => cadence.sourceId)).toEqual(['a'])
  })

  it('без истории все созрели, порядок постоянный', () => {
    expect(selectDue(cadences, {}, 0).map((cadence) => cadence.sourceId)).toEqual(['a', 'b'])
  })

  it('никто не созрел — пустой список', () => {
    const now = 10 * MIN
    expect(selectDue(cadences, { a: now, b: now - 30 * MIN }, now)).toEqual([])
  })
})

describe('planTick — решение тика', () => {
  const base = { cadences, lastRunEndMs: {}, nowMs: 0 }

  it('идёт сбор — тик пропускается, даже если все созрели', () => {
    expect(planTick({ ...base, collecting: true })).toEqual({
      action: 'skip',
      reason: 'collecting',
    })
  })

  it('никто не созрел — простой', () => {
    const now = 10 * MIN
    const plan = planTick({
      ...base,
      collecting: false,
      nowMs: now,
      lastRunEndMs: { a: now, b: now },
    })
    expect(plan).toEqual({ action: 'idle' })
  })

  it('созревшие возвращаются списком в порядке источников', () => {
    const now = 20 * MIN
    const plan = planTick({
      ...base,
      collecting: false,
      nowMs: now,
      lastRunEndMs: { a: now - 15 * MIN, b: now - 5 * MIN },
    })
    expect(plan).toEqual({ action: 'collect', due: [{ sourceId: 'a', intervalMs: 15 * MIN }] })
  })
})

describe('pickWindowMode — полное окно или свежее', () => {
  const now = 100 * DAY

  it('пустая таблица — полное окно', () => {
    expect(pickWindowMode({ tableEmpty: true, lastRunEndMs: now - MIN, nowMs: now })).toBe('full')
  })

  it('запусков не было — полное окно', () => {
    expect(pickWindowMode({ tableEmpty: false, lastRunEndMs: null, nowMs: now })).toBe('full')
  })

  it('последний запуск старше 7 суток — полное окно', () => {
    expect(pickWindowMode({ tableEmpty: false, lastRunEndMs: now - 8 * DAY, nowMs: now })).toBe(
      'full',
    )
  })

  it('обычный прогон: недавний запуск — свежее окно', () => {
    expect(pickWindowMode({ tableEmpty: false, lastRunEndMs: now - 2 * DAY, nowMs: now })).toBe(
      'fresh',
    )
  })

  it('граница: ровно 7 суток — ещё свежее («старше» — строго больше)', () => {
    expect(pickWindowMode({ tableEmpty: false, lastRunEndMs: now - 7 * DAY, nowMs: now })).toBe(
      'fresh',
    )
  })

  it('свой порог (fullWindowAfterMs) перекрывает недельный', () => {
    expect(
      pickWindowMode({
        tableEmpty: false,
        lastRunEndMs: now - 2 * DAY,
        nowMs: now,
        fullWindowAfterMs: DAY,
      }),
    ).toBe('full')
  })
})

describe('parseDueFlag — флаг «только созревшие»', () => {
  it('--due включает режим', () => {
    expect(parseDueFlag(['--due'])).toBe(true)
  })

  it('без флага — полный сбор', () => {
    expect(parseDueFlag([])).toBe(false)
  })

  it('похожие флаги не включают', () => {
    expect(parseDueFlag(['--all', '-d', 'due'])).toBe(false)
  })

  it('флаг среди прочих аргументов', () => {
    expect(parseDueFlag(['node', 'cli.ts', '--due'])).toBe(true)
  })
})
