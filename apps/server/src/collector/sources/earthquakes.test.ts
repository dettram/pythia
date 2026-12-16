import { describe, expect, it } from 'vitest'

import { buildQuakeRows, quakeWindows } from './earthquakes.js'

type QuakeFeature = Parameters<typeof buildQuakeRows>[0]['features'][number]

function feature(
  id: string,
  properties: Record<string, unknown> = {},
  geometry?: QuakeFeature['geometry'],
): QuakeFeature {
  return {
    id,
    properties: {
      mag: null,
      place: null,
      time: null,
      updated: null,
      tsunami: null,
      sig: null,
      url: null,
      ...properties,
    },
    geometry: geometry === undefined ? { coordinates: [0, 0, null] } : geometry,
  }
}

describe('сбор землетрясений', () => {
  it('buildQuakeRows: миллисекунды → ISO 8601, tsunami — флаг', () => {
    const rows = buildQuakeRows({
      features: [
        feature(
          'us6000ugpu',
          {
            mag: 4.7,
            place: '122 km NNE of Caluula, Somalia',
            time: 1796657000251,
            updated: 1796659254040,
            tsunami: 0,
            sig: 340,
            url: 'https://earthquake.usgs.gov/earthquakes/eventpage/us6000ugpu',
          },
          { coordinates: [43.6536, 11.6588, 10.287] },
        ),
      ],
    })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toEqual({
      id: 'us6000ugpu',
      mag: 4.7,
      place: '122 km NNE of Caluula, Somalia',
      time: new Date(1796657000251).toISOString(),
      updated: new Date(1796659254040).toISOString(),
      tsunami: false,
      sig: 340,
      url: 'https://earthquake.usgs.gov/earthquakes/eventpage/us6000ugpu',
      depth: 10.287,
      latitude: 11.6588,
      longitude: 43.6536,
    })
  })

  it('tsunami=1 → true; пустые свойства и координаты → null без падения', () => {
    const rows = buildQuakeRows({
      features: [feature('us7000', { tsunami: 1 }, null)],
    })
    expect(rows[0]).toEqual({
      id: 'us7000',
      mag: null,
      place: null,
      time: null,
      updated: null,
      tsunami: true,
      sig: null,
      url: null,
      depth: null,
      latitude: null,
      longitude: null,
    })
  })

  it('buildQuakeRows: долгота/широта/глубина читаются из GeoJSON-порядка [lon, lat, depth]', () => {
    const rows = buildQuakeRows({
      features: [feature('us8000', {}, { coordinates: [-155.5, 19.5] })],
    })
    expect(rows[0]?.longitude).toBe(-155.5)
    expect(rows[0]?.latitude).toBe(19.5)
    expect(rows[0]?.depth).toBeNull()
  })

  it('quakeWindows: 14 дней кусками по 7 → два окна, текущие сутки входят', () => {
    const now = new Date('2026-12-08T12:00:00.000Z')
    expect(quakeWindows(now, 14, 7)).toEqual([
      ['2026-11-25', '2026-12-02'],
      ['2026-12-02', '2026-12-09'],
    ])
  })

  it('quakeWindows: конец последнего окна — позже сегодняшней даты (USGS не включает день endtime)', () => {
    const now = new Date('2026-12-08T12:00:00.000Z')
    const windows = quakeWindows(now, 2, 7)
    expect(windows.at(-1)?.[1]).toBe('2026-12-09')
    expect('2026-12-09' > now.toISOString().slice(0, 10)).toBe(true)
  })

  it('quakeWindows: окно меньше куска не вылезает за завтра', () => {
    const now = new Date('2026-12-08T12:00:00.000Z')
    expect(quakeWindows(now, 3, 7)).toEqual([['2026-12-06', '2026-12-09']])
  })

  it('quakeWindows: нулевое окно → пустой список', () => {
    expect(quakeWindows(new Date('2026-12-08T12:00:00.000Z'), 0, 7)).toEqual([])
  })
})
