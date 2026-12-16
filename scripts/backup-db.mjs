import { existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import process from 'node:process'

// better-sqlite3 — зависимость @pythia/server: разрешаем от её package.json,
// чтобы скрипт работал и из репозитория, и из образа (тот же node_modules).
const require = createRequire(new URL('../apps/server/package.json', import.meta.url))
const Database = require('better-sqlite3')

/**
 * Резервная копия базы Pythia.
 *
 * Консистентная копия через backup() better-sqlite3 (API онлайн-копии SQLite:
 * источник может работать во время копирования, WAL не мешает), затем
 * проверка целостности копии — PRAGMA integrity_check.
 *
 * Пути — из окружения, по умолчанию как у разработки:
 *   PYTHIA_DB_PATH     — файл базы    (apps/server/data/pythia.db)
 *   PYTHIA_BACKUP_DIR  — папка копий  (backups/ рядом с корнем репозитория)
 * Копия: pythia-<дата>-<время>.sqlite (локальное время, без двоеточий — Windows).
 */

const DEFAULT_DB_PATH = fileURLToPath(new URL('../apps/server/data/pythia.db', import.meta.url))

const dbPath = resolve(process.env.PYTHIA_DB_PATH ?? DEFAULT_DB_PATH)
const backupDir = process.env.PYTHIA_BACKUP_DIR
  ? resolve(process.env.PYTHIA_BACKUP_DIR)
  : resolve('backups')

/** Локальные дата и время без двоеточий: 2026-12-08_14-30-05. */
function stamp(date) {
  const pad = (value) => String(value).padStart(2, '0')
  return [
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`,
  ].join('_')
}

async function main() {
  mkdirSync(backupDir, { recursive: true })
  const target = join(backupDir, `pythia-${stamp(new Date())}.sqlite`)

  // Только чтение: копия не должна ничего менять в живой базе.
  const source = new Database(dbPath, { readonly: true, fileMustExist: true })
  try {
    await source.backup(target)
  } finally {
    source.close()
  }

  // Проверка целостности копии: открываем отдельно и читаем integrity_check.
  // immutable — не создавать рядом с копией пустые -wal/-shm.
  const copy = new Database(target, { readonly: true, immutable: true })
  let integrity
  try {
    integrity = copy.pragma('integrity_check', { simple: true })
  } finally {
    copy.close()
  }

  const sizeMb = (statSync(target).size / 1024 / 1024).toFixed(1)
  // WAL-побратимы копии (-wal/-shm) остаются от backup(): копия — цельный файл,
  // пустые sidecar'ы только путают; убираем после закрытия.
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
  console.log(`BACKUP OK: ${target} (${sizeMb} МБ), integrity_check: ok`)
}

main().catch((error) => {
  console.error(`BACKUP FAILED: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
