/**
 * Замороженный снимок базы для сертификата (ADR-018, решение владельца
 * 16.12.2026): «сертификат — на замороженном снимке данных: копия базы и
 * зафиксированная дата генерации наборов, числа воспроизводимы».
 *
 * Снимок — консистентная копия SQLite через backup() (WAL не мешает живой
 * базе), проверка целостности и sha256. Замер на одном снимке повторяем:
 * те же наборы и тот же файл дают те же числа.
 *
 * Каталог снимков: FEMIDA_SNAPSHOT_DIR, иначе <FEMIDA_HOME>/snapshots;
 * без переменной — ошибка: копия базы весит сотни мегабайт и не должна
 * молча лечь в репозиторий. Готовый снимок можно переиспользовать:
 * FEMIDA_SNAPSHOT=<путь к файлу>.
 */
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import Database from 'better-sqlite3'

export interface FrozenSnapshot {
  path: string
  sha256: string
  /** Момент снятия копии (ISO) — дата сертификата. */
  takenAt: string
  bytes: number
  /** Снимок уже существовал (FEMIDA_SNAPSHOT) и не переснимался. */
  reused: boolean
}

const SNAPSHOT_NAME = /^pythia-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.sqlite$/

/** Сколько свежих снимков оставлять в каталоге. */
const KEEP_SNAPSHOTS = 5

export function defaultSnapshotDir(): string {
  if (process.env.FEMIDA_SNAPSHOT_DIR) {
    return resolve(process.env.FEMIDA_SNAPSHOT_DIR)
  }
  const home = process.env.FEMIDA_HOME
  if (!home) {
    throw new Error(
      'не задан FEMIDA_SNAPSHOT_DIR или FEMIDA_HOME — куда класть снимок базы (сотни МБ, не в репозиторий)',
    )
  }
  return join(resolve(home), 'snapshots')
}

/** Локальные дата и время без двоеточий (Windows): 2026-12-16T18-40-05. */
function localStamp(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return [
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`,
  ].join('T')
}

/** sha256 файла потоком — снимок базы сотни мегабайт, в память целиком не берём. */
export function fileSha256(path: string): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(path)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolvePromise(hash.digest('hex')))
  })
}

/**
 * Снимок для сертификата: переиспользовать FEMIDA_SNAPSHOT или снять новый
 * из живой базы. Без каталога и переменных — ошибка: тяжёлая копия (сотни
 * мегабайт) не должна молча лечь в репозиторий.
 */
export async function snapshotForCertificate(
  sourcePath: string,
  options: { dir?: string; takenAt?: Date } = {},
): Promise<FrozenSnapshot> {
  const reuse = process.env.FEMIDA_SNAPSHOT
  if (reuse) {
    const path = resolve(reuse)
    if (!existsSync(path)) {
      throw new Error(`FEMIDA_SNAPSHOT указывает на несуществующий файл: ${path}`)
    }
    const stat = statSync(path)
    return {
      path,
      sha256: await fileSha256(path),
      takenAt: stat.mtime.toISOString(),
      bytes: stat.size,
      reused: true,
    }
  }
  if (!existsSync(sourcePath)) {
    throw new Error(`база не найдена: ${sourcePath} — калибровать нечего`)
  }
  const dir = options.dir ?? defaultSnapshotDir()
  mkdirSync(dir, { recursive: true })
  const takenAt = options.takenAt ?? new Date()
  const target = join(dir, `pythia-${localStamp(takenAt)}.sqlite`)

  // Онлайн-копия SQLite: источник читается только на чтение, WAL не мешает.
  const source = new Database(sourcePath, { readonly: true, fileMustExist: true })
  try {
    await source.backup(target)
  } finally {
    source.close()
  }

  // Целостность копии; побочные -wal/-shm (–journal) рядом убираем после закрытия.
  const copy = new Database(target, { readonly: true, fileMustExist: true })
  let integrity: unknown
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
    throw new Error(`снимок повреждён: integrity_check вернул ${JSON.stringify(integrity)}`)
  }

  pruneSnapshots(dir)
  return {
    path: target,
    sha256: await fileSha256(target),
    takenAt: takenAt.toISOString(),
    bytes: statSync(target).size,
    reused: false,
  }
}

/** Ротация: оставить KEEP_SNAPSHOTS свежих снимков (имена сортируются по времени). */
function pruneSnapshots(dir: string): void {
  const names = readdirSync(dir)
    .filter((name) => SNAPSHOT_NAME.test(name))
    .sort()
  for (const name of names.slice(0, Math.max(0, names.length - KEEP_SNAPSHOTS))) {
    unlinkSync(join(dir, name))
  }
}
