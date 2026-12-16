import { describe, expect, it } from 'vitest'
import { formatNumber } from './format'
import {
  buildCsv,
  buildJson,
  collectExportRows,
  csvCell,
  EXPORT_PAGE_LIMIT,
  EXPORT_ROW_LIMIT,
  exportFileName,
  exportedRowsText,
  stripTypename,
  type ExportPage,
} from './export'

describe('csvCell', () => {
  it('простое значение уходит как есть', () => {
    expect(csvCell('Минск')).toBe('Минск')
    expect(csvCell('9,5')).toBe('9,5')
    expect(csvCell('')).toBe('')
  })

  it('кавычки, разделитель и переводы строк — в кавычках, «"» удваивается', () => {
    expect(csvCell('сказал "привет"')).toBe('"сказал ""привет"""')
    expect(csvCell('a;b')).toBe('"a;b"')
    expect(csvCell('строка\r\nещё')).toBe('"строка\r\nещё"')
    expect(csvCell('"')).toBe('""""')
  })
})

describe('buildCsv', () => {
  const headers = ['Локация', 'Температура']

  it('метка BOM, разделитель «;» и строка заголовков', () => {
    const csv = buildCsv(headers, [['Минск', '9,5']])
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv).toContain('Локация;Температура')
    expect(csv).toContain('Минск;9,5')
    expect(csv.endsWith('\r\n')).toBe(true)
  })

  it('значение с разделителем не ломает колонки', () => {
    const csv = buildCsv(['Место', 'Очки'], [['a;b', '12']])
    expect(csv).toContain('"a;b";12')
  })
})

describe('exportFileName', () => {
  it('pythia-<источник>-<ГГГГ-ММ-ДД>.<формат>', () => {
    const now = new Date(2026, 11, 8, 14, 0)
    expect(exportFileName('hn', 'csv', now)).toBe('pythia-hn-2026-12-08.csv')
    expect(exportFileName('weather', 'json', now)).toBe('pythia-weather-2026-12-08.json')
  })
})

describe('stripTypename', () => {
  it('убирает __typename у себя и внутри вложенных значений', () => {
    const rows = [
      {
        __typename: 'QuakeEvent',
        id: 'us6000ugpu',
        place: 'Somalia',
        location: { __typename: 'WeatherLocation', name: 'minsk' },
      },
    ]
    expect(stripTypename(rows)).toEqual([
      { id: 'us6000ugpu', place: 'Somalia', location: { name: 'minsk' } },
    ])
  })

  it('числа, строки и null проходят без изменений', () => {
    expect(stripTypename([1, 'x', null, true])).toEqual([1, 'x', null, true])
  })
})

describe('buildJson', () => {
  it('исходные значения, фильтры и момент выгрузки — имена как в схеме', () => {
    const json = JSON.parse(
      buildJson({
        source: 'air',
        exportedAt: '2026-12-08T10:00:00.000Z',
        filter: { location: 'minsk' },
        order: 'OBSERVED_AT_DESC',
        total: 2,
        count: 2,
        truncated: false,
        items: [{ id: 'minsk:2026-12-07T10:00', pm25: 12.5, location: { name: 'minsk' } }],
      }),
    ) as Record<string, unknown>
    expect(json['source']).toBe('air')
    expect(json['exportedAt']).toBe('2026-12-08T10:00:00.000Z')
    expect(json['filter']).toEqual({ location: 'minsk' })
    expect(json['order']).toBe('OBSERVED_AT_DESC')
    expect(json['total']).toBe(2)
    expect(json['count']).toBe(2)
    expect(json['truncated']).toBe(false)
    expect(json['items']).toEqual([
      { id: 'minsk:2026-12-07T10:00', pm25: 12.5, location: { name: 'minsk' } },
    ])
  })
})

describe('collectExportRows', () => {
  /** Источник страниц: сдвиг + размер страницы, как у запроса списка. */
  function pageSource(items: string[], pageSize: number) {
    let calls = 0
    const fetchPage = async (offset: number): Promise<ExportPage<string>> => {
      calls += 1
      const slice = items.slice(offset, offset + pageSize)
      return {
        items: slice,
        total: items.length,
        hasMore: offset + pageSize < items.length,
      }
    }
    return {
      fetchPage,
      calls: () => calls,
    }
  }

  it('собирает все страницы текущего списка', async () => {
    const source = pageSource(['a', 'b', 'c', 'd', 'e'], 2)
    const result = await collectExportRows(source.fetchPage)
    expect(result.rows).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(result.total).toBe(5)
    expect(result.truncated).toBe(false)
    expect(source.calls()).toBe(3)
  })

  it('предел EXPORT_ROW_LIMIT: в файле первые 5000, отметка об усечении', async () => {
    expect(EXPORT_ROW_LIMIT).toBe(5000)
    expect(EXPORT_PAGE_LIMIT).toBe(500)
    const items = Array.from({ length: EXPORT_ROW_LIMIT + 200 }, (_, index) => `row-${index}`)
    const source = pageSource(items, EXPORT_PAGE_LIMIT)
    const result = await collectExportRows(source.fetchPage)
    expect(result.rows.length).toBe(EXPORT_ROW_LIMIT)
    expect(result.rows[0]).toBe('row-0')
    expect(result.truncated).toBe(true)
  })

  it('ровно на пределе — без отметки об усечении', async () => {
    const items = Array.from({ length: EXPORT_ROW_LIMIT }, (_, index) => `row-${index}`)
    const source = pageSource(items, EXPORT_PAGE_LIMIT)
    const result = await collectExportRows(source.fetchPage)
    expect(result.rows.length).toBe(EXPORT_ROW_LIMIT)
    expect(result.truncated).toBe(false)
  })

  it('пустая страница останавливает сбор — вечного цикла нет', async () => {
    const fetchPage = async (): Promise<ExportPage<string>> => ({
      items: [],
      total: 120,
      hasMore: true,
    })
    const result = await collectExportRows(fetchPage)
    expect(result.rows).toEqual([])
    expect(result.truncated).toBe(true)
  })
})

describe('exportedRowsText', () => {
  it('тихая подпись после выгрузки, с падежом', () => {
    expect(exportedRowsText(1, 1)).toBe('Выгружена 1 строка')
    expect(exportedRowsText(21, 21)).toBe('Выгружена 21 строка')
    expect(exportedRowsText(3, 3)).toBe('Выгружено 3 строки')
    expect(exportedRowsText(120, 120)).toBe('Выгружено 120 строк')
  })

  it('сработал предел — подпись говорит, сколько строк всего', () => {
    expect(exportedRowsText(5000, 12345)).toBe(
      `Выгружено ${formatNumber(5000)} строк из ${formatNumber(12345)}`,
    )
  })
})
