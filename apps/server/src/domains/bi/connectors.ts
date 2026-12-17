/**
 * Read-only коннекторы BI-ядра Pythia (ADR-021, B0/B3): SQLite, CSV и REST-кэш.
 *
 * Инварианты:
 * - источник клиента только читается: SQLite открывается `readonly + fileMustExist`,
 *   CSV загружается во временную in-memory базу и после загрузки получает `query_only = ON`,
 *   REST-источник читается только из материализованного кэша SQLite (сеть — в `rest.ts`);
 * - имена таблицы и колонок в SQL берутся только из реестра (`BiSourceDefinition`),
 *   значения передаются bind-параметрами;
 * - сообщения об ошибках — по-русски и без абсолютных путей и секретов;
 * - новых зависимостей нет: используется уже установленный `better-sqlite3`.
 */
import { readFileSync, statSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import Database from 'better-sqlite3'

import type { BiColumnType, BiSourceDefinition, BiSourceHandle, BiSourceKind } from './types.js'

export type BiSourceErrorCode =
  | 'SOURCE_UNAVAILABLE'
  | 'UNSUPPORTED_KIND'
  | 'SCHEMA_MISMATCH'
  | 'CSV_PARSE_ERROR'
  | 'READ_ONLY'
  | 'QUERY_FAILED'
  | 'SOURCE_CLOSED'

/** Ошибка коннектора: русский текст без путей и секретов, машинный код причины. */
export class BiSourceError extends Error {
  readonly code: BiSourceErrorCode

  constructor(code: BiSourceErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'BiSourceError'
    this.code = code
  }
}

/** Идентификатор SQL в двойных кавычках; внутренние `"` удваиваются. */
export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

const SUPPORTED_KINDS: readonly BiSourceKind[] = ['csv', 'sqlite', 'rest']

function resolveSourcePath(def: BiSourceDefinition, baseDir: string): string {
  return isAbsolute(def.path) ? resolve(def.path) : resolve(baseDir, def.path)
}

function assertReadableFile(def: BiSourceDefinition, baseDir: string): string {
  const filePath = resolveSourcePath(def, baseDir)
  let isFile: boolean
  try {
    isFile = statSync(filePath).isFile()
  } catch {
    isFile = false
  }
  if (!isFile) {
    throw new BiSourceError('SOURCE_UNAVAILABLE', 'Файл источника недоступен')
  }
  return filePath
}

function sqlTypeFor(type: BiColumnType): string {
  switch (type) {
    case 'integer':
      return 'INTEGER'
    case 'real':
      return 'REAL'
    case 'text':
    case 'date':
      return 'TEXT'
  }
}

const INTEGER_PATTERN = /^[+-]?\d+$/
const REAL_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/

/** Преобразует значение CSV к объявленному типу колонки; пустое число → null. */
function convertCsvValue(
  raw: string,
  type: BiColumnType,
  column: string,
  rowNumber: number,
): string | number | null {
  if (type === 'text' || type === 'date') {
    return raw
  }
  const trimmed = raw.trim()
  if (trimmed === '') {
    return null
  }
  if (type === 'integer') {
    if (!INTEGER_PATTERN.test(trimmed)) {
      throw new BiSourceError(
        'CSV_PARSE_ERROR',
        `Ошибка в строке ${rowNumber}: колонка «${column}» ожидает целое число`,
      )
    }
    const value = Number(trimmed)
    if (!Number.isSafeInteger(value)) {
      throw new BiSourceError(
        'CSV_PARSE_ERROR',
        `Ошибка в строке ${rowNumber}: колонка «${column}» вне допустимого диапазона целых чисел`,
      )
    }
    return value
  }
  if (!REAL_PATTERN.test(trimmed)) {
    throw new BiSourceError(
      'CSV_PARSE_ERROR',
      `Ошибка в строке ${rowNumber}: колонка «${column}» ожидает число`,
    )
  }
  const value = Number(trimmed)
  if (!Number.isFinite(value)) {
    throw new BiSourceError(
      'CSV_PARSE_ERROR',
      `Ошибка в строке ${rowNumber}: колонка «${column}» вне допустимого диапазона чисел`,
    )
  }
  return value
}

/**
 * Разбор CSV в духе RFC 4180: BOM снимается, кавычки и удвоенные кавычки,
 * запятые и переводы строк внутри кавычек, CRLF/LF/CR, пустые строки пропускаются.
 */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  let fieldQuoted = false
  let justClosedQuote = false
  let i = 0
  const length = src.length

  const recordNumber = (): number => rows.length + 1

  while (i < length) {
    const ch = src[i]!
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"'
          i += 2
          continue
        }
        inQuotes = false
        justClosedQuote = true
        i += 1
        continue
      }
      field += ch
      i += 1
      continue
    }

    if (justClosedQuote && ch !== ',' && ch !== '\r' && ch !== '\n') {
      throw new BiSourceError(
        'CSV_PARSE_ERROR',
        `Ошибка в строке ${recordNumber()}: неожиданный символ после закрывающей кавычки`,
      )
    }

    if (ch === '"') {
      if (field !== '' || fieldQuoted || justClosedQuote) {
        throw new BiSourceError(
          'CSV_PARSE_ERROR',
          `Ошибка в строке ${recordNumber()}: кавычка внутри незакавыченного поля`,
        )
      }
      inQuotes = true
      fieldQuoted = true
      i += 1
      continue
    }

    if (ch === ',') {
      row.push(field)
      field = ''
      fieldQuoted = false
      justClosedQuote = false
      i += 1
      continue
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && src[i + 1] === '\n') {
        i += 2
      } else {
        i += 1
      }
      const blankLine = row.length === 0 && field === '' && !fieldQuoted
      if (!blankLine) {
        row.push(field)
        rows.push(row)
      }
      row = []
      field = ''
      fieldQuoted = false
      justClosedQuote = false
      continue
    }

    field += ch
    i += 1
  }

  if (inQuotes) {
    throw new BiSourceError(
      'CSV_PARSE_ERROR',
      `Ошибка в строке ${recordNumber()}: незакрытая кавычка`,
    )
  }

  if (row.length > 0 || field !== '' || fieldQuoted) {
    row.push(field)
    rows.push(row)
  }

  return rows
}

