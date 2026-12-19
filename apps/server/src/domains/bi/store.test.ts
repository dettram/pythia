import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'

import { BiStore, BiStoreError } from './store.js'
import type { BiFilterInput, BiRole, BiWidgetDefinition } from './types.js'

const dirs: string[] = []
const stores: BiStore[] = []

afterEach(() => {
  for (const store of stores.splice(0)) {
    store.close()
  }
  for (const dir of dirs.splice(0)) {
    // На Windows свежий sqlite-файл в %TEMP% может быть кратко занят сканером:
    // уборка временного каталога не должна ронять пройденный тест.
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 })
    } catch {
      // каталог остался в %TEMP% — ОС освободит его позже
    }
  }
})

function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pythia-bi-store-'))
  dirs.push(dir)
  return join(dir, 'bi-meta.sqlite')
}

function openStore(
  dbPath: string = tempDbPath(),
  options?: { sessionTtlMs?: number },
): { store: BiStore; dbPath: string } {
  const store = new BiStore(dbPath, options)
  stores.push(store)
  return { store, dbPath }
}

function expectStoreError(
  action: () => unknown,
  code: BiStoreError['code'],
  field?: string,
): BiStoreError {
  try {
    action()
  } catch (error) {
    expect(error).toBeInstanceOf(BiStoreError)
    const storeError = error as BiStoreError
    expect(storeError.code).toBe(code)
    if (field !== undefined) {
      expect(storeError.field).toBe(field)
    }
    return storeError
  }
  throw new Error('Ожидалась ошибка BiStoreError')
}

const USER_KEYS = ['createdAt', 'id', 'login', 'name', 'role', 'workspaceId']
const AUTH_KEYS = ['id', 'login', 'name', 'role', 'workspaceId']

const SAMPLE_WIDGET: BiWidgetDefinition = {
  id: 'w1',
  title: 'Выручка',
  kind: 'kpi',
  size: 'half',
  query: {
    metric: 'sales.revenue',
    period: { kind: 'lastDays', days: 7 },
    filters: [{ dimension: 'region', values: ['moscow'] }],
    groupBy: 'region',
    limit: 5,
  },
}

const SAMPLE_FILTERS: BiFilterInput[] = [{ dimension: 'region', values: ['moscow', 'spb'] }]

describe('BiStore: инициализация', () => {
  it('создаёт каталог и файл, заводит только пространство default и 0 пользователей', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pythia-bi-store-'))
    dirs.push(dir)
    const dbPath = join(dir, 'nested', 'meta', 'bi.sqlite')
    const { store } = openStore(dbPath)

    expect(existsSync(dbPath)).toBe(true)
    expect(store.listWorkspaces()).toHaveLength(1)
    const workspace = store.listWorkspaces()[0]
    expect(workspace?.id).toBe('default')
    expect(workspace?.name).toBe('Основное')
    expect(Number.isFinite(Date.parse(workspace?.createdAt ?? ''))).toBe(true)
    expect(store.getWorkspace('default')).toEqual(workspace)
    expect(store.getWorkspace('missing')).toBeNull()
    expect(store.countUsers()).toBe(0)
    expect(store.listUsers()).toEqual([])
    expect(store.listUsers('default')).toEqual([])
  })

  it('работает в памяти и не создаёт пользователей по умолчанию', () => {
    const store = new BiStore(':memory:')
    stores.push(store)
    expect(store.getWorkspace('default')?.name).toBe('Основное')
    expect(store.countUsers()).toBe(0)
    store.close()
  })

  it('отклоняет некорректный срок жизни сессии по умолчанию', () => {
    expectStoreError(
      () => new BiStore(tempDbPath(), { sessionTtlMs: 0 }),
      'INVALID_INPUT',
      'sessionTtlMs',
    )
    expectStoreError(
      () => new BiStore(tempDbPath(), { sessionTtlMs: Number.NaN }),
      'INVALID_INPUT',
      'sessionTtlMs',
    )
  })
})

