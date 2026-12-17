import { existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import process from 'node:process'

// better-sqlite3 — зависимость @pythia/server: разрешаем от её package.json,
// чтобы скрипт работал и из репозитория, и из образа (тот же node_modules).
const require = createRequire(new URL('../apps/server/package.json', import.meta.url))
const Database = require('better-sqlite3')

/**
 * Резервная копия баз Pythia.
 *
 * Консистентная копия через backup() better-sqlite3 (API онлайн-копии SQLite:
 * источник может работать во время копирования, WAL не мешает), затем
 * проверка целостности копии — PRAGMA integrity_check.
 *
 * Копируются:
 *   - основная база Pythia (PYTHIA_DB_PATH, по умолчанию apps/server/data/pythia.db);
 *   - метабаза BI (BI_META_DB_PATH; если не задана — bi-meta.sqlite рядом с
 *     основной базой или с реестром BI_REGISTRY_PATH), если файл существует:
 *     пользователи, сессии, дашборды и аудит BI не должны теряться вместе с узлом.
 *
 * Пути — из окружения, по умолчанию как у разработки:
 *   PYTHIA_DB_PATH     — файл базы    (apps/server/data/pythia.db)
 *   BI_META_DB_PATH    — метабаза BI  (bi-meta.sqlite рядом с реестром/базой)
 *   BI_REGISTRY_PATH   — реестр BI    (для определения каталога метабазы)
 *   PYTHIA_BACKUP_DIR  — папка копий  (backups/ рядом с корнем репозитория)
 * Копии: pythia-<дата>-<время>.sqlite и bi-meta-<дата>-<время>.sqlite
 * (локальное время, без двоеточий — Windows).
 */

const DEFAULT_DB_PATH = fileURLToPath(new URL('../apps/server/data/pythia.db', import.meta.url))

const dbPath = resolve(process.env.PYTHIA_DB_PATH ?? DEFAULT_DB_PATH)
const backupDir = process.env.PYTHIA_BACKUP_DIR
  ? resolve(process.env.PYTHIA_BACKUP_DIR)
  : resolve('backups')

function biMetaPath() {
  if (process.env.BI_META_DB_PATH != null && process.env.BI_META_DB_PATH.trim() !== '') {
    return { path: resolve(process.env.BI_META_DB_PATH.trim()), configured: true }
  }
  if (process.env.BI_REGISTRY_PATH != null && process.env.BI_REGISTRY_PATH.trim() !== '') {
    const registryPath = resolve(process.env.BI_REGISTRY_PATH.trim())
    return { path: join(dirname(registryPath), 'bi-meta.sqlite'), configured: false }
  }
  return { path: join(dirname(dbPath), 'bi-meta.sqlite'), configured: false }
}

/** Локальные дата и время без двоеточий: 2026-12-08_14-30-05. */
function stamp(date) {
  const pad = (value) => String(value).padStart(2, '0')
  return [
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`,
  ].join('_')
}

/**
 * Онлайн-копия одной SQLite-базы только на чтение с проверкой integrity_check.
 * Возвращает размер копии в мегабайтах.
 */
async function backupSqlite(sourcePath, target) {
  const source = new Database(sourcePath, { readonly: true, fileMustExist: true })
  try {
    await source.backup(target)
  } finally {
    source.close()
  }

  const copy = new Database(target, { readonly: true, immutable: true })
  let integrity
  try {
    integrity = copy.pragma('integrity_check', { simple: true })
  } finally {
    copy.close()
  }

  for (const suffix of ['-wal', '-shm', '-journal']) {
    const sidecar = `${target}${suffix}`
    if (existsSync(sidecar)) {
      unlinkSync(sidecar)
    }
  }
  if (integrity !== 'ok') {
    console.error(`BACKUP FAILED: integrity_check копии вернул ${JSON.stringify(integrity)}`)
    process.exit(1)
  }
  return (statSync(target).size / 1024 / 1024).toFixed(1)
}

async function main() {
  const meta = biMetaPath()
  if (meta.configured && !existsSync(meta.path)) {
    console.error(`BACKUP FAILED: метабаза BI не найдена по BI_META_DB_PATH: ${meta.path}`)
    process.exit(1)
  }
  mkdirSync(backupDir, { recursive: true })
  const stampText = stamp(new Date())
  const target = join(backupDir, `pythia-${stampText}.sqlite`)
  const sizeMb = await backupSqlite(dbPath, target)
  console.log(`BACKUP OK: ${target} (${sizeMb} МБ), integrity_check: ok`)

  if (existsSync(meta.path)) {
    const metaTarget = join(backupDir, `bi-meta-${stampText}.sqlite`)
    const metaSizeMb = await backupSqlite(meta.path, metaTarget)
    console.log(`BACKUP OK: ${metaTarget} (${metaSizeMb} МБ), integrity_check: ok`)
  } else {
    console.log('BACKUP SKIP: bi-meta.sqlite не найдена (BI ещё не создавал метаданные)')
  }
}

main().catch((error) => {
  console.error(`BACKUP FAILED: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