interface BoundsRow {
  min: string | null
  max: string | null
}

/** Общая обёртка над in-memory/read-only базой: кэш подготовленных SQL и границ дат. */
function createHandle(def: BiSourceDefinition, db: Database.Database): BiSourceHandle {
  const statements = new Map<string, Database.Statement<unknown[], unknown>>()
  let boundsCache: { min: string; max: string } | null | undefined
  let closed = false

  const assertOpen = (): void => {
    if (closed) {
      throw new BiSourceError('SOURCE_CLOSED', 'Источник уже закрыт')
    }
  }

  const prepare = (sql: string): Database.Statement<unknown[], unknown> => {
    let statement = statements.get(sql)
    if (!statement) {
      statement = db.prepare<unknown[], unknown>(sql)
      statements.set(sql, statement)
    }
    return statement
  }

  const guardQueryError = (error: unknown): never => {
    if (error instanceof BiSourceError) {
      throw error
    }
    const code = (error as { code?: unknown } | null)?.code
    if (code === 'SQLITE_READONLY' || code === 'SQLITE_READONLY_DBMOVED') {
      throw new BiSourceError('READ_ONLY', 'Источник доступен только для чтения', { cause: error })
    }
    throw new BiSourceError('QUERY_FAILED', 'Ошибка выполнения запроса к источнику', {
      cause: error,
    })
  }

  const runQuery = (sql: string, params: readonly unknown[], mode: 'all' | 'get'): unknown => {
    assertOpen()
    try {
      const statement = prepare(sql)
      if (!statement.readonly) {
        throw new BiSourceError('READ_ONLY', 'Источник доступен только для чтения')
      }
      if (mode === 'all') {
        return statement.all(...params)
      }
      return statement.get(...params)
    } catch (error) {
      return guardQueryError(error)
    }
  }

  const boundsSql =
    `SELECT MIN(substr(${quoteIdent(def.timeColumn)}, 1, 10)) AS min, ` +
    `MAX(substr(${quoteIdent(def.timeColumn)}, 1, 10)) AS max ` +
    `FROM ${quoteIdent(def.table)}`

  return {
    definition: def,
    all<T extends Record<string, unknown> = Record<string, unknown>>(
      sql: string,
      params: readonly unknown[],
    ): T[] {
      return runQuery(sql, params, 'all') as T[]
    },
    get<T extends Record<string, unknown> = Record<string, unknown>>(
      sql: string,
      params: readonly unknown[],
    ): T | undefined {
      return runQuery(sql, params, 'get') as T | undefined
    },
    bounds(): { min: string; max: string } | null {
      assertOpen()
      if (boundsCache !== undefined) {
        return boundsCache
      }
      const row = runQuery(boundsSql, [], 'get') as BoundsRow | undefined
      if (
        !row ||
        row.min === null ||
        row.min === undefined ||
        row.max === null ||
        row.max === undefined
      ) {
        boundsCache = null
      } else {
        boundsCache = { min: String(row.min), max: String(row.max) }
      }
      return boundsCache
    },
    close(): void {
      if (closed) {
        return
      }
      closed = true
      statements.clear()
      try {
        db.close()
      } catch {
        // уже закрыта — молча выходим
      }
    },
  }
}