describe('BiStore: рабочие пространства', () => {
  it('создаёт пространство со slug-id, нормализует имя и проверяет уникальность', () => {
    const { store } = openStore()
    const created = store.createWorkspace('  Продажи  ')
    expect(created.id).toBe('prodazhi')
    expect(created.name).toBe('Продажи')
    expect(Number.isFinite(Date.parse(created.createdAt))).toBe(true)
    expect(store.getWorkspace(created.id)).toEqual(created)

    expectStoreError(() => store.createWorkspace('Продажи'), 'WORKSPACE_EXISTS', 'name')
    expectStoreError(() => store.createWorkspace('  продажи '), 'WORKSPACE_EXISTS', 'name')

    const second = store.createWorkspace('Sales')
    expect(second.id).toBe('sales')
    const third = store.createWorkspace('Sales!')
    expect(third.id).toBe('sales-2')
    expect(new Set([created.id, second.id, third.id]).size).toBe(3)

    const names = store.listWorkspaces().map((workspace) => workspace.name)
    expect(names).toEqual(['Основное', 'Продажи', 'Sales', 'Sales!'])
  })

  it('валидирует имя пространства', () => {
    const { store } = openStore()
    expectStoreError(() => store.createWorkspace(''), 'INVALID_INPUT', 'name')
    expectStoreError(() => store.createWorkspace('   '), 'INVALID_INPUT', 'name')
    expectStoreError(() => store.createWorkspace('x'.repeat(81)), 'INVALID_INPUT', 'name')
    expectStoreError(() => store.createWorkspace(123 as unknown as string), 'INVALID_INPUT', 'name')
  })
})

