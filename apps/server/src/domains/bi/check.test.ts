import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { checkBiRegistry, loadCheckQuestions, readQuestions } from './check.js'

const NOW = Date.parse('2026-12-17T12:00:00.000Z')
const dirs: string[] = []
const savedRegistryPath = process.env.BI_REGISTRY_PATH

afterEach(() => {
  if (savedRegistryPath === undefined) {
    delete process.env.BI_REGISTRY_PATH
  } else {
    process.env.BI_REGISTRY_PATH = savedRegistryPath
  }
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 })
  }
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pythia-bi-check-'))
  dirs.push(dir)
  return dir
}

describe('bi:check — проверка реестра и вопросов', () => {
  it('валидный демо-реестр и вопросы с ожидаемым исходом', () => {
    delete process.env.BI_REGISTRY_PATH
    const dir = tempDir()
    const result = checkBiRegistry({
      baseDir: dir,
      metaDbPath: join(dir, 'meta.sqlite'),
      nowMs: () => NOW,
      questions: [
        { question: 'какая выручка за последние 7 дней?', expect: 'answer' },
        { question: 'какая погода в Минске?', expect: 'refuse' },
      ],
    })
    expect(result.ok).toBe(true)
    expect(result.name).toBe('Демо-продажи')
    expect(result.metrics).toBe(10)
    expect(result.dimensions).toBe(3)
    expect(result.sources).toEqual([
      expect.objectContaining({ id: 'sales', kind: 'sqlite', status: 'ok' }),
    ])
    expect(result.questions.map((question) => [question.ok, question.actual])).toEqual([
      [true, 'answer'],
      [true, 'refuse'],
    ])
    expect(result.questions[0]?.value).toContain('₽')
    expect(result.questions[1]?.reason).toBeTruthy()
  })

  it('несовпавший ожидаемый исход делает проверку неуспешной', () => {
    delete process.env.BI_REGISTRY_PATH
    const dir = tempDir()
    const result = checkBiRegistry({
      baseDir: dir,
      metaDbPath: join(dir, 'meta.sqlite'),
      nowMs: () => NOW,
      questions: [{ question: 'какая выручка за последние 7 дней?', expect: 'refuse' }],
    })
    expect(result.ok).toBe(false)
    expect(result.questions[0]).toMatchObject({
      expect: 'refuse',
      actual: 'answer',
      ok: false,
    })
  })

  it('битый реестр возвращает ошибку загрузки, а не бросает исключение', () => {
    const dir = tempDir()
    const brokenPath = join(dir, 'broken.json')
    writeFileSync(brokenPath, '{"version":1,"name":"x","sources":[]}', 'utf8')
    const result = checkBiRegistry({ registryPath: brokenPath })
    expect(result.ok).toBe(false)
    expect(result.name).toBeNull()
    expect(result.errors.join(' ').toLowerCase()).toContain('реестр')
  })

  it('отсутствие REST-кэша — предупреждение, а не ошибка реестра', () => {
    const dir = tempDir()
    const registryPath = join(dir, 'registry.json')
    writeFileSync(
      registryPath,
      JSON.stringify({
        version: 1,
        name: 'REST-пилот',
        sources: [
          {
            id: 'rest',
            label: 'REST-витрина',
            kind: 'rest',
            path: 'cache/missing.sqlite',
            url: 'http://127.0.0.1:1/api',
            table: 'items',
            timeColumn: 'day',
            columns: { day: 'date', region: 'text', amount: 'real' },
          },
        ],
        dimensions: [
          {
            id: 'region',
            source: 'rest',
            label: 'Регион',
            column: 'region',
            values: [
              { value: 'a', label: 'А', synonyms: [] },
              { value: 'b', label: 'Б', synonyms: [] },
            ],
          },
        ],
        metrics: [
          {
            id: 'rest.amount',
            label: 'Сумма',
            description: 'Сумма',
            owner: 'Аналитика',
            source: 'rest',
            unit: '₽',
            synonyms: ['сумма'],
            aggregate: { op: 'sum', column: 'amount' },
            defaultPeriod: { kind: 'lastDays', days: 7 },
            dimensions: ['region'],
            version: 1,
          },
        ],
      }),
      'utf8',
    )
    const result = checkBiRegistry({ registryPath, nowMs: () => NOW })
    expect(result.ok).toBe(true)
    expect(result.sources[0]).toMatchObject({ id: 'rest', kind: 'rest', status: 'unavailable' })
    expect(result.sources[0]?.message).toContain('синхронизацию')
  })
})

describe('bi:check — файл вопросов', () => {
  it('читает корректный JSON и отклоняет некорректный', () => {
    const dir = tempDir()
    const okPath = join(dir, 'questions.json')
    writeFileSync(
      okPath,
      JSON.stringify([
        { question: 'какая выручка за 7 дней?' },
        { question: 'погода?', expect: 'refuse' },
      ]),
      'utf8',
    )
    expect(readQuestions(okPath)).toEqual([
      { question: 'какая выручка за 7 дней?', expect: 'answer' },
      { question: 'погода?', expect: 'refuse' },
    ])

    const saved = process.env.INIT_CWD
    process.env.INIT_CWD = dir
    try {
      expect(loadCheckQuestions('questions.json')).toHaveLength(2)
    } finally {
      if (saved === undefined) delete process.env.INIT_CWD
      else process.env.INIT_CWD = saved
    }

    const badPath = join(dir, 'bad.json')
    writeFileSync(badPath, JSON.stringify([{ question: 'куда?', expect: 'maybe' }]), 'utf8')
    expect(() => readQuestions(badPath)).toThrow('expect должно быть answer или refuse')
    expect(() => loadCheckQuestions('missing.json')).toThrow('Файл вопросов не найден')
  })
})