function validateRegistryTimeColumn(def: BiSourceDefinition): void {
  const declared = Object.keys(def.columns)
  if (!declared.includes(def.timeColumn)) {
    throw new BiSourceError(
      'SCHEMA_MISMATCH',
      `Колонка времени «${def.timeColumn}» не описана в колонках источника`,
    )
  }
}

function openSqliteFile(def: BiSourceDefinition, filePath: string): BiSourceHandle {
  let db: Database.Database
  try {
    db = new Database(filePath, { readonly: true, fileMustExist: true })
  } catch (error) {
    throw new BiSourceError('SOURCE_UNAVAILABLE', 'Файл источника недоступен', { cause: error })
  }

  try {
    db.pragma('busy_timeout = 5000')
    let columnsInTable: string[]
    try {
      const rows = db
        .prepare<unknown[], { name: unknown }>(`PRAGMA table_info(${quoteIdent(def.table)})`)
        .all()
      columnsInTable = rows.map((row) => String(row.name))
    } catch (error) {
      throw new BiSourceError(
        'SOURCE_UNAVAILABLE',
        'Файл источника не является корректной базой SQLite',
        { cause: error },
      )
    }
    if (columnsInTable.length === 0) {
      throw new BiSourceError('SCHEMA_MISMATCH', `Таблица «${def.table}» не найдена в источнике`)
    }
    const existing = new Set(columnsInTable)
    const missing = Object.keys(def.columns).filter((column) => !existing.has(column))
    if (missing.length > 0) {
      throw new BiSourceError(
        'SCHEMA_MISMATCH',
        `В таблице «${def.table}» нет колонок: ${missing.join(', ')}`,
      )
    }
  } catch (error) {
    try {
      db.close()
    } catch {
      // игнорируем ошибку закрытия при отказе открытия
    }
    if (error instanceof BiSourceError) {
      throw error
    }
    throw new BiSourceError('SOURCE_UNAVAILABLE', 'Не удалось открыть источник SQLite', {
      cause: error,
    })
  }

  return createHandle(def, db)
}

function openSqliteSource(def: BiSourceDefinition, baseDir: string): BiSourceHandle {
  validateRegistryTimeColumn(def)
  const filePath = assertReadableFile(def, baseDir)
  return openSqliteFile(def, filePath)
}

function openRestSource(def: BiSourceDefinition, baseDir: string): BiSourceHandle {
  validateRegistryTimeColumn(def)
  const filePath = resolveSourcePath(def, baseDir)
  let isFile: boolean
  try {
    isFile = statSync(filePath).isFile()
  } catch {
    isFile = false
  }
  if (!isFile) {
    throw new BiSourceError(
      'SOURCE_UNAVAILABLE',
      'Кэш REST-источника не найден — выполните синхронизацию (bi:sync)',
    )
  }
  return openSqliteFile(def, filePath)
}

