/**
 * Метаданный слой BI-ядра Pythia (ADR-021, спринт B2): рабочие пространства,
 * пользователи и сессии, дашборды и журнал аудита в отдельной SQLite-базе
 * (не pythia.db).
 *
 * Инварианты:
 * - пароли хранятся только как scrypt-хеш с индивидуальной солью; в возвращаемых
 *   объектах и ошибках нет ни паролей, ни хешей, ни токенов;
 * - токен сессии в базе хранится только как sha256(token), сам токен отдаётся
 *   один раз в createSession;
 * - проверка пароля — timingSafeEqual; неверный логин и неверный пароль
 *   неразличимы снаружи (оба дают null);
 * - ошибки — по-русски, с машинным кодом и полем ввода; логирования секретов нет;
 * - новых зависимостей нет: используется уже установленный better-sqlite3.
 */

import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import Database from 'better-sqlite3'

import type {
  BiAlertDelivery,
  BiAlertDeliveryInput,
  BiAlertRule,
  BiAlertRuleInput,
  BiAuditRecord,
  BiAuthUser,
  BiDashboardDefinition,
  BiFilterInput,
  BiQueryInput,
  BiRole,
  BiUserRecord,
  BiWidgetDefinition,
  BiWidgetKind,
  BiWidgetSize,
  BiWorkspaceRecord,
} from './types.js'

export type BiStoreErrorCode =
  | 'INVALID_INPUT'
  | 'DB_CLOSED'
  | 'DB_ERROR'
  | 'WORKSPACE_EXISTS'
  | 'WORKSPACE_NOT_FOUND'
  | 'LOGIN_TAKEN'
  | 'USER_NOT_FOUND'
  | 'DASHBOARD_EXISTS'
  | 'NOT_FOUND'

/** Ошибка метаданного хранилища BI: русский текст, машинный код и поле ввода. */
export class BiStoreError extends Error {
  readonly code: BiStoreErrorCode
  readonly field: string | undefined

  constructor(code: BiStoreErrorCode, message: string, field?: string) {
    super(message)
    this.name = 'BiStoreError'
    this.code = code
    this.field = field
  }
}

export interface BiStoreOptions {
  /** Время жизни сессии по умолчанию, мс (по умолчанию 7 дней). */
  sessionTtlMs?: number
}

export interface BiCreateUserInput {
  workspaceId: string
  login: string
  name: string
  password: string
  role: BiRole
}

export interface BiCreateDashboardInput {
  id?: string
  title: string
  description?: string | null
  filters?: BiFilterInput[]
  widgets?: BiWidgetDefinition[]
  createdBy?: string | null
}

export interface BiUpdateDashboardInput {
  title: string
  description?: string | null
  filters?: BiFilterInput[]
  widgets?: BiWidgetDefinition[]
}

export type BiAuditEntryInput = Omit<BiAuditRecord, 'id' | 'createdAt'> & {
  createdAt?: string
}

const DEFAULT_WORKSPACE_ID = 'default'
const DEFAULT_WORKSPACE_NAME = 'Основное'
const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000
const PASSWORD_KEY_LENGTH = 64
const PASSWORD_SALT_BYTES = 16
const SESSION_TOKEN_BYTES = 32
const DUMMY_PASSWORD_SALT = '00000000000000000000000000000000'

const AUDIT_MAX_ACTION = 200
const AUDIT_MAX_IDENTIFIER = 200
const AUDIT_MAX_ROLE = 100
const AUDIT_MAX_METRIC = 200
const AUDIT_MAX_STATUS = 100
const AUDIT_MAX_QUESTION = 2000
const AUDIT_MAX_SQL = 4000
const AUDIT_MAX_DETAIL = 4000

const BI_ROLES: readonly BiRole[] = ['owner', 'analyst', 'viewer']
const WIDGET_KINDS: readonly BiWidgetKind[] = ['kpi', 'bar', 'line', 'pie', 'table']
const WIDGET_SIZES: readonly BiWidgetSize[] = ['half', 'full']

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  login TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('owner','analyst','viewer')),
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dashboards (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  filters_json TEXT NOT NULL,
  widgets_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT
);

CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  workspace_id TEXT,
  user_id TEXT,
  login TEXT,
  role TEXT,
  action TEXT NOT NULL,
  metric TEXT,
  question TEXT,
  sql TEXT,
  status TEXT,
  row_count INTEGER,
  ms INTEGER,
  detail TEXT
);

