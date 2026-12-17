import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { BiSourceError, openBiSource, parseCsv, quoteIdent } from './connectors.js'
import type { BiSourceDefinition } from './types.js'

let dir = ''

const COLUMNS = {
  date: 'date',
  region: 'text',
  revenue: 'real',
  orders: 'integer',
} as const

const DATA_ROWS: Array<[string, string, number, number]> = [
  ['2026-12-01', 'north', 100.5, 2],
  ['2026-12-02', 'south', 250, 3],
  ['2026-12-15T09:30:00Z', 'north', 50.25, 1],
  ['2026-12-15T18:00:00Z', 'south', 10, 0],
]

function definition(
  kind: 'csv' | 'sqlite' | 'rest',
  patch: Partial<BiSourceDefinition> = {},
): BiSourceDefinition {
  return {
    id: 'sales',
    label: 'Продажи',
    kind,
    path: kind === 'csv' ? 'sales.csv' : 'sales.sqlite',
    table: 'sales',
    timeColumn: 'date',
    columns: { ...COLUMNS },
    ...patch,
  }
}

function csvEscape(value: string | number): string {
  const text = String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'pythia-bi-connectors-'))

  const csvLines = [
    'date,region,revenue,orders',
    ...DATA_ROWS.map((row) => row.map((cell) => csvEscape(cell)).join(',')),
  ]
  writeFileSync(join(dir, 'sales.csv'), csvLines.join('\n') + '\n', 'utf8')

  const db = new Database(join(dir, 'sales.sqlite'))
  db.exec(`
    CREATE TABLE "sales" (
      "date" TEXT NOT NULL,
      "region" TEXT NOT NULL,
      "revenue" REAL NOT NULL,
      "orders" INTEGER NOT NULL,
      "secret" TEXT
    );
  `)
  const insert = db.prepare(
    'INSERT INTO "sales" ("date", "region", "revenue", "orders", "secret") VALUES (?, ?, ?, ?, ?)',
  )
  for (const row of DATA_ROWS) {
    insert.run(row[0], row[1], row[2], row[3], 'скрыто')
  }
  db.close()
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('quoteIdent', () => {
  it('оборачивает идентификатор в кавычки и удваивает внутренние кавычки', () => {
    expect(quoteIdent('region')).toBe('"region"')
    expect(quoteIdent('a"b')).toBe('"a""b"')
    expect(quoteIdent('с пробелом')).toBe('"с пробелом"')
  })
})