describe('BiStore: пользователи и пароли', () => {
  it('создаёт пользователя, нормализует логин/имя и не возвращает секреты', () => {
    const { store } = openStore()
    const password = 'TopSecret-Pa55'
    const user = store.createUser({
      workspaceId: 'default',
      login: '  Analyst.One@Example.COM ',
      name: '  Анна  ',
      password,
      role: 'analyst',
    })

    expect(user.login).toBe('analyst.one@example.com')
    expect(user.name).toBe('Анна')
    expect(user.role).toBe('analyst')
    expect(user.workspaceId).toBe('default')
    expect(user.id.length).toBeGreaterThan(0)
    expect(Number.isFinite(Date.parse(user.createdAt))).toBe(true)
    expect(Object.keys(user).sort()).toEqual(USER_KEYS)
    expect(JSON.stringify(user)).not.toContain(password)
    expect(JSON.stringify(user)).not.toMatch(/password|salt|hash/i)

    expect(store.countUsers()).toBe(1)
    expect(store.listUsers()).toHaveLength(1)
    expect(store.listUsers('default')).toHaveLength(1)
    expect(store.listUsers('other')).toEqual([])
    expect(store.findUserByLogin(' ANALYST.ONE@example.com ')).toEqual(user)
    expect(store.findUserByLogin('nobody')).toBeNull()
    expect(store.findUserById(user.id)).toEqual(user)
    expect(store.findUserById('missing')).toBeNull()

    for (const record of [
      store.listUsers()[0],
      store.findUserByLogin(user.login),
      store.findUserById(user.id),
    ]) {
      expect(Object.keys(record ?? {}).sort()).toEqual(USER_KEYS)
      expect(JSON.stringify(record)).not.toContain(password)
    }

    expectStoreError(
      () =>
        store.createUser({
          workspaceId: 'default',
          login: 'ANALYST.ONE@example.com',
          name: 'Дубль',
          password: 'AnotherPass1!',
          role: 'viewer',
        }),
      'LOGIN_TAKEN',
      'login',
    )
  })

  it('валидирует входные данные пользователя и не светит пароль в ошибках', () => {
    const { store } = openStore()
    const base = {
      workspaceId: 'default',
      login: 'valid.login',
      name: 'Иван',
      password: 'CorrectHorse1',
      role: 'viewer' as BiRole,
    }
    expectStoreError(
      () => store.createUser({ ...base, workspaceId: 'missing' }),
      'WORKSPACE_NOT_FOUND',
      'workspaceId',
    )
    expectStoreError(
      () => store.createUser({ ...base, workspaceId: '' }),
      'INVALID_INPUT',
      'workspaceId',
    )
    expectStoreError(() => store.createUser({ ...base, login: 'ab' }), 'INVALID_INPUT', 'login')
    expectStoreError(
      () => store.createUser({ ...base, login: 'bad login!' }),
      'INVALID_INPUT',
      'login',
    )
    expectStoreError(
      () => store.createUser({ ...base, login: 'x'.repeat(65) }),
      'INVALID_INPUT',
      'login',
    )
    expectStoreError(() => store.createUser({ ...base, name: '' }), 'INVALID_INPUT', 'name')
    expectStoreError(
      () => store.createUser({ ...base, name: 'x'.repeat(81) }),
      'INVALID_INPUT',
      'name',
    )
    const weakError = expectStoreError(
      () => store.createUser({ ...base, password: 'short' }),
      'INVALID_INPUT',
      'password',
    )
    expect(weakError.message).not.toContain('short')
    expectStoreError(
      () => store.createUser({ ...base, role: 'admin' as unknown as BiRole }),
      'INVALID_INPUT',
      'role',
    )
    expect(store.countUsers()).toBe(0)
  })

  it('проверяет пароль через timingSafeEqual и не различает причины отказа', () => {
    const { store } = openStore()
    const user = store.createUser({
      workspaceId: 'default',
      login: 'alice',
      name: 'Алиса',
      password: 'CorrectHorse1',
      role: 'owner',
    })

    const ok = store.verifyPassword('ALICE', 'CorrectHorse1')
    expect(ok).toEqual(user)
    expect(Object.keys(ok ?? {}).sort()).toEqual(USER_KEYS)
    expect(JSON.stringify(ok)).not.toContain('CorrectHorse1')

    expect(store.verifyPassword('alice', 'WrongHorse1')).toBeNull()
    expect(store.verifyPassword('unknown-user', 'WrongHorse1')).toBeNull()
    expect(store.verifyPassword('alice', '')).toBeNull()
    expect(store.verifyPassword('', 'CorrectHorse1')).toBeNull()
  })

  it('меняет роль пользователя и проверяет допустимые роли', () => {
    const { store } = openStore()
    const user = store.createUser({
      workspaceId: 'default',
      login: 'viewer',
      name: 'Наблюдатель',
      password: 'CorrectHorse1',
      role: 'viewer',
    })

    const updated = store.setUserRole(user.id, 'analyst')
    expect(updated?.role).toBe('analyst')
    expect(store.findUserById(user.id)?.role).toBe('analyst')
    expect(store.setUserRole('missing', 'viewer')).toBeNull()
    expectStoreError(
      () => store.setUserRole(user.id, 'root' as unknown as BiRole),
      'INVALID_INPUT',
      'role',
    )
  })
})

