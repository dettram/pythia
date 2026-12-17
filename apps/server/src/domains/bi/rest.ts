/**
 * REST-коннектор BI-ядра Pythia (B3): JSON API → локальный кэш SQLite.
 *
 * Инварианты:
 * - сеть только на чтение: GET JSON, никаких записей в источник клиента;
 * - кэш пишется атомарно: во временный файл рядом с целевым, затем rename;
 *   при любой ошибке временный файл удаляется, прежний кэш не портится;
 * - строки проверяются строго по типам колонок реестра до записи в кэш;
 *   строка без значения времени отклоняется (не пропускается молча);
 * - сообщения об ошибках — по-русски, без путей, URL, значений данных и секретов;
 * - новых зависимостей нет: используется уже установленный `better-sqlite3`.
 */
import { existsSync, mkdirSync, renameSync, rmSync, unlinkSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import Database from 'better-sqlite3'

import { quoteIdent } from './connectors.js'
import type { BiColumnType, BiSourceDefinition } from './types.js'

export type RestSourceErrorCode =
  | 'UNSUPPORTED_KIND'
  | 'INVALID_DEFINITION'
  | 'FETCH_FAILED'
  | 'HTTP_ERROR'
  | 'INVALID_JSON'
  | 'INVALID_PAYLOAD'
  | 'INVALID_ROW'
  | 'CACHE_WRITE_FAILED'

/** Ошибка REST-коннектора: русский текст без путей/значений, машинный код причины. */
export class RestSourceError extends Error {
  readonly code: RestSourceErrorCode

  constructor(code: RestSourceErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'RestSourceError'
    this.code = code
  }
}

let tempSequence = 0

function nextTempId(): string {
  tempSequence += 1
  return `${process.pid}-${tempSequence}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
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

interface ValidatedDefinition {
  url: string
  table: string
  timeColumn: string
  cachePathInput: string
  columns: Array<[string, BiColumnType]>
  dataPath: string | undefined
  fieldMap: Record<string, string>
}

function validateDefinition(def: BiSourceDefinition): ValidatedDefinition {
  if (def.kind !== 'rest') {
    throw new RestSourceError('UNSUPPORTED_KIND', 'Источник не является REST-источником')
  }
  const url = typeof def.url === 'string' ? def.url.trim() : ''
  if (url === '') {
    throw new RestSourceError('INVALID_DEFINITION', 'REST-источник: не задан адрес URL')
  }
  if (typeof def.table !== 'string' || def.table.trim() === '') {
    throw new RestSourceError('INVALID_DEFINITION', 'REST-источник: не задано имя таблицы')
  }
  if (typeof def.path !== 'string' || def.path.trim() === '') {
    throw new RestSourceError('INVALID_DEFINITION', 'REST-источник: не задан путь кэша')
  }
  const columns = Object.entries(def.columns ?? {})
  if (columns.length === 0) {
    throw new RestSourceError('INVALID_DEFINITION', 'REST-источник: не описано ни одной колонки')
  }
  if (!columns.some(([name]) => name === def.timeColumn)) {
    throw new RestSourceError(
      'INVALID_DEFINITION',
      `Колонка времени «${def.timeColumn}» не описана в колонках источника`,
    )
  }
  const dataPath =
    typeof def.dataPath === 'string' && def.dataPath.trim() !== '' ? def.dataPath.trim() : undefined
  return {
    url,
    table: def.table,
    timeColumn: def.timeColumn,
    cachePathInput: def.path,
    columns,
    dataPath,
    fieldMap: def.fieldMap ?? {},
  }
}

function extractRows(payload: unknown, dataPath: string | undefined): unknown[] {
  if (dataPath === undefined) {
    if (!Array.isArray(payload)) {
      throw new RestSourceError('INVALID_PAYLOAD', 'Ответ источника должен быть массивом объектов')
    }
    return payload
  }
  let current: unknown = payload
  for (const segment of dataPath.split('.')) {
    if (!isRecord(current) || !Object.prototype.hasOwnProperty.call(current, segment)) {
      throw new RestSourceError(
        'INVALID_PAYLOAD',
        `Путь данных «${dataPath}» не найден в ответе источника`,
      )
    }
    current = current[segment]
  }
  if (!Array.isArray(current)) {
    throw new RestSourceError(
      'INVALID_PAYLOAD',
      `По пути «${dataPath}» в ответе источника ожидается массив`,
    )
  }
  return current
}

/** Преобразует значение JSON к объявленному типу колонки; null/undefined → null. */
function convertRestValue(
  value: unknown,
  type: BiColumnType,
  column: string,
  rowNumber: number,
): string | number | null {
  if (value === undefined || value === null) {
    return null
  }
  if (type === 'text' || type === 'date') {
    if (typeof value === 'string') {
      return value
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value)
    }
    throw new RestSourceError(
      'INVALID_ROW',
      `Ошибка в строке ${rowNumber}: колонка «${column}» ожидает строку`,
    )
  }
  let numeric: number
  if (typeof value === 'number') {
    numeric = value
  } else if (typeof value === 'string' && value.trim() !== '') {
    numeric = Number(value.trim())
  } else {
    numeric = Number.NaN
  }
  if (type === 'integer') {
    if (!Number.isSafeInteger(numeric)) {
      throw new RestSourceError(
        'INVALID_ROW',
        `Ошибка в строке ${rowNumber}: колонка «${column}» ожидает целое число`,
      )
    }
    return numeric
  }
  if (!Number.isFinite(numeric)) {
    throw new RestSourceError(
      'INVALID_ROW',
      `Ошибка в строке ${rowNumber}: колонка «${column}» ожидает число`,
    )
  }
  return numeric
}

function convertRows(
  parsed: ValidatedDefinition,
  rawRows: unknown[],
): Array<Array<string | number | null>> {
  const converted: Array<Array<string | number | null>> = []
  for (let index = 0; index < rawRows.length; index += 1) {
    const rowNumber = index + 1
    const item = rawRows[index]
    if (!isRecord(item)) {
      throw new RestSourceError('INVALID_ROW', `Ошибка в строке ${rowNumber}: ожидается объект`)
    }
    const readField = (column: string): unknown => {
      const field = parsed.fieldMap[column] ?? column
      return Object.prototype.hasOwnProperty.call(item, field) ? item[field] : undefined
    }
    const rawTime = readField(parsed.timeColumn)
    if (
      rawTime === undefined ||
      rawTime === null ||
      (typeof rawTime === 'string' && rawTime.trim() === '')
    ) {
      throw new RestSourceError(
        'INVALID_ROW',
        `Ошибка в строке ${rowNumber}: нет значения времени «${parsed.timeColumn}»`,
      )
    }
    const values = parsed.columns.map(([column, type]) =>
      convertRestValue(readField(column), type, column, rowNumber),
    )
    converted.push(values)
  }
  return converted
}

/** Заменяет файл кэша; на Windows при занятом файле пробует удалить целевой и повторить. */
function replaceCacheFile(tempPath: string, cachePath: string): void {
  try {
    renameSync(tempPath, cachePath)
    return
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code
    if (code !== 'EEXIST' && code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY') {
      throw error
    }
  }
  if (existsSync(cachePath)) {
    unlinkSync(cachePath)
  }
  renameSync(tempPath, cachePath)
}

function removeTempFiles(tempPath: string): void {
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    try {
      rmSync(`${tempPath}${suffix}`, { force: true })
    } catch {
      // временный файл мог быть уже переименован или отсутствовать
    }
  }
}

/**
 * Загружает JSON по `def.url` и материализует его в локальный кэш SQLite
 * (`def.path` относительно `options.baseDir` или абсолютный). Старый кэш
 * заменяется только после успешной записи и закрытия временной базы.
 */
export async function materializeRestSource(
  def: BiSourceDefinition,
  options: { baseDir: string; fetchImpl?: typeof fetch; nowMs?: number },
): Promise<{ rows: number; cachePath: string }> {
  const parsed = validateDefinition(def)

  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  if (typeof fetchImpl !== 'function') {
    throw new RestSourceError('FETCH_FAILED', 'HTTP-клиент недоступен для загрузки REST-источника')
  }

  let response: Awaited<ReturnType<typeof fetch>>
  try {
    response = await fetchImpl(parsed.url, {
      method: 'GET',
      headers: { accept: 'application/json' },
    })
  } catch (error) {
    throw new RestSourceError('FETCH_FAILED', 'Не удалось подключиться к REST-источнику', {
      cause: error,
    })
  }

  if (response.status < 200 || response.status >= 300) {
    throw new RestSourceError('HTTP_ERROR', `Источник ответил HTTP ${response.status}`)
  }

  let text: string
  try {
    text = await response.text()
  } catch (error) {
    throw new RestSourceError('FETCH_FAILED', 'Не удалось прочитать ответ REST-источника', {
      cause: error,
    })
  }

  let payload: unknown
  try {
    payload = JSON.parse(text)
  } catch {
    throw new RestSourceError('INVALID_JSON', 'Ответ источника — не JSON')
  }

  const rawRows = extractRows(payload, parsed.dataPath)
  const rows = convertRows(parsed, rawRows)

  const cachePath = isAbsolute(parsed.cachePathInput)
    ? resolve(parsed.cachePathInput)
    : resolve(options.baseDir, parsed.cachePathInput)
  const directory = dirname(cachePath)
  const stamp = options.nowMs ?? Date.now()
  const tempPath = `${cachePath}.tmp-${nextTempId()}-${stamp}`

  let db: Database.Database | null = null
  try {
    mkdirSync(directory, { recursive: true })
    db = new Database(tempPath)
    db.pragma('journal_mode = DELETE')
    const columnDefs = parsed.columns
      .map(([column, type]) => `${quoteIdent(column)} ${sqlTypeFor(type)}`)
      .join(', ')
    db.exec(`CREATE TABLE ${quoteIdent(parsed.table)} (${columnDefs})`)
    const insertSql =
      `INSERT INTO ${quoteIdent(parsed.table)} ` +
      `(${parsed.columns.map(([column]) => quoteIdent(column)).join(', ')}) ` +
      `VALUES (${parsed.columns.map(() => '?').join(', ')})`
    const insert = db.prepare<unknown[], unknown>(insertSql)
    const load = db.transaction((data: Array<Array<string | number | null>>): void => {
      for (const row of data) {
        insert.run(...row)
      }
    })
    load(rows)
    db.exec(
      `CREATE INDEX ${quoteIdent('bi_time_idx')} ON ${quoteIdent(parsed.table)} ` +
        `(${quoteIdent(parsed.timeColumn)})`,
    )
    db.close()
    db = null
    replaceCacheFile(tempPath, cachePath)
  } catch (error) {
    if (db !== null) {
      try {
        db.close()
      } catch {
        // база могла быть уже закрыта при отказе записи
      }
    }
    removeTempFiles(tempPath)
    if (error instanceof RestSourceError) {
      throw error
    }
    throw new RestSourceError('CACHE_WRITE_FAILED', 'Не удалось записать кэш REST-источника', {
      cause: error,
    })
  }

  return { rows: rows.length, cachePath }
}