describe.each(['csv', 'sqlite'] as const)('коннектор %s', (kind) => {
  it('отдаёт одинаковые SUM/COUNT и границы дат', () => {
    const csvHandle = openBiSource(definition('csv'), { baseDir: dir })
    const sqliteHandle = openBiSource(definition('sqlite'), { baseDir: dir })
    try {
      const sql =
        'SELECT COUNT(*) AS cnt, SUM("revenue") AS total, SUM("orders") AS orders FROM "sales"'
      const csvTotals = csvHandle.all<{ cnt: number; total: number; orders: number }>(sql, [])
      const sqliteTotals = sqliteHandle.all<{ cnt: number; total: number; orders: number }>(sql, [])
      expect(csvTotals).toEqual(sqliteTotals)
      expect(csvTotals).toEqual([{ cnt: 4, total: 410.75, orders: 6 }])

      expect(csvHandle.bounds()).toEqual({ min: '2026-12-01', max: '2026-12-15' })
      expect(sqliteHandle.bounds()).toEqual({ min: '2026-12-01', max: '2026-12-15' })
      // Повторный вызов bounds отдаёт кэш.
      expect(sqliteHandle.bounds()).toEqual({ min: '2026-12-01', max: '2026-12-15' })
    } finally {
      csvHandle.close()
      sqliteHandle.close()
    }
  })

  it('фильтрует по bind-параметрам и не подменяет значения текстом', () => {
    const handle = openBiSource(definition(kind), { baseDir: dir })
    try {
      const sql = 'SELECT SUM("revenue") AS total FROM "sales" WHERE "region" = ? AND "date" >= ?'
      const row = handle.get<{ total: number }>(sql, ['north', '2026-12-01'])
      expect(row?.total).toBe(150.75)

      const list = handle.all<{ region: string }>(
        'SELECT DISTINCT "region" AS region FROM "sales" WHERE "region" = ? ORDER BY "region"',
        ['south'],
      )
      expect(list).toEqual([{ region: 'south' }])

      // Попытка инъекции через значение параметра остаётся строкой и ничего не находит.
      const injected = handle.all('SELECT COUNT(*) AS cnt FROM "sales" WHERE "region" = ?', [
        "north' OR 1=1 --",
      ])
      expect(injected).toEqual([{ cnt: 0 }])
    } finally {
      handle.close()
    }
  })

  it('отклоняет запись через handle (только чтение)', () => {
    const handle = openBiSource(definition(kind), { baseDir: dir })
    try {
      let insertError: unknown
      try {
        handle.all(
          'INSERT INTO "sales" ("date", "region", "revenue", "orders") VALUES (?, ?, ?, ?)',
          ['2026-12-20', 'north', 1, 1],
        )
      } catch (error) {
        insertError = error
      }
      expect(insertError).toBeInstanceOf(BiSourceError)
      expect((insertError as BiSourceError).code).toBe('READ_ONLY')
      expect((insertError as BiSourceError).message).not.toContain(dir)

      let deleteError: unknown
      try {
        handle.get('DELETE FROM "sales" WHERE 1 = 1', [])
      } catch (error) {
        deleteError = error
      }
      expect(deleteError).toBeInstanceOf(BiSourceError)
      expect((deleteError as BiSourceError).code).toBe('READ_ONLY')

      // Данные не изменились.
      const rows = handle.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM "sales"', [])
      expect(rows?.cnt).toBe(4)
    } finally {
      handle.close()
    }
  })

  it('после close() запросы отклоняются', () => {
    const handle = openBiSource(definition(kind), { baseDir: dir })
    handle.close()
    handle.close()
    let error: unknown
    try {
      handle.all('SELECT 1 AS one', [])
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(BiSourceError)
    expect((error as BiSourceError).code).toBe('SOURCE_CLOSED')
  })

  it('отсутствующий файл источника — BiSourceError без пути', () => {
    const def = definition(kind, { path: kind === 'csv' ? 'missing.csv' : 'missing.sqlite' })
    let error: unknown
    try {
      openBiSource(def, { baseDir: dir })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(BiSourceError)
    expect((error as BiSourceError).code).toBe('SOURCE_UNAVAILABLE')
    expect((error as BiSourceError).message).toBe('Файл источника недоступен')
    expect((error as BiSourceError).message).not.toContain(dir)
    expect((error as BiSourceError).message).not.toContain('missing')
  })

  it('недостающая колонка из реестра — ошибка схемы', () => {
    const def = definition(kind, {
      columns: { ...COLUMNS, missing: 'text' },
    })
    let error: unknown
    try {
      openBiSource(def, { baseDir: dir })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(BiSourceError)
    expect((error as BiSourceError).code).toBe('SCHEMA_MISMATCH')
    expect((error as BiSourceError).message).toContain('missing')
    expect((error as BiSourceError).message).not.toContain(dir)
  })
})

describe('SQLite-источник', () => {
  it('отсутствующая таблица — BiSourceError', () => {
    let error: unknown
    try {
      openBiSource(definition('sqlite', { table: 'no_such_table' }), { baseDir: dir })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(BiSourceError)
    expect((error as BiSourceError).code).toBe('SCHEMA_MISMATCH')
    expect((error as BiSourceError).message).toContain('no_such_table')
    expect((error as BiSourceError).message).not.toContain(dir)
  })

  it('файл не является базой SQLite — BiSourceError без пути', () => {
    const path = join(dir, 'broken.sqlite')
    writeFileSync(path, 'это не база данных', 'utf8')
    let error: unknown
    try {
      openBiSource(definition('sqlite', { path: 'broken.sqlite' }), { baseDir: dir })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(BiSourceError)
    expect((error as BiSourceError).code).toBe('SOURCE_UNAVAILABLE')
    expect((error as BiSourceError).message).not.toContain(dir)
  })

  it('абсолютный путь принимается как есть', () => {
    const absolute = join(dir, 'sales.sqlite')
    const handle = openBiSource(definition('sqlite', { path: absolute }), {
      baseDir: join(dir, 'нет-такого-каталога'),
    })
    try {
      expect(handle.bounds()).toEqual({ min: '2026-12-01', max: '2026-12-15' })
    } finally {
      handle.close()
    }
  })

  it('пустая таблица: bounds() возвращает null', () => {
    const path = join(dir, 'empty.sqlite')
    const db = new Database(path)
    db.exec('CREATE TABLE "sales" ("date" TEXT, "region" TEXT, "revenue" REAL, "orders" INTEGER)')
    db.close()
    const handle = openBiSource(definition('sqlite', { path: 'empty.sqlite' }), { baseDir: dir })
    try {
      expect(handle.bounds()).toBeNull()
      expect(handle.all('SELECT COUNT(*) AS cnt FROM "sales"', [])).toEqual([{ cnt: 0 }])
    } finally {
      handle.close()
    }
  })

  it('неподдерживаемый тип источника — BiSourceError', () => {
    const def = { ...definition('csv'), kind: 'postgres' } as unknown as BiSourceDefinition
    let error: unknown
    try {
      openBiSource(def, { baseDir: dir })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(BiSourceError)
    expect((error as BiSourceError).code).toBe('UNSUPPORTED_KIND')
  })
})

describe('REST-источник (локальный кэш SQLite)', () => {
  it('отсутствующий кэш — BiSourceError с подсказкой о синхронизации и без пути', () => {
    const def = definition('rest', { path: 'missing-rest-cache.sqlite' })
    let error: unknown
    try {
      openBiSource(def, { baseDir: dir })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(BiSourceError)
    expect((error as BiSourceError).code).toBe('SOURCE_UNAVAILABLE')
    expect((error as BiSourceError).message).toBe(
      'Кэш REST-источника не найден — выполните синхронизацию (bi:sync)',
    )
    expect((error as BiSourceError).message).not.toContain(dir)
    expect((error as BiSourceError).message).not.toContain('missing')
  })

  it('читает существующий кэш SQLite как обычный источник (только чтение)', () => {
    const handle = openBiSource(definition('rest', { path: 'sales.sqlite' }), { baseDir: dir })
    try {
      expect(handle.bounds()).toEqual({ min: '2026-12-01', max: '2026-12-15' })
      expect(handle.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM "sales"', [])?.cnt).toBe(4)
    } finally {
      handle.close()
    }
  })
})

describe('CSV-источник', () => {
  it('разбирает кавычки, запятые, удвоенные кавычки, CRLF, BOM и пустые строки', () => {
    const content =
      '\uFEFFdate,region,revenue,orders\r\n' +
      '2026-12-01,"Юг, север",10.5,1\r\n' +
      '2026-12-02,"ООО ""Ромашка""",20,2\r\n' +
      '2026-12-03,"две\r\nстроки",5,\r\n' +
      '\r\n'
    writeFileSync(join(dir, 'quoted.csv'), content, 'utf8')

    const handle = openBiSource(definition('csv', { path: 'quoted.csv' }), { baseDir: dir })
    try {
      const rows = handle.all<{
        date: string
        region: string
        revenue: number
        orders: number | null
      }>('SELECT "date", "region", "revenue", "orders" FROM "sales" ORDER BY "date"', [])
      expect(rows).toEqual([
        { date: '2026-12-01', region: 'Юг, север', revenue: 10.5, orders: 1 },
        { date: '2026-12-02', region: 'ООО "Ромашка"', revenue: 20, orders: 2 },
        { date: '2026-12-03', region: 'две\r\nстроки', revenue: 5, orders: null },
      ])
      const totals = handle.get<{ cnt: number; total: number }>(
        'SELECT COUNT(*) AS cnt, SUM("revenue") AS total FROM "sales"',
        [],
      )
      expect(totals).toEqual({ cnt: 3, total: 35.5 })
      expect(handle.bounds()).toEqual({ min: '2026-12-01', max: '2026-12-03' })
    } finally {
      handle.close()
    }
  })

  it('отклоняет неизвестные колонки CSV', () => {
    writeFileSync(
      join(dir, 'extra.csv'),
      'date,region,revenue,orders,extra\n2026-12-01,north,1,1,x\n',
      'utf8',
    )
    let error: unknown
    try {
      openBiSource(definition('csv', { path: 'extra.csv' }), { baseDir: dir })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(BiSourceError)
    expect((error as BiSourceError).code).toBe('SCHEMA_MISMATCH')
    expect((error as BiSourceError).message).toContain('extra')
  })

  it('ошибка разбора числа указывает номер строки', () => {
    writeFileSync(
      join(dir, 'bad-number.csv'),
      'date,region,revenue,orders\n2026-12-01,north,10.5,1\n2026-12-02,south,20,abc\n',
      'utf8',
    )
    let error: unknown
    try {
      openBiSource(definition('csv', { path: 'bad-number.csv' }), { baseDir: dir })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(BiSourceError)
    expect((error as BiSourceError).code).toBe('CSV_PARSE_ERROR')
    expect((error as BiSourceError).message).toContain('строке 3')
    expect((error as BiSourceError).message).toContain('orders')
    expect((error as BiSourceError).message).not.toContain(dir)
  })

  it('неверное число колонок в строке — BiSourceError с номером строки', () => {
    writeFileSync(
      join(dir, 'ragged.csv'),
      'date,region,revenue,orders\n2026-12-01,north,10.5\n',
      'utf8',
    )
    let error: unknown
    try {
      openBiSource(definition('csv', { path: 'ragged.csv' }), { baseDir: dir })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(BiSourceError)
    expect((error as BiSourceError).code).toBe('CSV_PARSE_ERROR')
    expect((error as BiSourceError).message).toContain('строке 2')
  })

  it('пустой CSV — BiSourceError', () => {
    writeFileSync(join(dir, 'empty.csv'), '\r\n\r\n', 'utf8')
    let error: unknown
    try {
      openBiSource(definition('csv', { path: 'empty.csv' }), { baseDir: dir })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(BiSourceError)
    expect((error as BiSourceError).code).toBe('CSV_PARSE_ERROR')
  })

  it('parseCsv: незакрытая кавычка — ошибка разбора', () => {
    expect(() => parseCsv('a,b\n"x,1\n')).toThrowError(BiSourceError)
    try {
      parseCsv('a,b\n"x,1\n')
    } catch (error) {
      expect((error as BiSourceError).code).toBe('CSV_PARSE_ERROR')
      expect((error as BiSourceError).message).toContain('строке 2')
    }
  })
})