describe('BiStore: сессии', () => {
  function createUser(store: BiStore): { id: string; login: string; name: string } {
    return store.createUser({
      workspaceId: 'default',
      login: 'analyst',
      name: 'Аналитик',
      password: 'CorrectHorse1',
      role: 'analyst',
    })
  }

  it('создаёт сессию, аутентифицирует, удаляет и отклоняет битые токены', () => {
    const { store } = openStore()
    const user = createUser(store)

    const session = store.createSession(user.id)
    expect(session.token).toMatch(/^[0-9a-f]{64}$/)
    const ttl = Date.parse(session.expiresAt) - Date.now()
    expect(ttl).toBeGreaterThan(6.99 * 24 * 60 * 60 * 1000)
    expect(ttl).toBeLessThan(7.01 * 24 * 60 * 60 * 1000)

    const auth = store.authenticate(session.token)
    expect(auth).toEqual({
      id: user.id,
      workspaceId: 'default',
      login: 'analyst',
      name: 'Аналитик',
      role: 'analyst',
    })
    expect(Object.keys(auth ?? {}).sort()).toEqual(AUTH_KEYS)
    expect(JSON.stringify(auth)).not.toContain(session.token)

    expect(store.authenticate('')).toBeNull()
    expect(store.authenticate('not-a-token')).toBeNull()
    expect(store.authenticate('a'.repeat(64))).toBeNull()
    expect(store.authenticate(`${session.token}0`)).toBeNull()

    expect(store.deleteSession(session.token)).toBe(true)
    expect(store.deleteSession(session.token)).toBe(false)
    expect(store.authenticate(session.token)).toBeNull()
    expect(store.deleteSession('')).toBe(false)
    expect(store.deleteSession('garbage')).toBe(false)

    expectStoreError(() => store.createSession('missing-user'), 'USER_NOT_FOUND', 'userId')
  })

  it('поддерживает свой TTL сессии, удаляет просроченные и чистит их', () => {
    const { store } = openStore()
    const user = createUser(store)

    const short = store.createSession(user.id, 60_000)
    const delta = Date.parse(short.expiresAt) - Date.now()
    expect(delta).toBeGreaterThan(59_000)
    expect(delta).toBeLessThan(60_500)
    expect(store.authenticate(short.token)).not.toBeNull()

    const expired = store.createSession(user.id, -1000)
    expect(store.authenticate(expired.token)).toBeNull()

    const zeroTtl = store.createSession(user.id, 0)
    expect(store.authenticate(zeroTtl.token)).toBeNull()

    const valid = store.createSession(user.id, 60_000)
    const expiredForCleanup = store.createSession(user.id, -5)
    expect(store.cleanupSessions()).toBe(1)
    expect(store.cleanupSessions()).toBe(0)
    expect(store.authenticate(valid.token)).not.toBeNull()
    expect(store.authenticate(expiredForCleanup.token)).toBeNull()
    expect(store.authenticate(short.token)).not.toBeNull()

    expectStoreError(() => store.createSession(user.id, Number.NaN), 'INVALID_INPUT', 'ttlMs')
  })

  it('берёт TTL по умолчанию из options', () => {
    const { store } = openStore(tempDbPath(), { sessionTtlMs: 60_000 })
    const user = createUser(store)
    const session = store.createSession(user.id)
    const delta = Date.parse(session.expiresAt) - Date.now()
    expect(delta).toBeGreaterThan(59_000)
    expect(delta).toBeLessThan(60_500)
  })

  it('хранит в базе только sha256 токена и scrypt-хеш пароля', () => {
    const { store, dbPath } = openStore()
    const password = 'CorrectHorse1'
    const user = store.createUser({
      workspaceId: 'default',
      login: 'security',
      name: 'Безопасник',
      password,
      role: 'owner',
    })
    const session = store.createSession(user.id)
    store.close()

    const raw = new Database(dbPath, { readonly: true })
    try {
      const userRow = raw
        .prepare('SELECT login, password_hash, password_salt FROM users WHERE id = ?')
        .get(user.id) as { login: string; password_hash: string; password_salt: string }
      expect(userRow.login).toBe('security')
      expect(userRow.password_hash).not.toBe(password)
      expect(userRow.password_hash).toMatch(/^[0-9a-f]{128}$/)
      expect(userRow.password_salt).toMatch(/^[0-9a-f]{32}$/)
      expect(JSON.stringify(userRow)).not.toContain(password)

      const sessionRow = raw.prepare('SELECT token_hash FROM sessions').get() as {
        token_hash: string
      }
      const expectedHash = createHash('sha256').update(session.token, 'utf8').digest('hex')
      expect(sessionRow.token_hash).toBe(expectedHash)
      expect(sessionRow.token_hash).not.toBe(session.token)
      expect(JSON.stringify(sessionRow)).not.toContain(session.token)
    } finally {
      raw.close()
    }

    const reopened = new BiStore(dbPath)
    stores.push(reopened)
    expect(reopened.authenticate(session.token)).not.toBeNull()
    expect(reopened.verifyPassword('security', password)).not.toBeNull()
  })
})

