import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { BiRegistryError } from './registry.js'
import { BiService, resolveBiRegistryPath } from './service.js'

const NOW = Date.parse('2026-12-17T12:00:00.000Z')
const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function customerRegistry(): { dir: string; salesPath: string; registryPath: string } {
  const dir = mkdtempSync(join(tmpdir(), 'pythia-bi-service-'))
  dirs.push(dir)
  const salesPath = join(dir, 'sales.csv')
  writeFileSync(
    salesPath,
    [
      'order_date,region,amount',
      '2026-12-15,moscow,100.5',
      '2026-12-16,spb,40',
      '2026-12-17,moscow,25.25',
      '2026-11-01,moscow,999',
    ].join('\n'),
    'utf8',
  )
  const registryPath = join(dir, 'registry.json')
  writeFileSync(
    registryPath,
    JSON.stringify({
      version: 1,
      name: 'Пилот CSV',
      sources: [
        {
          id: 'sales',
          label: 'Продажи CSV',
          kind: 'csv',
          path: 'sales.csv',
          table: 'sales',
          timeColumn: 'order_date',
          columns: { order_date: 'date', region: 'text', amount: 'real' },
        },
      ],
      dimensions: [
        {
          id: 'region',
          source: 'sales',
          label: 'Регион',
          column: 'region',
          values: [
            { value: 'moscow', label: 'Москва', synonyms: ['москве'] },
            { value: 'spb', label: 'Санкт-Петербург', synonyms: ['спб'] },
          ],
        },
      ],
      metrics: [
        {
          id: 'sales.revenue',
          label: 'Выручка',
          description: 'Сумма продаж',
          owner: 'Финансы',
          source: 'sales',
          unit: '₽',
          synonyms: ['выручк'],
          aggregate: { op: 'sum', column: 'amount' },
          defaultPeriod: { kind: 'lastDays', days: 30 },
          dimensions: ['region'],
          version: 1,
        },
      ],
    }),
    'utf8',
  )
  return { dir, salesPath, registryPath }
}

describe('BiService: подключение своего CSV-набора сменой реестра', () => {
  it('отвечает на вопрос словами и показывает provenance, не меняя CSV', () => {
    const { salesPath, registryPath } = customerRegistry()
    const before = readFileSync(salesPath)
    const service = new BiService({ registryPath, nowMs: () => NOW })
    try {
      const asking = service.ask('какая выручка в Москве за последние 7 дней?')
      expect(asking.outcome).toBe('answer')
      expect(asking.understood).toContain('Выручка')
      expect(asking.answer?.status).toBe('answer')
      expect(asking.answer?.rawValue).toBeCloseTo(125.75, 2)
      expect(asking.answer?.unit).toBe('₽')
      expect(asking.answer?.value).toContain('₽')
      expect(asking.answer?.provenance.owner).toBe('Финансы')
      expect(asking.answer?.provenance.sql).toContain('?')
      expect(asking.answer?.provenance.sql).not.toContain('moscow')
      expect(asking.answer?.provenance.params).toContain('moscow')
      expect(asking.answer?.provenance.lineage.join(' ')).toContain('Продажи CSV')
    } finally {
      service.close()
    }
    expect(readFileSync(salesPath).equals(before)).toBe(true)
  })

  it('фильтр по значению вне реестра — честный отказ, а не ответ', () => {
    const { registryPath } = customerRegistry()
    const service = new BiService({ registryPath, nowMs: () => NOW })
    try {
      const asking = service.ask('какая выручка в Антарктиде за 7 дней?')
      expect(asking.outcome).toBe('refuse')
      expect(asking.answer).toBeNull()
      expect(asking.reason).toContain('антарктиде')
    } finally {
      service.close()
    }
  })

  it('битый реестр отклоняется до запросов с понятной ошибкой', () => {
    const { dir, registryPath } = customerRegistry()
    const broken = JSON.parse(readFileSync(registryPath, 'utf8')) as {
      metrics: Array<Record<string, unknown>>
    }
    delete broken.metrics[0]!.owner
    const brokenPath = join(dir, 'broken.json')
    writeFileSync(brokenPath, JSON.stringify(broken), 'utf8')
    expect(() => new BiService({ registryPath: brokenPath, nowMs: () => NOW })).toThrow(
      BiRegistryError,
    )
  })

  it('относительный путь реестра понимается от корня вызова pnpm (INIT_CWD)', () => {
    const { dir, registryPath } = customerRegistry()
    const saved = process.env.INIT_CWD
    process.env.INIT_CWD = dir
    try {
      const relative = registryPath.slice(dir.length + 1)
      expect(resolveBiRegistryPath(relative)).toBe(registryPath)
      expect(resolveBiRegistryPath(registryPath)).toBe(registryPath)
    } finally {
      if (saved === undefined) {
        delete process.env.INIT_CWD
      } else {
        process.env.INIT_CWD = saved
      }
    }
  })
})
