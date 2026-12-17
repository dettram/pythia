import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createServer, type Server, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { BiSourceError, openBiSource } from './connectors.js'
import { RestSourceError, materializeRestSource, type RestSourceErrorCode } from './rest.js'
import type { BiSourceDefinition } from './types.js'

const DEFAULT_ROWS = [
  { date: '2026-12-01', region: 'north', revenue: 100.5, orders: 2 },
  { date: '2026-12-02', region: 'south', revenue: 250, orders: 3 },
  { date: '2026-12-15T09:30:00Z', region: 'north', revenue: 50.25, orders: 1 },
]

const COLUMNS = {
  date: 'date',
  region: 'text',
  revenue: 'real',
  orders: 'integer',
} as const

let server: Server
let baseUrl = ''
let dir = ''
const requests: Array<{ method: string | undefined; accept: string | undefined }> = []

const JSON_ROUTES = new Map<string, unknown>([
  ['/array', DEFAULT_ROWS],
  ['/v2', [{ date: '2026-12-20', region: 'west', revenue: 7.5, orders: 1 }]],
  ['/nested', { data: { results: DEFAULT_ROWS.slice(0, 2) } }],
  [
    '/mapped',
    DEFAULT_ROWS.map((row) => ({
      ts: row.date,
      reg: row.region,
      amount: row.revenue,
      cnt: row.orders,
    })),
  ],
  ['/empty', []],
  ['/nulls', [{ date: '2026-12-03', region: null }]],
  ['/not-array', { ok: true }],
  ['/bad-data-path', { data: { results: 'nope' } }],
  ['/bad-integer', [{ ...DEFAULT_ROWS[0]!, orders: 1.5 }]],
  ['/bad-real', [{ ...DEFAULT_ROWS[0]!, revenue: 'abc' }]],
  ['/no-time', [{ region: 'north', revenue: 1, orders: 1 }]],
  ['/empty-time', [{ ...DEFAULT_ROWS[0]!, date: '  ' }]],
  ['/not-object', [DEFAULT_ROWS[0], 'oops']],
])

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

function restDefinition(patch: Partial<BiSourceDefinition> = {}): BiSourceDefinition {
  return {
    id: 'sales_rest',
    label: 'Продажи (REST)',
    kind: 'rest',
    path: 'cache/sales.sqlite',
    url: `${baseUrl}/array`,
    table: 'sales',
    timeColumn: 'date',
    columns: { ...COLUMNS },
    ...patch,
  }
}