describe('BiStore: дашборды', () => {
  it('создаёт, читает, обновляет и удаляет дашборд с базовой валидацией', () => {
    const { store } = openStore()

    const minimal = store.createDashboard('default', { title: '  Обзор продаж  ' })
    expect(minimal.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(minimal.title).toBe('Обзор продаж')
    expect(minimal.description).toBeNull()
    expect(minimal.filters).toEqual([])
    expect(minimal.widgets).toEqual([])
    expect(minimal.createdBy).toBeNull()
    expect(minimal.workspaceId).toBe('default')
    expect(minimal.createdAt).toBe(minimal.updatedAt)
    expect(Number.isFinite(Date.parse(minimal.createdAt))).toBe(true)

    const full = store.createDashboard('default', {
      id: 'sales-board',
      title: 'Продажи',
      description: 'Основные показатели',
      filters: SAMPLE_FILTERS,
      widgets: [SAMPLE_WIDGET],
      createdBy: 'user-1',
    })
    expect(full).toEqual({
      id: 'sales-board',
      workspaceId: 'default',
      title: 'Продажи',
      description: 'Основные показатели',
      filters: SAMPLE_FILTERS,
      widgets: [SAMPLE_WIDGET],
      createdAt: full.createdAt,
      updatedAt: full.createdAt,
      createdBy: 'user-1',
    })
    expect(store.getDashboard('sales-board', 'default')).toEqual(full)
    expect(store.getDashboard('missing', 'default')).toBeNull()

    expectStoreError(
      () => store.createDashboard('default', { id: 'sales-board', title: 'Дубль' }),
      'DASHBOARD_EXISTS',
      'id',
    )
    expectStoreError(
      () => store.createDashboard('missing', { title: 'Нет места' }),
      'WORKSPACE_NOT_FOUND',
      'workspaceId',
    )
    expectStoreError(
      () => store.createDashboard('default', { title: '   ' }),
      'INVALID_INPUT',
      'title',
    )
    expectStoreError(
      () => store.createDashboard('default', { title: 'x'.repeat(121) }),
      'INVALID_INPUT',
      'title',
    )
    expectStoreError(
      () =>
        store.createDashboard('default', {
          title: 'Плохие фильтры',
          filters: 'bad' as unknown as BiFilterInput[],
        }),
      'INVALID_INPUT',
      'filters',
    )
    expectStoreError(
      () =>
        store.createDashboard('default', {
          title: 'Плохие фильтры',
          filters: [{ dimension: '', values: [] }],
        }),
      'INVALID_INPUT',
      'filters',
    )
    expectStoreError(
      () =>
        store.createDashboard('default', {
          title: 'Плохие фильтры',
          filters: [{ dimension: 'region', values: [1 as unknown as string] }],
        }),
      'INVALID_INPUT',
      'filters',
    )
    expectStoreError(
      () =>
        store.createDashboard('default', {
          title: 'Плохие виджеты',
          widgets: [
            {
              ...SAMPLE_WIDGET,
              kind: 'donut' as unknown as BiWidgetDefinition['kind'],
            },
          ],
        }),
      'INVALID_INPUT',
      'widgets',
    )
    expectStoreError(
      () =>
        store.createDashboard('default', {
          title: 'Плохие виджеты',
          widgets: [
            {
              ...SAMPLE_WIDGET,
              size: 'third' as unknown as BiWidgetDefinition['size'],
            },
          ],
        }),
      'INVALID_INPUT',
      'widgets',
    )
    expectStoreError(
      () =>
        store.createDashboard('default', {
          title: 'Плохие виджеты',
          widgets: [
            {
              ...SAMPLE_WIDGET,
              query: [] as unknown as BiWidgetDefinition['query'],
            },
          ],
        }),
      'INVALID_INPUT',
      'widgets',
    )
    expectStoreError(
      () =>
        store.createDashboard('default', {
          title: 'Плохие виджеты',
          widgets: [
            {
              ...SAMPLE_WIDGET,
              query: null as unknown as BiWidgetDefinition['query'],
            },
          ],
        }),
      'INVALID_INPUT',
      'widgets',
    )
    expectStoreError(
      () =>
        store.createDashboard('default', {
          title: 'Плохие виджеты',
          widgets: [{ ...SAMPLE_WIDGET, id: '  ' }],
        }),
      'INVALID_INPUT',
      'widgets',
    )
    expectStoreError(
      () =>
        store.createDashboard('default', {
          title: 'Плохие виджеты',
          widgets: [{ ...SAMPLE_WIDGET, title: '' }],
        }),
      'INVALID_INPUT',
      'widgets',
    )

    const updated = store.updateDashboard(minimal.id, 'default', {
      title: '  Новый обзор  ',
      description: 'Описание',
      filters: SAMPLE_FILTERS,
      widgets: [SAMPLE_WIDGET],
    })
    expect(updated).not.toBeNull()
    expect(updated?.title).toBe('Новый обзор')
    expect(updated?.description).toBe('Описание')
    expect(updated?.filters).toEqual(SAMPLE_FILTERS)
    expect(updated?.widgets).toEqual([SAMPLE_WIDGET])
    expect(updated?.createdAt).toBe(minimal.createdAt)
    expect(updated?.createdBy).toBeNull()
    expect(Date.parse(updated?.updatedAt ?? '')).toBeGreaterThan(Date.parse(minimal.updatedAt))

    const list = store.listDashboards('default')
    expect(list.map((entry) => entry.id)).toEqual([minimal.id, 'sales-board'])
    expect(list[0]?.updatedAt && list[1]?.updatedAt).toBeTruthy()
    expect(list[0]?.updatedAt.localeCompare(list[1]?.updatedAt ?? '')).toBeGreaterThanOrEqual(0)

    const titleOnly = store.updateDashboard(minimal.id, 'default', { title: 'Только название' })
    expect(titleOnly?.title).toBe('Только название')
    expect(titleOnly?.description).toBe('Описание')
    expect(titleOnly?.filters).toEqual(SAMPLE_FILTERS)
    expect(titleOnly?.widgets).toEqual([SAMPLE_WIDGET])

    const cleared = store.updateDashboard(minimal.id, 'default', {
      title: 'Только название',
      description: null,
    })
    expect(cleared?.description).toBeNull()

    expect(store.updateDashboard('missing', 'default', { title: 'Нет такого' })).toBeNull()
    expectStoreError(
      () => store.updateDashboard(minimal.id, 'default', { title: '' }),
      'INVALID_INPUT',
      'title',
    )
    expectStoreError(
      () =>
        store.updateDashboard(minimal.id, 'default', {
          title: 'Плохие фильтры',
          filters: 'bad' as unknown as BiFilterInput[],
        }),
      'INVALID_INPUT',
      'filters',
    )

    expect(store.deleteDashboard('missing', 'default')).toBe(false)
    expect(store.deleteDashboard(minimal.id, 'default')).toBe(true)
    expect(store.deleteDashboard(minimal.id, 'default')).toBe(false)
    expect(store.getDashboard(minimal.id, 'default')).toBeNull()
    expect(store.listDashboards('default').map((entry) => entry.id)).toEqual(['sales-board'])
  })

  it('изолирует дашборды по рабочим пространствам', () => {
    const { store } = openStore()
    const workspace = store.createWorkspace('Продажи')
    const own = store.createDashboard('default', { id: 'own', title: 'Общий' })
    const foreign = store.createDashboard(workspace.id, { id: 'foreign', title: 'Чужой' })

    expect(store.listDashboards('default').map((entry) => entry.id)).toEqual([own.id])
    expect(store.listDashboards(workspace.id).map((entry) => entry.id)).toEqual([foreign.id])
    expect(store.getDashboard(foreign.id, 'default')).toBeNull()
    expect(store.getDashboard(own.id, workspace.id)).toBeNull()
    expect(store.updateDashboard(foreign.id, 'default', { title: 'Захват' })).toBeNull()
    expect(store.deleteDashboard(foreign.id, 'default')).toBe(false)
    expect(store.getDashboard(foreign.id, workspace.id)?.title).toBe('Чужой')

    expectStoreError(
      () => store.createDashboard(workspace.id, { id: 'own', title: 'Дубль id' }),
      'DASHBOARD_EXISTS',
      'id',
    )
  })
})

describe('BiStore: аудит', () => {
  const baseEntry = {
    workspaceId: 'default',
    userId: null,
    login: null,
    role: null,
    action: 'query',
    metric: null,
    question: null,
    sql: null,
    status: null,
    rowCount: null,
    ms: null,
    detail: null,
  } as const

  it('добавляет записи, допускает null, сохраняет createdAt и читает в обратном порядке', () => {
    const { store } = openStore()

    const firstId = store.appendAudit({
      workspaceId: 'default',
      userId: 'u1',
      login: 'alice',
      role: 'analyst',
      action: 'query',
      metric: 'sales.revenue',
      question: 'Выручка за месяц?',
      sql: 'SELECT 1',
      status: 'answer',
      rowCount: 10,
      ms: 12,
      detail: 'ok',
    })
    const secondId = store.appendAudit({ ...baseEntry, action: 'login' })
    const thirdId = store.appendAudit({
      ...baseEntry,
      action: 'export',
      createdAt: '2026-12-17T00:00:00.000Z',
    })
    expect(firstId).toBe(1)
    expect(secondId).toBe(2)
    expect(thirdId).toBe(3)

    const records = store.listAudit('default')
    expect(records.map((record) => record.id)).toEqual([3, 2, 1])

    const newest = records[0]
    expect(Object.keys(newest ?? {}).includes('createdAt')).toBe(true)
    expect(newest?.createdAt).toBe('2026-12-17T00:00:00.000Z')
    expect(newest?.workspaceId).toBe('default')
    expect(newest?.action).toBe('export')
    expect(newest?.metric).toBeNull()
    expect(newest?.question).toBeNull()
    expect(newest?.sql).toBeNull()
    expect(newest?.status).toBeNull()
    expect(newest?.rowCount).toBeNull()
    expect(newest?.ms).toBeNull()
    expect(newest?.detail).toBeNull()

    const middle = records[1]
    expect(Number.isFinite(Date.parse(middle?.createdAt ?? ''))).toBe(true)
    expect(middle?.action).toBe('login')

    const oldest = records[2]
    expect(oldest).toEqual({
      id: firstId,
      createdAt: oldest?.createdAt,
      workspaceId: 'default',
      userId: 'u1',
      login: 'alice',
      role: 'analyst',
      action: 'query',
      metric: 'sales.revenue',
      question: 'Выручка за месяц?',
      sql: 'SELECT 1',
      status: 'answer',
      rowCount: 10,
      ms: 12,
      detail: 'ok',
    })

    expect(store.listAudit('default', 2).map((record) => record.id)).toEqual([3, 2])
    expect(store.listAudit('default', 0).map((record) => record.id)).toEqual([3])
    expect(store.listAudit('default', -5).map((record) => record.id)).toEqual([3])
    expect(store.listAudit('default', 1000)).toHaveLength(3)
    expect(store.listAudit('default', Number.NaN)).toHaveLength(3)
    expect(store.listAudit('other')).toEqual([])
  })

  it('обрезает длинные question/sql/detail и проверяет поля', () => {
    const { store } = openStore()
    store.appendAudit({
      ...baseEntry,
      action: 'query',
      question: 'q'.repeat(3000),
      sql: 's'.repeat(5000),
      detail: 'd'.repeat(6000),
    })
    const [record] = store.listAudit('default')
    expect(record?.question?.length).toBeLessThanOrEqual(2000)
    expect(record?.sql?.length).toBeLessThanOrEqual(4000)
    expect(record?.detail?.length).toBeLessThanOrEqual(4000)
    expect(record?.question?.endsWith('…')).toBe(true)
    expect(record?.sql?.startsWith('ssss')).toBe(true)
    expect(record?.detail?.startsWith('dddd')).toBe(true)

    expectStoreError(
      () => store.appendAudit({ ...baseEntry, action: '   ' }),
      'INVALID_INPUT',
      'action',
    )
    expectStoreError(
      () =>
        store.appendAudit({
          ...baseEntry,
          sql: 123 as unknown as string,
        }),
      'INVALID_INPUT',
      'sql',
    )
    expectStoreError(
      () =>
        store.appendAudit({
          ...baseEntry,
          rowCount: '10' as unknown as number,
        }),
      'INVALID_INPUT',
      'rowCount',
    )
  })

  it('изолирует журнал по workspace и уважает верхний предел 500', () => {
    const { store } = openStore()
    for (let index = 0; index < 505; index += 1) {
      store.appendAudit({ ...baseEntry, workspaceId: 'bulk', action: 'query', ms: index })
    }
    store.appendAudit({ ...baseEntry, workspaceId: 'other', action: 'export' })

    expect(store.listAudit('bulk', 1000)).toHaveLength(500)
    expect(store.listAudit('other')).toHaveLength(1)
    expect(store.listAudit('bulk', 1)[0]?.ms).toBe(504)
  })
})

describe('BiStore: переоткрытие и закрытие', () => {
  it('сохраняет данные между открытиями и безопасно закрывается повторно', () => {
    const { store, dbPath } = openStore()
    const workspace = store.createWorkspace('Отчётность')
    const user = store.createUser({
      workspaceId: workspace.id,
      login: 'report.user',
      name: 'Пользователь',
      password: 'CorrectHorse1',
      role: 'viewer',
    })
    const session = store.createSession(user.id)
    const dashboard = store.createDashboard(workspace.id, {
      title: 'Дашборд',
      createdBy: user.id,
    })
    const auditId = store.appendAudit({
      workspaceId: workspace.id,
      userId: user.id,
      login: user.login,
      role: user.role,
      action: 'query',
      metric: null,
      question: null,
      sql: null,
      status: 'answer',
      rowCount: 1,
      ms: 1,
      detail: null,
    })

    store.close()
    expect(() => store.close()).not.toThrow()
    expectStoreError(() => store.countUsers(), 'DB_CLOSED')
    expectStoreError(() => store.listWorkspaces(), 'DB_CLOSED')

    const reopened = new BiStore(dbPath)
    stores.push(reopened)
    expect(reopened.listWorkspaces().map((entry) => entry.id)).toEqual(['default', workspace.id])
    expect(reopened.countUsers()).toBe(1)
    expect(reopened.findUserByLogin('report.user')).toEqual(user)
    expect(reopened.verifyPassword('report.user', 'CorrectHorse1')).toEqual(user)
    expect(reopened.authenticate(session.token)).toEqual({
      id: user.id,
      workspaceId: workspace.id,
      login: user.login,
      name: user.name,
      role: user.role,
    })
    expect(reopened.getDashboard(dashboard.id, workspace.id)).toEqual(dashboard)
    expect(reopened.listAudit(workspace.id)).toHaveLength(1)
    expect(reopened.listAudit(workspace.id)[0]?.id).toBe(auditId)
  })
})