function openCsvSource(def: BiSourceDefinition, baseDir: string): BiSourceHandle {
  validateRegistryTimeColumn(def)
  const filePath = assertReadableFile(def, baseDir)

  let text: string
  try {
    text = readFileSync(filePath, 'utf8')
  } catch (error) {
    throw new BiSourceError('SOURCE_UNAVAILABLE', 'Файл источника недоступен', { cause: error })
  }

  const rows = parseCsv(text)
  const headerRow = rows[0]
  if (!headerRow) {
    throw new BiSourceError('CSV_PARSE_ERROR', 'Файл источника пуст: нет строки заголовков')
  }

  const header = headerRow
  const headerSeen = new Set<string>()
  for (const name of header) {
    if (name === '') {
      throw new BiSourceError('SCHEMA_MISMATCH', 'В заголовке CSV есть пустая колонка')
    }
    if (headerSeen.has(name)) {
      throw new BiSourceError('SCHEMA_MISMATCH', `В заголовке CSV колонка «${name}» указана дважды`)
    }
    headerSeen.add(name)
  }

  const declared = Object.keys(def.columns)
  const declaredSet = new Set(declared)
  const unknownColumns = header.filter((name) => !declaredSet.has(name))
  if (unknownColumns.length > 0) {
    throw new BiSourceError(
      'SCHEMA_MISMATCH',
      `В CSV неизвестные колонки: ${unknownColumns.join(', ')}`,
    )
  }
  const missingColumns = declared.filter((name) => !headerSeen.has(name))
  if (missingColumns.length > 0) {
    throw new BiSourceError('SCHEMA_MISMATCH', `В CSV нет колонок: ${missingColumns.join(', ')}`)
  }

  const headerIndex = new Map<string, number>()
  header.forEach((name, index) => headerIndex.set(name, index))

  const db = new Database(':memory:')
  try {
    const columnDefs = declared
      .map((column) => `${quoteIdent(column)} ${sqlTypeFor(def.columns[column]!)}`)
      .join(', ')
    db.exec(`CREATE TABLE ${quoteIdent(def.table)} (${columnDefs})`)

    const insertSql =
      `INSERT INTO ${quoteIdent(def.table)} ` +
      `(${declared.map((column) => quoteIdent(column)).join(', ')}) ` +
      `VALUES (${declared.map(() => '?').join(', ')})`
    const insert = db.prepare<unknown[], unknown>(insertSql)

    const load = db.transaction((dataRows: string[][]): void => {
      for (let index = 0; index < dataRows.length; index += 1) {
        const row = dataRows[index]!
        const rowNumber = index + 2
        if (row.length !== header.length) {
          throw new BiSourceError(
            'CSV_PARSE_ERROR',
            `Ошибка в строке ${rowNumber}: ожидается колонок ${header.length}, получено ${row.length}`,
          )
        }
        const values = declared.map((column) => {
          const position = headerIndex.get(column)!
          return convertCsvValue(row[position] ?? '', def.columns[column]!, column, rowNumber)
        })
        insert.run(...values)
      }
    })
    load(rows.slice(1))

    db.exec(
      `CREATE INDEX ${quoteIdent('bi_time_idx')} ON ${quoteIdent(def.table)} (${quoteIdent(def.timeColumn)})`,
    )
    // После загрузки база только для чтения: запись через handle невозможна.
    db.pragma('query_only = ON')
  } catch (error) {
    try {
      db.close()
    } catch {
      // игнорируем ошибку закрытия при отказе загрузки
    }
    if (error instanceof BiSourceError) {
      throw error
    }
    throw new BiSourceError('CSV_PARSE_ERROR', 'Не удалось загрузить CSV в источник', {
      cause: error,
    })
  }

  return createHandle(def, db)
}

/**
 * Открывает read-only источник по описанию из реестра.
 * Путь относительный разрешается от `baseDir`; абсолютный используется как есть.
 */
export function openBiSource(
  def: BiSourceDefinition,
  options: { baseDir: string },
): BiSourceHandle {
  if (!SUPPORTED_KINDS.includes(def.kind)) {
    throw new BiSourceError('UNSUPPORTED_KIND', 'Тип источника не поддерживается')
  }
  if (def.kind === 'sqlite') {
    return openSqliteSource(def, options.baseDir)
  }
  if (def.kind === 'rest') {
    return openRestSource(def, options.baseDir)
  }
  return openCsvSource(def, options.baseDir)
}
