import { describe, expect, it } from 'vitest'

import { buildOsloRows, hasStationStatusFeed } from './oslo.js'

/** Фикстура формы station_status.json (GBFS 2.3). */
const FIXTURE = {
  last_updated: 1796756160,
  ttl: 15,
  version: '2.3',
  data: {
    stations: [
      {
        station_id: '6026',
        is_installed: true,
        is_renting: true,
        is_returning: true,
        num_bikes_available: 33,
        num_docks_available: 0,
      },
      {
        station_id: '5431',
        is_installed: true,
        is_renting: false,
        is_returning: true,
        num_bikes_available: 0,
        num_docks_available: 21,
      },
      { station_id: '', num_bikes_available: 5, num_docks_available: 5 },
      { station_id: '7001', num_bikes_available: null, num_docks_available: undefined },
    ],
  },
}

describe('сбор снимка велопроката Осло', () => {
  it('buildOsloRows: один срез на все станции, нули хранятся, флаги 0/1', () => {
    const rows = buildOsloRows(FIXTURE, '2026-12-08T15:30:00Z')
    expect(rows).toHaveLength(3)
    expect(rows[0]).toEqual({
      stationId: '6026',
      observedAt: '2026-12-08T15:30:00Z',
      minute: '2026-12-08T15:30',
      bikes: 33,
      docksFree: 0,
      isRenting: 1,
      isReturning: 1,
    })
    expect(rows[1]).toEqual({
      stationId: '5431',
      observedAt: '2026-12-08T15:30:00Z',
      minute: '2026-12-08T15:30',
      bikes: 0,
      docksFree: 21,
      isRenting: 0,
      isReturning: 1,
    })
  })

  it('станции без идентификатора пропускаются, отсутствующие числа — null', () => {
    const rows = buildOsloRows(FIXTURE, '2026-12-08T15:30:00Z')
    expect(rows.find((row) => row.stationId === '7001')).toEqual({
      stationId: '7001',
      observedAt: '2026-12-08T15:30:00Z',
      minute: '2026-12-08T15:30',
      bikes: null,
      docksFree: null,
      isRenting: null,
      isReturning: null,
    })
  })

  it('пустой и без данных ответ — пустой список без падения', () => {
    expect(buildOsloRows({}, '2026-12-08T15:30:00Z')).toEqual([])
    expect(buildOsloRows({ data: {} }, '2026-12-08T15:30:00Z')).toEqual([])
  })

  it('в метаданных ленты есть файл статусов станций (включая вид 2.3 с языковыми ключами)', () => {
    expect(hasStationStatusFeed({ data: { feeds: [{ name: 'station_status', url: 'x' }] } })).toBe(
      true,
    )
    expect(
      hasStationStatusFeed({ data: { nb: { feeds: [{ name: 'station_status', url: 'x' }] } } }),
    ).toBe(true)
    expect(
      hasStationStatusFeed({ data: { nb: { feeds: [{ name: 'system_information', url: 'x' }] } } }),
    ).toBe(false)
    expect(hasStationStatusFeed({})).toBe(false)
  })
})
