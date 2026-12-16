import { describe, expect, it } from 'vitest'

import {
  buildHolidayRows,
  holidayYears,
  NAGER_ISO2_TO_ISO3,
  planHolidayFetches,
  type NagerHoliday,
} from './holidays.js'

describe('сбор праздников Nager.Date', () => {
  it('buildHolidayRows: дата, английское и локальное название, типы JSON-строкой', () => {
    const rows = buildHolidayRows('POL', [
      {
        date: '2026-01-01',
        localName: 'Nowy Rok',
        name: "New Year's Day",
        countryCode: 'PL',
        types: ['Public'],
      },
    ])
    expect(rows).toEqual([
      {
        countryCode: 'POL',
        date: '2026-01-01',
        name: "New Year's Day",
        localName: 'Nowy Rok',
        types: JSON.stringify(['Public']),
      },
    ])
  })

  it('строки без даты и без названия не хранятся, региональные и памятные даты пропускаются', () => {
    const rows = buildHolidayRows('BLR', [
      { date: '', localName: 'Новы год', name: "New Year's Day", countryCode: 'BY' },
      { date: '2026-01-01', localName: null, name: '', countryCode: 'BY' },
      {
        date: '2026-02-16',
        localName: 'Family Day',
        name: 'Family Day',
        countryCode: 'CA',
        counties: ['AB', 'BC', 'ON'],
      },
      {
        date: '2026-10-05',
        localName: 'Skolotāju diena',
        name: "Teachers' Day",
        countryCode: 'LV',
        types: ['Observance'],
      },
      {
        date: '2026-01-07',
        localName: null,
        name: 'Christmas Day (Orthodox)',
        countryCode: 'BY',
        types: ['Public'],
      },
    ] as NagerHoliday[])
    expect(rows).toEqual([
      {
        countryCode: 'BLR',
        date: '2026-01-07',
        name: 'Christmas Day (Orthodox)',
        localName: null,
        types: JSON.stringify(['Public']),
      },
    ])
  })

  it('пустой ответ API — пустой список без падения', () => {
    expect(buildHolidayRows('POL', [])).toEqual([])
  })

  it('словарь ISO 2 → ISO 3: ключевые для нас страны на месте', () => {
    expect(NAGER_ISO2_TO_ISO3['BY']).toBe('BLR')
    expect(NAGER_ISO2_TO_ISO3['PL']).toBe('POL')
    expect(NAGER_ISO2_TO_ISO3['LT']).toBe('LTU')
    expect(NAGER_ISO2_TO_ISO3['LV']).toBe('LVA')
    expect(NAGER_ISO2_TO_ISO3['EE']).toBe('EST')
    expect(NAGER_ISO2_TO_ISO3['UA']).toBe('UKR')
    expect(NAGER_ISO2_TO_ISO3['RU']).toBe('RUS')
    expect(NAGER_ISO2_TO_ISO3['DE']).toBe('DEU')
    expect(NAGER_ISO2_TO_ISO3['CZ']).toBe('CZE')
    expect(NAGER_ISO2_TO_ISO3['GR']).toBe('GRC')
  })

  it('окно лет: с 2020 по следующий после текущего год включительно', () => {
    expect(holidayYears(new Date('2026-12-08T12:00:00Z'))).toEqual([
      2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027,
    ])
    expect(holidayYears(new Date('2027-01-01T00:30:00Z'))).toEqual([
      2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027, 2028,
    ])
  })

  it('план запросов: без маркера — всегда, текущий год — всегда', () => {
    const plan = planHolidayFetches({
      countries: ['POL', 'BLR'],
      years: [2020, 2026, 2027],
      markers: { 'POL:2020': '2026-12-07T00:00:00Z', 'BLR:2027': '2026-12-07T00:00:00Z' },
      emptyPairs: new Set(['BLR:2027']),
      currentYear: 2026,
    })
    // POL:2020 собран с записями — не перекачивается; POL:2026 текущий — всегда;
    // POL:2027 без маркера — всегда; BLR:2027 пустой будущий — ждём публикации;
    // BLR:2020 и BLR:2026 без маркеров — всегда.
    expect(plan).toEqual([
      { countryCode: 'POL', year: 2026 },
      { countryCode: 'POL', year: 2027 },
      { countryCode: 'BLR', year: 2020 },
      { countryCode: 'BLR', year: 2026 },
      { countryCode: 'BLR', year: 2027 },
    ])
  })

  it('план запросов: пустой исторический год больше не перекачивается', () => {
    const plan = planHolidayFetches({
      countries: ['POL'],
      years: [2020, 2026, 2027],
      markers: { 'POL:2020': '2026-12-07T00:00:00Z' },
      emptyPairs: new Set(['POL:2020', 'POL:2027']),
      currentYear: 2026,
    })
    // 2020 пуст и уже в прошлом — календари прошлого не появляются;
    // 2027 пустой будущий — ждём публикации; 2026 — текущий.
    expect(plan).toEqual([
      { countryCode: 'POL', year: 2026 },
      { countryCode: 'POL', year: 2027 },
    ])
  })
})
