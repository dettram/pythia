/**
 * Замороженный снимок для сертификата (ADR-018): копия базы снимается
 * консистентно, sha256 совпадает с файлом, повтор через FEMIDA_SNAPSHOT
 * переиспользует снимок, старые снимки ротируются (остаётся 5).
 */

import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { fileSha256, snapshotForCertificate } from './snapshot.js'

const cleanup: string[] = []

afterEach(() => {
  delete process.env.FEMIDA_SNAPSHOT
  for (const dir of cleanup.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function liveDb(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pythia-snapshot-'))
  cleanup.push(dir)
  const dbPath = join(dir, 'live.db')
  const db = new Database(dbPath)
  db.exec('CREATE TABLE t (x INTEGER); INSERT INTO t VALUES (1), (2), (3);')
  db.close()
  return dbPath
}

describe('замороженный снимок для сертификата', () => {
  it('снимает копию, sha256 совпадает с файлом, данные на месте', async () => {
    const dbPath = liveDb()
    const dir = join(dbPath, '..', 'snapshots')
    const snapshot = await snapshotForCertificate(dbPath, {
      dir,
      takenAt: new Date(2026, 11, 16, 18, 40, 5),
    })
    expect(snapshot.reused).toBe(false)
    expect(snapshot.path).toMatch(/pythia-2026-12-16T18-40-05\.sqlite$/)
    expect(snapshot.takenAt).toBe(new Date(2026, 11, 16, 18, 40, 5).toISOString())
    expect(snapshot.sha256).toBe(await fileSha256(snapshot.path))
    expect(snapshot.bytes).toBeGreaterThan(0)
    const copy = new Database(snapshot.path, { readonly: true })
    expect((copy.prepare('SELECT COUNT(*) AS n FROM t').get() as { n: number }).n).toBe(3)
    copy.close()
  })

  it('повтор через FEMIDA_SNAPSHOT переиспользует снимок', async () => {
    const dbPath = liveDb()
    const dir = join(dbPath, '..', 'snapshots')
    const first = await snapshotForCertificate(dbPath, { dir })
    process.env.FEMIDA_SNAPSHOT = first.path
    const second = await snapshotForCertificate(dbPath, { dir })
    expect(second.reused).toBe(true)
    expect(second.path).toBe(first.path)
    expect(second.sha256).toBe(first.sha256)
  })

  it('ротация оставляет пять свежих снимков', async () => {
    const dbPath = liveDb()
    const dir = join(dbPath, '..', 'snapshots')
    const base = new Date(2026, 11, 16, 10, 0, 0).getTime()
    for (let index = 0; index < 6; index += 1) {
      await snapshotForCertificate(dbPath, { dir, takenAt: new Date(base + index * 60_000) })
    }
    const names = readdirSync(dir)
      .filter((name) => name.endsWith('.sqlite'))
      .sort()
    expect(names).toHaveLength(5)
    expect(names[0]).toContain('10-01-00')
  })

  it('несуществующий источник — понятная ошибка, а не пустой снимок', async () => {
    await expect(
      snapshotForCertificate('/no/such/pythia.db', { dir: join(tmpdir(), 'pythia-none') }),
    ).rejects.toThrow('база не найдена')
  })
})