async function expectRestError(
  promise: Promise<unknown>,
  code: RestSourceErrorCode,
): Promise<RestSourceError> {
  let caught: unknown
  try {
    await promise
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(RestSourceError)
  const error = caught as RestSourceError
  expect(error.code).toBe(code)
  return error
}

beforeAll(async () => {
  server = createServer((req, res) => {
    requests.push({ method: req.method, accept: req.headers.accept })
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
    if (pathname === '/error') {
      res.writeHead(500, { 'content-type': 'text/plain' })
      res.end('boom')
      return
    }
    if (pathname === '/bad-json') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{not json')
      return
    }
    if (JSON_ROUTES.has(pathname)) {
      sendJson(res, 200, JSON_ROUTES.get(pathname))
      return
    }
    res.writeHead(404, { 'content-type': 'text/plain' })
    res.end('not found')
  })
  await new Promise<void>((resolvePromise, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolvePromise())
  })
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('Не удалось определить адрес тестового HTTP-сервера')
  }
  baseUrl = `http://127.0.0.1:${address.port}`
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise<void>((resolvePromise) => server.close(() => resolvePromise()))
})

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pythia-bi-rest-'))
  requests.length = 0
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('materializeRestSource + openBiSource(rest)', () => {
  it('материализует массив JSON в кэш SQLite, читается через openBiSource только на чтение', async () => {
    const def = restDefinition()
    const result = await materializeRestSource(def, { baseDir: dir, nowMs: 1_700_000_000_000 })

    expect(result).toEqual({
      rows: 3,
      cachePath: resolve(dir, 'cache', 'sales.sqlite'),
    })
    expect(requests[0]).toEqual({ method: 'GET', accept: 'application/json' })
    expect(existsSync(result.cachePath)).toBe(true)
    // В каталоге кэша не осталось временных файлов и журналов SQLite.
    expect(readdirSync(join(dir, 'cache'))).toEqual(['sales.sqlite'])

    const handle = openBiSource(def, { baseDir: dir })
    try {
      const totals = handle.get<{ cnt: number; total: number; orders: number }>(
        'SELECT COUNT(*) AS cnt, SUM("revenue") AS total, SUM("orders") AS orders FROM "sales"',
        [],
      )
      expect(totals).toEqual({ cnt: 3, total: 400.75, orders: 6 })
      expect(handle.bounds()).toEqual({ min: '2026-12-01', max: '2026-12-15' })
      // Повторный вызов bounds отдаёт кэш.
      expect(handle.bounds()).toEqual({ min: '2026-12-01', max: '2026-12-15' })

      let insertError: unknown
      try {
        handle.all(
          'INSERT INTO "sales" ("date", "region", "revenue", "orders") VALUES (?, ?, ?, ?)',
          ['2026-12-21', 'north', 1, 1],
        )
      } catch (error) {
        insertError = error
      }
      expect(insertError).toBeInstanceOf(BiSourceError)
      expect((insertError as BiSourceError).code).toBe('READ_ONLY')
      expect(handle.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM "sales"', [])?.cnt).toBe(3)
    } finally {
      handle.close()
    }
  })

  it('абсолютный путь кэша используется как есть', async () => {
    const absolutePath = join(dir, 'abs-cache', 'rest.sqlite')
    const def = restDefinition({ path: absolutePath })
    const result = await materializeRestSource(def, {
      baseDir: join(dir, 'нет-такого-каталога'),
    })
    expect(result.cachePath).toBe(absolutePath)
    expect(result.rows).toBe(3)
    expect(existsSync(absolutePath)).toBe(true)
  })

  it('вложенный dataPath (data.results) достаёт массив', async () => {
    const def = restDefinition({ url: `${baseUrl}/nested`, dataPath: 'data.results' })
    const result = await materializeRestSource(def, { baseDir: dir })
    expect(result.rows).toBe(2)

    const handle = openBiSource(def, { baseDir: dir })
    try {
      expect(handle.bounds()).toEqual({ min: '2026-12-01', max: '2026-12-02' })
      const totals = handle.get<{ cnt: number; total: number }>(
        'SELECT COUNT(*) AS cnt, SUM("revenue") AS total FROM "sales"',
        [],
      )
      expect(totals).toEqual({ cnt: 2, total: 350.5 })
    } finally {
      handle.close()
    }
  })

  it('повторная материализация заменяет данные кэша', async () => {
    const def = restDefinition()
    await materializeRestSource(def, { baseDir: dir })
    const first = openBiSource(def, { baseDir: dir })
    try {
      expect(first.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM "sales"', [])?.cnt).toBe(3)
    } finally {
      first.close()
    }

    const second = await materializeRestSource(restDefinition({ url: `${baseUrl}/v2` }), {
      baseDir: dir,
    })
    expect(second.rows).toBe(1)

    const handle = openBiSource(def, { baseDir: dir })
    try {
      expect(handle.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM "sales"', [])?.cnt).toBe(1)
      expect(handle.bounds()).toEqual({ min: '2026-12-20', max: '2026-12-20' })
    } finally {
      handle.close()
    }
    expect(readdirSync(join(dir, 'cache'))).toEqual(['sales.sqlite'])
  })

  it('fieldMap переименовывает поля, columnLabels не мешают материализации', async () => {
    const def = restDefinition({
      url: `${baseUrl}/mapped`,
      fieldMap: { date: 'ts', region: 'reg', revenue: 'amount', orders: 'cnt' },
      columnLabels: { date: 'Дата', region: 'Регион', revenue: 'Выручка', orders: 'Заказы' },
    })
    const result = await materializeRestSource(def, { baseDir: dir })
    expect(result.rows).toBe(3)

    const handle = openBiSource(def, { baseDir: dir })
    try {
      const rows = handle.all<{
        date: string
        region: string
        revenue: number
        orders: number
      }>('SELECT "date", "region", "revenue", "orders" FROM "sales" ORDER BY "date"', [])
      expect(rows).toEqual(DEFAULT_ROWS)
    } finally {
      handle.close()
    }
  })

  it('пустой массив — 0 строк, таблица создана, bounds() возвращает null', async () => {
    const def = restDefinition({ url: `${baseUrl}/empty` })
    const result = await materializeRestSource(def, { baseDir: dir })
    expect(result.rows).toBe(0)

    const handle = openBiSource(def, { baseDir: dir })
    try {
      expect(handle.all('SELECT COUNT(*) AS cnt FROM "sales"', [])).toEqual([{ cnt: 0 }])
      expect(handle.bounds()).toBeNull()
    } finally {
      handle.close()
    }
  })

  it('null и отсутствующие поля превращаются в NULL, типы колонок сохраняются', async () => {
    const def = restDefinition({ url: `${baseUrl}/nulls` })
    const result = await materializeRestSource(def, { baseDir: dir })
    expect(result.rows).toBe(1)

    const handle = openBiSource(def, { baseDir: dir })
    try {
      const row = handle.get<{
        date: string
        region: string | null
        revenue: number | null
        orders: number | null
      }>('SELECT "date", "region", "revenue", "orders" FROM "sales"', [])
      expect(row).toEqual({ date: '2026-12-03', region: null, revenue: null, orders: null })

      const types = handle.get<{ revenueType: string; ordersType: string }>(
        'SELECT typeof("revenue") AS revenueType, typeof("orders") AS ordersType FROM "sales" LIMIT 1',
        [],
      )
      expect(types).toEqual({ revenueType: 'null', ordersType: 'null' })
    } finally {
      handle.close()
    }
  })

  it('HTTP 500 — ошибка HTTP_ERROR без URL и файл кэша не создаётся', async () => {
    const def = restDefinition({ url: `${baseUrl}/error` })
    const error = await expectRestError(materializeRestSource(def, { baseDir: dir }), 'HTTP_ERROR')
    expect(error.message).toContain('HTTP 500')
    expect(error.message).not.toContain('127.0.0.1')
    expect(existsSync(resolve(dir, 'cache', 'sales.sqlite'))).toBe(false)
  })

  it('сетевой сбой — FETCH_FAILED без подробностей соединения', async () => {
    const failingFetch = (async () => {
      throw new Error('connect ECONNREFUSED secret-host')
    }) as unknown as typeof fetch
    const error = await expectRestError(
      materializeRestSource(restDefinition(), { baseDir: dir, fetchImpl: failingFetch }),
      'FETCH_FAILED',
    )
    expect(error.message).not.toContain('secret-host')
    expect(error.message).not.toContain('ECONNREFUSED')
  })

  it('ответ не JSON — INVALID_JSON', async () => {
    const error = await expectRestError(
      materializeRestSource(restDefinition({ url: `${baseUrl}/bad-json` }), { baseDir: dir }),
      'INVALID_JSON',
    )
    expect(error.message).toContain('не JSON')
  })

  it('корень ответа не массив — INVALID_PAYLOAD', async () => {
    const error = await expectRestError(
      materializeRestSource(restDefinition({ url: `${baseUrl}/not-array` }), { baseDir: dir }),
      'INVALID_PAYLOAD',
    )
    expect(error.message).toContain('массив')
  })

  it('dataPath: отсутствующий путь и не-массив — INVALID_PAYLOAD', async () => {
    const missing = await expectRestError(
      materializeRestSource(
        restDefinition({ url: `${baseUrl}/nested`, dataPath: 'data.missing' }),
        { baseDir: dir },
      ),
      'INVALID_PAYLOAD',
    )
    expect(missing.message).toContain('data.missing')

    const notArray = await expectRestError(
      materializeRestSource(restDefinition({ url: `${baseUrl}/nested`, dataPath: 'data' }), {
        baseDir: dir,
      }),
      'INVALID_PAYLOAD',
    )
    expect(notArray.message).toContain('data')

    const wrongValue = await expectRestError(
      materializeRestSource(
        restDefinition({ url: `${baseUrl}/bad-data-path`, dataPath: 'data.results' }),
        { baseDir: dir },
      ),
      'INVALID_PAYLOAD',
    )
    expect(wrongValue.message).toContain('data.results')
  })

  it('неверный тип integer/real — INVALID_ROW с номером строки и колонкой, без значения', async () => {
    const integerError = await expectRestError(
      materializeRestSource(restDefinition({ url: `${baseUrl}/bad-integer` }), {
        baseDir: dir,
      }),
      'INVALID_ROW',
    )
    expect(integerError.message).toContain('строке 1')
    expect(integerError.message).toContain('orders')
    expect(integerError.message).not.toContain('1.5')

    const realError = await expectRestError(
      materializeRestSource(restDefinition({ url: `${baseUrl}/bad-real` }), { baseDir: dir }),
      'INVALID_ROW',
    )
    expect(realError.message).toContain('строке 1')
    expect(realError.message).toContain('revenue')
    expect(realError.message).not.toContain('abc')
  })

  it('строка без значения времени (нет поля или пустая строка) — INVALID_ROW', async () => {
    const missing = await expectRestError(
      materializeRestSource(restDefinition({ url: `${baseUrl}/no-time` }), { baseDir: dir }),
      'INVALID_ROW',
    )
    expect(missing.message).toContain('строке 1')
    expect(missing.message).toContain('нет значения времени')
    expect(missing.message).toContain('date')

    const empty = await expectRestError(
      materializeRestSource(restDefinition({ url: `${baseUrl}/empty-time` }), { baseDir: dir }),
      'INVALID_ROW',
    )
    expect(empty.message).toContain('нет значения времени')
    expect(empty.message).toContain('date')
  })

  it('элемент массива не объект — INVALID_ROW с номером строки', async () => {
    const error = await expectRestError(
      materializeRestSource(restDefinition({ url: `${baseUrl}/not-object` }), { baseDir: dir }),
      'INVALID_ROW',
    )
    expect(error.message).toContain('строке 2')
    expect(error.message).toContain('ожидается объект')
  })

  it('ошибки материализации не портят существующий кэш и не оставляют временных файлов', async () => {
    const def = restDefinition()
    await materializeRestSource(def, { baseDir: dir })

    const failingUrls = [
      '/error',
      '/bad-json',
      '/not-array',
      '/bad-integer',
      '/no-time',
      '/not-object',
    ]
    for (const suffix of failingUrls) {
      let failed = false
      try {
        await materializeRestSource(restDefinition({ url: `${baseUrl}${suffix}` }), {
          baseDir: dir,
        })
      } catch {
        failed = true
      }
      expect(failed).toBe(true)

      expect(readdirSync(join(dir, 'cache'))).toEqual(['sales.sqlite'])
      const handle = openBiSource(def, { baseDir: dir })
      try {
        expect(handle.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM "sales"', [])?.cnt).toBe(3)
        expect(handle.bounds()).toEqual({ min: '2026-12-01', max: '2026-12-15' })
      } finally {
        handle.close()
      }
    }
  })

  it('неверное определение источника отклоняется до сетевых вызовов', async () => {
    let fetchCalls = 0
    const spyFetch = (async () => {
      fetchCalls += 1
      throw new Error('fetch не должен вызываться')
    }) as unknown as typeof fetch

    const notRest = await expectRestError(
      materializeRestSource(restDefinition({ kind: 'csv' }), {
        baseDir: dir,
        fetchImpl: spyFetch,
      }),
      'UNSUPPORTED_KIND',
    )
    expect(notRest.message).toBeTruthy()

    const noUrl = await expectRestError(
      materializeRestSource(restDefinition({ url: '   ' }), { baseDir: dir, fetchImpl: spyFetch }),
      'INVALID_DEFINITION',
    )
    expect(noUrl.message).toContain('URL')

    const noColumns = await expectRestError(
      materializeRestSource(restDefinition({ columns: {} }), {
        baseDir: dir,
        fetchImpl: spyFetch,
      }),
      'INVALID_DEFINITION',
    )
    expect(noColumns.message).toContain('колонк')

    const noTimeColumn = await expectRestError(
      materializeRestSource(restDefinition({ columns: { region: 'text' } }), {
        baseDir: dir,
        fetchImpl: spyFetch,
      }),
      'INVALID_DEFINITION',
    )
    expect(noTimeColumn.message).toContain('date')

    expect(fetchCalls).toBe(0)
  })
})