CREATE INDEX IF NOT EXISTS idx_users_workspace ON users(workspace_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_dashboards_workspace_updated
  ON dashboards(workspace_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS alert_rules (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  metric TEXT NOT NULL,
  threshold_pct INTEGER NOT NULL CHECK(threshold_pct BETWEEN 0 AND 100),
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_alert_rules_workspace ON alert_rules(workspace_id, metric);

CREATE TABLE IF NOT EXISTS alert_deliveries (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  status TEXT NOT NULL,
  detail TEXT,
  triggered_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_alert_deliveries_workspace
  ON alert_deliveries(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_workspace_created
  ON audit(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_workspace_id ON audit(workspace_id, id DESC);
`

interface WorkspaceRow {
  id: string
  name: string
  created_at: string
}

interface UserRow {
  id: string
  workspace_id: string
  login: string
  name: string
  role: string
  created_at: string
}

interface UserCredentialsRow extends UserRow {
  password_hash: string
  password_salt: string
}

interface SessionUserRow {
  id: string
  workspace_id: string
  login: string
  name: string
  role: string
  expires_at: string
}

interface DashboardRow {
  id: string
  workspace_id: string
  title: string
  description: string | null
  filters_json: string
  widgets_json: string
  created_at: string
  updated_at: string
  created_by: string | null
}

interface AlertRuleRow {
  id: string
  workspace_id: string
  metric: string
  threshold_pct: number
  enabled: number
  created_at: string
  updated_at: string
}

interface AlertDeliveryRow {
  id: string
  workspace_id: string
  channel: string
  status: string
  detail: string | null
  triggered_count: number
  created_at: string
}

interface AuditRow {
  id: number
  created_at: string
  workspace_id: string | null
  user_id: string | null
  login: string | null
  role: string | null
  action: string
  metric: string | null
  question: string | null
  sql: string | null
  status: string | null
  row_count: number | null
  ms: number | null
  detail: string | null
}

const TRANSLIT: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ё: 'e',
  ж: 'zh',
  з: 'z',
  и: 'i',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'h',
  ц: 'c',
  ч: 'ch',
  ш: 'sh',
  щ: 'sch',
  ъ: '',
  ы: 'y',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya',
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isOneOf<T extends string>(allowed: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
}

function slugifyWorkspaceName(name: string): string {
  const lower = name.trim().toLowerCase()
  let out = ''
  for (const char of lower) {
    if (/[a-z0-9]/.test(char)) {
      out += char
    } else if (char in TRANSLIT) {
      out += TRANSLIT[char] ?? ''
    } else {
      out += '-'
    }
  }
  return out
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
}

function normalizeWorkspaceName(name: unknown): string {
  if (typeof name !== 'string') {
    throw new BiStoreError('INVALID_INPUT', 'Название пространства должно быть строкой', 'name')
  }
  const trimmed = name.trim()
  if (trimmed.length < 1 || trimmed.length > 80) {
    throw new BiStoreError(
      'INVALID_INPUT',
      'Название пространства должно быть от 1 до 80 символов',
      'name',
    )
  }
  return trimmed
}

function normalizeLogin(login: unknown): string {
  if (typeof login !== 'string') {
    throw new BiStoreError('INVALID_INPUT', 'Логин должен быть строкой', 'login')
  }
  const normalized = login.trim().toLowerCase()
  if (normalized.length < 3 || normalized.length > 64) {
    throw new BiStoreError('INVALID_INPUT', 'Логин должен быть от 3 до 64 символов', 'login')
  }
  if (!/^[a-z0-9._@-]+$/.test(normalized)) {
    throw new BiStoreError(
      'INVALID_INPUT',
      'Логин может содержать только латинские буквы, цифры и символы . _ @ -',
      'login',
    )
  }
  return normalized
}

function normalizeUserName(name: unknown): string {
  if (typeof name !== 'string') {
    throw new BiStoreError('INVALID_INPUT', 'Имя пользователя должно быть строкой', 'name')
  }
  const trimmed = name.trim()
  if (trimmed.length < 1 || trimmed.length > 80) {
    throw new BiStoreError(
      'INVALID_INPUT',
      'Имя пользователя должно быть от 1 до 80 символов',
      'name',
    )
  }
  return trimmed
}

function assertRole(role: unknown): BiRole {
  if (!isOneOf(BI_ROLES, role)) {
    throw new BiStoreError(
      'INVALID_INPUT',
      'Роль должна быть одной из: owner, analyst, viewer',
      'role',
    )
  }
  return role
}

function assertPassword(password: unknown): string {
  if (typeof password !== 'string') {
    throw new BiStoreError('INVALID_INPUT', 'Пароль должен быть строкой', 'password')
  }
  if (password.length < 8) {
    throw new BiStoreError(
      'INVALID_INPUT',
      'Пароль должен содержать не менее 8 символов',
      'password',
    )
  }
  return password
}

function hashPassword(password: string, salt: string): string {
  return scryptSync(password, salt, PASSWORD_KEY_LENGTH).toString('hex')
}

function passwordMatches(password: string, hashHex: string, salt: string): boolean {
  try {
    const expected = Buffer.from(hashHex, 'hex')
    const actual = scryptSync(password, salt, PASSWORD_KEY_LENGTH)
    return expected.length === actual.length && timingSafeEqual(expected, actual)
  } catch {
    return false
  }
}

function hashToken(token: string): string | null {
  if (typeof token !== 'string' || token.length === 0 || token.length > 512) {
    return null
  }
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

function normalizeDashboardId(id: unknown): string {
  if (typeof id !== 'string') {
    throw new BiStoreError('INVALID_INPUT', 'Идентификатор дашборда должен быть строкой', 'id')
  }
  const trimmed = id.trim()
  if (trimmed.length === 0) {
    throw new BiStoreError('INVALID_INPUT', 'Идентификатор дашборда не может быть пустым', 'id')
  }
  return trimmed
}

function normalizeDashboardTitle(title: unknown): string {
  if (typeof title !== 'string') {
    throw new BiStoreError('INVALID_INPUT', 'Название дашборда должно быть строкой', 'title')
  }
  const trimmed = title.trim()
  if (trimmed.length < 1 || trimmed.length > 120) {
    throw new BiStoreError(
      'INVALID_INPUT',
      'Название дашборда должно быть от 1 до 120 символов',
      'title',
    )
  }
  return trimmed
}

function normalizeDescription(value: unknown): string | null {
  if (value === null) {
    return null
  }
  if (typeof value !== 'string') {
    throw new BiStoreError('INVALID_INPUT', 'Описание должно быть строкой или null', 'description')
  }
  return value
}

function normalizeCreatedBy(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null
  }
  if (typeof value !== 'string') {
    throw new BiStoreError(
      'INVALID_INPUT',
      'Автор дашборда должен быть строкой или null',
      'createdBy',
    )
  }
  const trimmed = value.trim()
  return trimmed.length === 0 ? null : trimmed
}

function normalizeFilters(value: unknown): BiFilterInput[] {
  if (!Array.isArray(value)) {
    throw new BiStoreError('INVALID_INPUT', 'Фильтры дашборда должны быть массивом', 'filters')
  }
  return value.map((raw, index) => {
    if (!isPlainObject(raw)) {
      throw new BiStoreError(
        'INVALID_INPUT',
        `Фильтр №${index + 1} должен быть объектом`,
        'filters',
      )
    }
    const dimension = raw['dimension']
    const values = raw['values']
    if (typeof dimension !== 'string' || dimension.trim().length === 0) {
      throw new BiStoreError(
        'INVALID_INPUT',
        `Фильтр №${index + 1}: измерение должно быть непустой строкой`,
        'filters',
      )
    }
    if (!Array.isArray(values) || values.some((item) => typeof item !== 'string')) {
      throw new BiStoreError(
        'INVALID_INPUT',
        `Фильтр №${index + 1}: значения должны быть массивом строк`,
        'filters',
      )
    }
    return { dimension: dimension.trim(), values: [...(values as string[])] }
  })
}

function normalizeWidgets(value: unknown): BiWidgetDefinition[] {
  if (!Array.isArray(value)) {
    throw new BiStoreError('INVALID_INPUT', 'Виджеты дашборда должны быть массивом', 'widgets')
  }
  return value.map((raw, index) => {
    if (!isPlainObject(raw)) {
      throw new BiStoreError(
        'INVALID_INPUT',
        `Виджет №${index + 1} должен быть объектом`,
        'widgets',
      )
    }
    const id = raw['id']
    const title = raw['title']
    const kind = raw['kind']
    const size = raw['size']
    const query = raw['query']
    if (typeof id !== 'string' || id.trim().length === 0) {
      throw new BiStoreError(
        'INVALID_INPUT',
        `Виджет №${index + 1}: идентификатор должен быть непустой строкой`,
        'widgets',
      )
    }
    if (typeof title !== 'string' || title.trim().length === 0) {
      throw new BiStoreError(
        'INVALID_INPUT',
        `Виджет №${index + 1}: название должно быть непустой строкой`,
        'widgets',
      )
    }
    if (!isOneOf(WIDGET_KINDS, kind)) {
      throw new BiStoreError(
        'INVALID_INPUT',
        `Виджет №${index + 1}: тип должен быть одним из: kpi, bar, line, pie, table`,
        'widgets',
      )
    }
    if (!isOneOf(WIDGET_SIZES, size)) {
      throw new BiStoreError(
        'INVALID_INPUT',
        `Виджет №${index + 1}: размер должен быть half или full`,
        'widgets',
      )
    }
    if (!isPlainObject(query)) {
      throw new BiStoreError(
        'INVALID_INPUT',
        `Виджет №${index + 1}: запрос должен быть объектом`,
        'widgets',
      )
    }
    let clonedQuery: BiQueryInput
    try {
      const cloned = JSON.parse(JSON.stringify(query)) as unknown
      if (!isPlainObject(cloned)) {
        throw new Error('invalid query')
      }
      clonedQuery = cloned as unknown as BiQueryInput
    } catch {
      throw new BiStoreError(
        'INVALID_INPUT',
        `Виджет №${index + 1}: запрос должен быть сериализуемым объектом`,
        'widgets',
      )
    }
    return {
      id: id.trim(),
      title: title.trim(),
      kind,
      query: clonedQuery,
      size,
    }
  })
}

function truncateAuditString(value: unknown, max: number, field: string): string | null {
  if (value === null || value === undefined) {
    return null
  }
  if (typeof value !== 'string') {
    throw new BiStoreError('INVALID_INPUT', `Поле «${field}» должно быть строкой или null`, field)
  }
  if (value.length <= max) {
    return value
  }
  return `${value.slice(0, max - 1)}…`
}

function auditNumberOrNull(value: unknown, field: string): number | null {
  if (value === null || value === undefined) {
    return null
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new BiStoreError('INVALID_INPUT', `Поле «${field}» должно быть числом или null`, field)
  }
  return value
}

export class BiStore {
  private readonly db: Database.Database
  private readonly sessionTtlMs: number
  private closed = false

  constructor(dbPath: string, options: BiStoreOptions = {}) {
    if (typeof dbPath !== 'string' || dbPath.trim().length === 0) {
      throw new BiStoreError('INVALID_INPUT', 'Не задан путь к хранилищу BI', 'dbPath')
    }
    const ttlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS
    if (typeof ttlMs !== 'number' || !Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new BiStoreError(
        'INVALID_INPUT',
        'Срок жизни сессии по умолчанию должен быть положительным числом',
        'sessionTtlMs',
      )
    }
    this.sessionTtlMs = ttlMs

    if (dbPath !== ':memory:' && !dbPath.startsWith('file:')) {
      try {
        mkdirSync(dirname(dbPath), { recursive: true })
      } catch {
        throw new BiStoreError('DB_ERROR', 'Не удалось создать каталог хранилища BI')
      }
    }

    let database: Database.Database
    try {
      database = new Database(dbPath)
    } catch {
      throw new BiStoreError('DB_ERROR', 'Не удалось открыть хранилище метаданных BI')
    }
    this.db = database

    try {
      if (dbPath !== ':memory:') {
        this.db.pragma('journal_mode = WAL')
      }
      this.db.pragma('busy_timeout = 5000')
      this.db.pragma('foreign_keys = ON')
      this.db.exec(SCHEMA_SQL)
      this.db
        .prepare<unknown[], unknown>(
          'INSERT OR IGNORE INTO workspaces (id, name, created_at) VALUES (?, ?, ?)',
        )
        .run(DEFAULT_WORKSPACE_ID, DEFAULT_WORKSPACE_NAME, new Date().toISOString())
    } catch (error) {
      try {
        this.db.close()
      } catch {
        // Инициализация не удалась — закрытие базы не должно маскировать причину.
      }
      if (error instanceof BiStoreError) {
        throw error
      }
      throw new BiStoreError('DB_ERROR', 'Не удалось инициализировать хранилище метаданных BI')
    }
  }

  private requireDb(): Database.Database {
    if (this.closed || !this.db.open) {
      throw new BiStoreError('DB_CLOSED', 'Хранилище BI закрыто')
    }
    return this.db
  }

  private all<T>(sql: string, ...params: unknown[]): T[] {
    return this.requireDb()
      .prepare<unknown[], T>(sql)
      .all(...params)
  }

  private get<T>(sql: string, ...params: unknown[]): T | undefined {
    return this.requireDb()
      .prepare<unknown[], T>(sql)
      .get(...params)
  }

  private run(sql: string, ...params: unknown[]): Database.RunResult {
    return this.requireDb()
      .prepare<unknown[], unknown>(sql)
      .run(...params)
  }

  close(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    try {
      if (this.db.open) {
        this.db.close()
      }
    } catch {
      // Повторное или аварийное закрытие безопасно.
    }
  }

  // ---------- Пространства ----------

  listWorkspaces(): BiWorkspaceRecord[] {
    const rows = this.all<WorkspaceRow>(
      "SELECT id, name, created_at FROM workspaces ORDER BY CASE WHEN id = 'default' THEN 0 ELSE 1 END, created_at ASC, id ASC",
    )
    return rows.map((row) => ({ id: row.id, name: row.name, createdAt: row.created_at }))
  }

  getWorkspace(id: string): BiWorkspaceRecord | null {
    if (typeof id !== 'string' || id.trim().length === 0) {
      return null
    }
    const row = this.get<WorkspaceRow>(
      'SELECT id, name, created_at FROM workspaces WHERE id = ?',
      id,
    )
    return row ? { id: row.id, name: row.name, createdAt: row.created_at } : null
  }

  createWorkspace(name: string): BiWorkspaceRecord {
    const db = this.requireDb()
    const trimmed = normalizeWorkspaceName(name)
    const existing = db
      .prepare<unknown[], { id: string; name: string }>('SELECT id, name FROM workspaces')
      .all()
    const lower = trimmed.toLowerCase()
    if (existing.some((row) => row.name.trim().toLowerCase() === lower)) {
      throw new BiStoreError(
        'WORKSPACE_EXISTS',
        `Пространство с названием «${trimmed}» уже существует`,
        'name',
      )
    }
    const ids = new Set(existing.map((row) => row.id))
    const base =
      slugifyWorkspaceName(trimmed).length > 0
        ? slugifyWorkspaceName(trimmed)
        : `ws-${randomBytes(4).toString('hex')}`
    let id = base
    let suffix = 2
    while (ids.has(id)) {
      id = `${base}-${suffix}`
      suffix += 1
    }
    const createdAt = new Date().toISOString()
    try {
      db.prepare<unknown[], unknown>(
        'INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)',
      ).run(id, trimmed, createdAt)
    } catch {
      throw new BiStoreError('DB_ERROR', 'Не удалось создать рабочее пространство')
    }
    return { id, name: trimmed, createdAt }
  }

  // ---------- Пользователи ----------

  countUsers(): number {
    const row = this.get<{ count: number }>('SELECT COUNT(*) AS count FROM users')
    return typeof row?.count === 'number' ? row.count : 0
  }

  listUsers(workspaceId?: string | null): BiUserRecord[] {
    const columns = 'id, workspace_id, login, name, role, created_at'
    const rows =
      workspaceId === undefined || workspaceId === null
        ? this.all<UserRow>(`SELECT ${columns} FROM users ORDER BY created_at ASC, login ASC`)
        : this.all<UserRow>(
            `SELECT ${columns} FROM users WHERE workspace_id = ? ORDER BY created_at ASC, login ASC`,
            workspaceId,
          )
    return rows.map((row) => this.userFromRow(row))
  }

  findUserByLogin(login: string): BiUserRecord | null {
    if (typeof login !== 'string') {
      return null
    }
    const normalized = login.trim().toLowerCase()
    if (normalized.length === 0) {
      return null
    }
    const row = this.get<UserRow>(
      'SELECT id, workspace_id, login, name, role, created_at FROM users WHERE login = ?',
      normalized,
    )
    return row ? this.userFromRow(row) : null
  }

  findUserById(id: string): BiUserRecord | null {
    if (typeof id !== 'string' || id.trim().length === 0) {
      return null
    }
    const row = this.get<UserRow>(
      'SELECT id, workspace_id, login, name, role, created_at FROM users WHERE id = ?',
      id,
    )
    return row ? this.userFromRow(row) : null
  }

  createUser(input: BiCreateUserInput): BiUserRecord {
    if (!isPlainObject(input)) {
      throw new BiStoreError('INVALID_INPUT', 'Данные пользователя должны быть объектом')
    }
    const workspaceId = input.workspaceId
    if (typeof workspaceId !== 'string' || workspaceId.trim().length === 0) {
      throw new BiStoreError('INVALID_INPUT', 'Не задано рабочее пространство', 'workspaceId')
    }
    if (this.getWorkspace(workspaceId) === null) {
      throw new BiStoreError(
        'WORKSPACE_NOT_FOUND',
        'Рабочее пространство не найдено',
        'workspaceId',
      )
    }
    const login = normalizeLogin(input.login)
    const name = normalizeUserName(input.name)
    const password = assertPassword(input.password)
    const role = assertRole(input.role)

    const db = this.requireDb()
    const duplicate = db
      .prepare<unknown[], { id: string }>('SELECT id FROM users WHERE login = ?')
      .get(login)
    if (duplicate !== undefined) {
      throw new BiStoreError('LOGIN_TAKEN', 'Пользователь с таким логином уже существует', 'login')
    }

    const id = randomUUID()
    const salt = randomBytes(PASSWORD_SALT_BYTES).toString('hex')
    const passwordHash = hashPassword(password, salt)
    const createdAt = new Date().toISOString()
    try {
      db.prepare<unknown[], unknown>(
        `INSERT INTO users
          (id, workspace_id, login, name, role, password_hash, password_salt, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, workspaceId, login, name, role, passwordHash, salt, createdAt)
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new BiStoreError(
          'LOGIN_TAKEN',
          'Пользователь с таким логином уже существует',
          'login',
        )
      }
      throw new BiStoreError('DB_ERROR', 'Не удалось создать пользователя')
    }
    return { id, workspaceId, login, name, role, createdAt }
  }

  verifyPassword(login: string, password: string): BiUserRecord | null {
    if (
      typeof login !== 'string' ||
      typeof password !== 'string' ||
      login.trim().length === 0 ||
      password.length === 0
    ) {
      return null
    }
    const normalized = login.trim().toLowerCase()
    const row = this.get<UserCredentialsRow>(
      `SELECT id, workspace_id, login, name, role, created_at, password_hash, password_salt
       FROM users WHERE login = ?`,
      normalized,
    )
    if (row === undefined) {
      // Холостной расчёт выравнивает время ответа для несуществующего логина.
      try {
        scryptSync(password, DUMMY_PASSWORD_SALT, PASSWORD_KEY_LENGTH)
      } catch {
        // Игнорируем: ответ всё равно null.
      }
      return null
    }
    if (!passwordMatches(password, row.password_hash, row.password_salt)) {
      return null
    }
    return this.userFromRow(row)
  }

  setUserRole(userId: string, role: BiRole): BiUserRecord | null {
    const nextRole = assertRole(role)
    if (typeof userId !== 'string' || userId.trim().length === 0) {
      return null
    }
    const existing = this.findUserById(userId)
    if (existing === null) {
      return null
    }
    const result = this.run('UPDATE users SET role = ? WHERE id = ?', nextRole, userId)
    if (result.changes === 0) {
      return null
    }
    return { ...existing, role: nextRole }
  }

  private userFromRow(row: UserRow): BiUserRecord {
    const role = isOneOf(BI_ROLES, row.role) ? row.role : 'viewer'
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      login: row.login,
      name: row.name,
      role,
      createdAt: row.created_at,
    }
  }

  // ---------- Сессии ----------

  createSession(userId: string, ttlMs?: number): { token: string; expiresAt: string } {
    const user = this.findUserById(userId)
    if (user === null) {
      throw new BiStoreError('USER_NOT_FOUND', 'Пользователь не найден', 'userId')
    }
    const ttl = ttlMs === undefined ? this.sessionTtlMs : ttlMs
    if (typeof ttl !== 'number' || !Number.isFinite(ttl)) {
      throw new BiStoreError('INVALID_INPUT', 'Некорректный срок жизни сессии', 'ttlMs')
    }
    this.cleanupSessions()
    const now = Date.now()
    const createdAt = new Date(now).toISOString()
    const expiresAt = new Date(now + ttl).toISOString()
    const token = randomBytes(SESSION_TOKEN_BYTES).toString('hex')
    const tokenHash = hashToken(token)
    if (tokenHash === null) {
      throw new BiStoreError('DB_ERROR', 'Не удалось создать токен сессии')
    }
    this.run(
      'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
      tokenHash,
      user.id,
      expiresAt,
      createdAt,
    )
    return { token, expiresAt }
  }

  authenticate(token: string): BiAuthUser | null {
    const tokenHash = hashToken(token)
    if (tokenHash === null) {
      return null
    }
    const row = this.get<SessionUserRow>(
      `SELECT u.id AS id, u.workspace_id AS workspace_id, u.login AS login,
              u.name AS name, u.role AS role, s.expires_at AS expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
      tokenHash,
    )
    if (row === undefined) {
      return null
    }
    const now = new Date().toISOString()
    if (row.expires_at <= now) {
      this.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash)
      return null
    }
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      login: row.login,
      name: row.name,
      role: isOneOf(BI_ROLES, row.role) ? row.role : 'viewer',
    }
  }

  deleteSession(token: string): boolean {
    const tokenHash = hashToken(token)
    if (tokenHash === null) {
      return false
    }
    return this.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash).changes > 0
  }

  cleanupSessions(): number {
    return this.run('DELETE FROM sessions WHERE expires_at <= ?', new Date().toISOString()).changes
  }

  // ---------- Дашборды ----------

  listDashboards(workspaceId: string): BiDashboardDefinition[] {
    const rows = this.all<DashboardRow>(
      `SELECT id, workspace_id, title, description, filters_json, widgets_json,
              created_at, updated_at, created_by
       FROM dashboards
       WHERE workspace_id = ?
       ORDER BY updated_at DESC, created_at DESC, rowid DESC`,
      workspaceId,
    )
    return rows.map((row) => this.dashboardFromRow(row))
  }

  getDashboard(id: string, workspaceId: string): BiDashboardDefinition | null {
    if (typeof id !== 'string' || id.trim().length === 0) {
      return null
    }
    if (typeof workspaceId !== 'string' || workspaceId.trim().length === 0) {
      return null
    }
    const row = this.findDashboardRow(id, workspaceId)
    return row ? this.dashboardFromRow(row) : null
  }

  createDashboard(workspaceId: string, input: BiCreateDashboardInput): BiDashboardDefinition {
    if (!isPlainObject(input)) {
      throw new BiStoreError('INVALID_INPUT', 'Данные дашборда должны быть объектом')
    }
    if (typeof workspaceId !== 'string' || workspaceId.trim().length === 0) {
      throw new BiStoreError('INVALID_INPUT', 'Не задано рабочее пространство', 'workspaceId')
    }
    if (this.getWorkspace(workspaceId) === null) {
      throw new BiStoreError(
        'WORKSPACE_NOT_FOUND',
        'Рабочее пространство не найдено',
        'workspaceId',
      )
    }
    const id =
      input.id === undefined || input.id === null ? randomUUID() : normalizeDashboardId(input.id)
    const title = normalizeDashboardTitle(input.title)
    const description =
      input.description === undefined ? null : normalizeDescription(input.description)
    const filters = normalizeFilters(input.filters === undefined ? [] : input.filters)
    const widgets = normalizeWidgets(input.widgets === undefined ? [] : input.widgets)
    const createdBy = normalizeCreatedBy(input.createdBy)

    const db = this.requireDb()
    const duplicate = db
      .prepare<unknown[], { id: string }>('SELECT id FROM dashboards WHERE id = ?')
      .get(id)
    if (duplicate !== undefined) {
      throw new BiStoreError(
        'DASHBOARD_EXISTS',
        'Дашборд с таким идентификатором уже существует',
        'id',
      )
    }
    const now = new Date().toISOString()
    try {
      db.prepare<unknown[], unknown>(
        `INSERT INTO dashboards
          (id, workspace_id, title, description, filters_json, widgets_json,
           created_at, updated_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        workspaceId,
        title,
        description,
        JSON.stringify(filters),
        JSON.stringify(widgets),
        now,
        now,
        createdBy,
      )
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new BiStoreError(
          'DASHBOARD_EXISTS',
          'Дашборд с таким идентификатором уже существует',
          'id',
        )
      }
      throw new BiStoreError('DB_ERROR', 'Не удалось сохранить дашборд')
    }
    return {
      id,
      workspaceId,
      title,
      description,
      filters,
      widgets,
      createdAt: now,
      updatedAt: now,
      createdBy,
    }
  }

  updateDashboard(
    id: string,
    workspaceId: string,
    input: BiUpdateDashboardInput,
  ): BiDashboardDefinition | null {
    if (!isPlainObject(input)) {
      throw new BiStoreError('INVALID_INPUT', 'Данные дашборда должны быть объектом')
    }
    if (typeof id !== 'string' || id.trim().length === 0) {
      return null
    }
    if (typeof workspaceId !== 'string' || workspaceId.trim().length === 0) {
      return null
    }
    const title = normalizeDashboardTitle(input.title)
    const description =
      input.description === undefined ? undefined : normalizeDescription(input.description)
    const filters = input.filters === undefined ? undefined : normalizeFilters(input.filters)
    const widgets = input.widgets === undefined ? undefined : normalizeWidgets(input.widgets)

    const row = this.findDashboardRow(id, workspaceId)
    if (row === undefined) {
      return null
    }
    const existing = this.dashboardFromRow(row)
    const now = new Date().toISOString()
    const nextUpdatedAt =
      now > existing.updatedAt ? now : new Date(Date.parse(existing.updatedAt) + 1).toISOString()
    const nextDescription = description === undefined ? existing.description : description
    const nextFilters = filters === undefined ? existing.filters : filters
    const nextWidgets = widgets === undefined ? existing.widgets : widgets
    try {
      this.run(
        `UPDATE dashboards
         SET title = ?, description = ?, filters_json = ?, widgets_json = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?`,
        title,
        nextDescription,
        JSON.stringify(nextFilters),
        JSON.stringify(nextWidgets),
        nextUpdatedAt,
        id,
        workspaceId,
      )
    } catch {
      throw new BiStoreError('DB_ERROR', 'Не удалось сохранить дашборд')
    }
    return {
      ...existing,
      title,
      description: nextDescription,
      filters: nextFilters,
      widgets: nextWidgets,
      updatedAt: nextUpdatedAt,
    }
  }

  deleteDashboard(id: string, workspaceId: string): boolean {
    if (typeof id !== 'string' || id.trim().length === 0) {
      return false
    }
    if (typeof workspaceId !== 'string' || workspaceId.trim().length === 0) {
      return false
    }
    return (
      this.run('DELETE FROM dashboards WHERE id = ? AND workspace_id = ?', id, workspaceId)
        .changes > 0
    )
  }

  private findDashboardRow(id: string, workspaceId: string): DashboardRow | undefined {
    return this.get<DashboardRow>(
      `SELECT id, workspace_id, title, description, filters_json, widgets_json,
              created_at, updated_at, created_by
       FROM dashboards
       WHERE id = ? AND workspace_id = ?`,
      id,
      workspaceId,
    )
  }

  private dashboardFromRow(row: DashboardRow): BiDashboardDefinition {
    let filters: BiFilterInput[]
    let widgets: BiWidgetDefinition[]
    try {
      const parsedFilters = JSON.parse(row.filters_json) as unknown
      const parsedWidgets = JSON.parse(row.widgets_json) as unknown
      if (!Array.isArray(parsedFilters) || !Array.isArray(parsedWidgets)) {
        throw new Error('invalid dashboard json')
      }
      filters = parsedFilters as BiFilterInput[]
      widgets = parsedWidgets as BiWidgetDefinition[]
    } catch {
      throw new BiStoreError('DB_ERROR', 'Повреждены данные дашборда в хранилище BI', 'dashboard')
    }
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      title: row.title,
      description: row.description,
      filters,
      widgets,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      createdBy: row.created_by,
    }
  }

  // ---------- Алерты ----------

  listAlertRules(workspaceId: string): BiAlertRule[] {
    const rows = this.all<AlertRuleRow>(
      `SELECT id, workspace_id, metric, threshold_pct, enabled, created_at, updated_at
       FROM alert_rules WHERE workspace_id = ? ORDER BY created_at ASC, id ASC`,
      workspaceId,
    )
    return rows.map((row) => this.alertRuleFromRow(row))
  }

  createAlertRule(workspaceId: string, input: BiAlertRuleInput): BiAlertRule {
    if (this.getWorkspace(workspaceId) === null) {
      throw new BiStoreError('WORKSPACE_NOT_FOUND', 'Пространство не найдено', 'workspaceId')
    }
    const metric = typeof input.metric === 'string' ? input.metric.trim() : ''
    if (metric.length === 0) {
      throw new BiStoreError('INVALID_INPUT', 'Не задан показатель оповещения', 'metric')
    }
    const thresholdPct = Number(input.thresholdPct)
    if (!Number.isFinite(thresholdPct) || thresholdPct < 0 || thresholdPct > 100) {
      throw new BiStoreError('INVALID_INPUT', 'Порог 0..100', 'thresholdPct')
    }
    const now = new Date().toISOString()
    const id = randomUUID()
    this.run(
      `INSERT INTO alert_rules (id, workspace_id, metric, threshold_pct, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id,
      workspaceId,
      metric,
      Math.round(thresholdPct),
      input.enabled === false ? 0 : 1,
      now,
      now,
    )
    return {
      id,
      workspaceId,
      metric,
      thresholdPct: Math.round(thresholdPct),
      enabled: input.enabled !== false,
      createdAt: now,
      updatedAt: now,
    }
  }

  updateAlertRule(
    id: string,
    workspaceId: string,
    input: Partial<BiAlertRuleInput>,
  ): BiAlertRule | null {
    const current = this.getAlertRule(id, workspaceId)
    if (current === null) {
      return null
    }
    const metric =
      typeof input.metric === 'string' && input.metric.trim().length > 0
        ? input.metric.trim()
        : current.metric
    const rawThreshold =
      input.thresholdPct === undefined ? current.thresholdPct : Number(input.thresholdPct)
    if (!Number.isFinite(rawThreshold) || rawThreshold < 0 || rawThreshold > 100) {
      throw new BiStoreError('INVALID_INPUT', 'Порог 0..100', 'thresholdPct')
    }
    const enabled = input.enabled === undefined ? current.enabled : input.enabled
    const now = new Date().toISOString()
    this.run(
      `UPDATE alert_rules SET metric = ?, threshold_pct = ?, enabled = ?, updated_at = ?
       WHERE id = ? AND workspace_id = ?`,
      metric,
      Math.round(rawThreshold),
      enabled ? 1 : 0,
      now,
      id,
      workspaceId,
    )
    return {
      ...current,
      metric,
      thresholdPct: Math.round(rawThreshold),
      enabled,
      updatedAt: now,
    }
  }

  getAlertRule(id: string, workspaceId: string): BiAlertRule | null {
    const row = this.get<AlertRuleRow>(
      `SELECT id, workspace_id, metric, threshold_pct, enabled, created_at, updated_at
       FROM alert_rules WHERE id = ? AND workspace_id = ?`,
      id,
      workspaceId,
    )
    return row ? this.alertRuleFromRow(row) : null
  }

  deleteAlertRule(id: string, workspaceId: string): boolean {
    return (
      this.run('DELETE FROM alert_rules WHERE id = ? AND workspace_id = ?', id, workspaceId)
        .changes > 0
    )
  }

  private alertRuleFromRow(row: AlertRuleRow): BiAlertRule {
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      metric: row.metric,
      thresholdPct: row.threshold_pct,
      enabled: row.enabled !== 0,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  listAlertDeliveries(workspaceId: string, limit = 20): BiAlertDelivery[] {
    const rows = this.all<AlertDeliveryRow>(
      `SELECT id, workspace_id, channel, status, detail, triggered_count, created_at
       FROM alert_deliveries WHERE workspace_id = ?
       ORDER BY created_at DESC, id DESC LIMIT ?`,
      workspaceId,
      Math.max(1, Math.min(100, Math.trunc(limit))),
    )
    return rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      channel: row.channel,
      status: row.status,
      detail: row.detail,
      triggeredCount: row.triggered_count,
      createdAt: row.created_at,
    }))
  }

  recordAlertDelivery(workspaceId: string, input: BiAlertDeliveryInput): BiAlertDelivery {
    const id = randomUUID()
    const createdAt = new Date().toISOString()
    const triggeredCount = Math.max(0, Math.trunc(input.triggeredCount))
    this.run(
      `INSERT INTO alert_deliveries
        (id, workspace_id, channel, status, detail, triggered_count, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id,
      workspaceId,
      input.channel,
      input.status,
      input.detail,
      triggeredCount,
      createdAt,
    )
    return {
      id,
      workspaceId,
      channel: input.channel,
      status: input.status,
      detail: input.detail,
      triggeredCount,
      createdAt,
    }
  }

  // ---------- Аудит ----------

  appendAudit(entry: BiAuditEntryInput): number {
    if (!isPlainObject(entry)) {
      throw new BiStoreError('INVALID_INPUT', 'Запись аудита должна быть объектом')
    }
    if (typeof entry.action !== 'string' || entry.action.trim().length === 0) {
      throw new BiStoreError('INVALID_INPUT', 'Не задано действие аудита', 'action')
    }
    const action = truncateAuditString(entry.action.trim(), AUDIT_MAX_ACTION, 'action') ?? ''
    let createdAt: string
    if (entry.createdAt === undefined || entry.createdAt === null) {
      createdAt = new Date().toISOString()
    } else if (typeof entry.createdAt === 'string' && entry.createdAt.trim().length > 0) {
      createdAt = entry.createdAt
    } else {
      throw new BiStoreError('INVALID_INPUT', 'Некорректное время записи аудита', 'createdAt')
    }

    const workspaceId = truncateAuditString(entry.workspaceId, AUDIT_MAX_IDENTIFIER, 'workspaceId')
    const userId = truncateAuditString(entry.userId, AUDIT_MAX_IDENTIFIER, 'userId')
    const login = truncateAuditString(entry.login, AUDIT_MAX_IDENTIFIER, 'login')
    const role = truncateAuditString(entry.role, AUDIT_MAX_ROLE, 'role')
    const metric = truncateAuditString(entry.metric, AUDIT_MAX_METRIC, 'metric')
    const question = truncateAuditString(entry.question, AUDIT_MAX_QUESTION, 'question')
    const sql = truncateAuditString(entry.sql, AUDIT_MAX_SQL, 'sql')
    const status = truncateAuditString(entry.status, AUDIT_MAX_STATUS, 'status')
    const detail = truncateAuditString(entry.detail, AUDIT_MAX_DETAIL, 'detail')
    const rowCount = auditNumberOrNull(entry.rowCount, 'rowCount')
    const ms = auditNumberOrNull(entry.ms, 'ms')

    const result = this.run(
      `INSERT INTO audit
        (created_at, workspace_id, user_id, login, role, action, metric, question,
         sql, status, row_count, ms, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      createdAt,
      workspaceId,
      userId,
      login,
      role,
      action,
      metric,
      question,
      sql,
      status,
      rowCount,
      ms,
      detail,
    )
    return Number(result.lastInsertRowid)
  }

  listAudit(workspaceId: string, limit?: number): BiAuditRecord[] {
    if (typeof workspaceId !== 'string') {
      throw new BiStoreError('INVALID_INPUT', 'Не задано рабочее пространство', 'workspaceId')
    }
    const rawLimit = limit === undefined || limit === null ? 50 : limit
    const finiteLimit =
      typeof rawLimit === 'number' && Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 50
    const clamped = Math.min(500, Math.max(1, finiteLimit))
    const rows = this.all<AuditRow>(
      `SELECT id, created_at, workspace_id, user_id, login, role, action, metric,
              question, sql, status, row_count, ms, detail
       FROM audit
       WHERE workspace_id = ?
       ORDER BY id DESC
       LIMIT ?`,
      workspaceId,
      clamped,
    )
    return rows.map((row) => ({
      id: row.id,
      createdAt: row.created_at,
      workspaceId: row.workspace_id,
      userId: row.user_id,
      login: row.login,
      role: row.role,
      action: row.action,
      metric: row.metric,
      question: row.question,
      sql: row.sql,
      status: row.status,
      rowCount: row.row_count,
      ms: row.ms,
      detail: row.detail,
    }))
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false
  }
  const code = (error as { code?: unknown }).code
  return code === 'SQLITE_CONSTRAINT_UNIQUE' || /UNIQUE constraint failed/i.test(error.message)
}
