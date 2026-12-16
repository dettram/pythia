/**
 * Проверка значений: движок отвечает на вопросы набора blind-values, ответ
 * сравнивается с эталоном SQL (не с рамкой). Запуск: `pnpm femida:values`.
 *
 * Набор однодневный: «вчера» относительное, поэтому замер действителен только
 * в день, для которого посчитан эталон; просроченный набор не даёт сертификата.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getDb, getDataUntil } from '../../../db.js'
import { answerFrame, setOracleStorage } from '../engine.js'
import { decide } from '../decide/decide.js'
import { passGates } from '../decide/gates.js'
import { baseParams, loadFittedParams, mergeParams } from './fit.js'

const repoRoot = fileURLToPath(new URL('../../../../../..', import.meta.url))
const DAY_MS = 86_400_000

interface ValueCase {
  id: string
  q: string
  metric: string
  aggregate: string
  period: string
  entity?: string
  expected: number
  tolerance: number
  unit: string
  rows: number
}

interface ValueSet {
  created: string
  day: string
  convention: string
  cases: ValueCase[]
}

/** Число из витрины: «−1,2» → −1.2, «1 234,5» → 1234.5. */
export function parseDisplayValue(text: string): number | null {
  const cleaned = text
    .replaceAll(/[\s\u00A0\u202F]/g, '')
    .replaceAll('−', '-')
    .replace(',', '.')
    .replaceAll(/[^\d.-]/g, '')
  if (cleaned === '' || cleaned === '-' || cleaned === '.') {
    return null
  }
  const value = Number(cleaned)
  return Number.isFinite(value) ? value : null
}

function yesterdayUtc(nowMs: number = Date.now()): string {
  return new Date(nowMs - DAY_MS).toISOString().slice(0, 10)
}

async function main(): Promise<void> {
  const setPath = resolve(repoRoot, 'reports/blind-values.json')
  const set = JSON.parse(readFileSync(setPath, 'utf8')) as ValueSet
  const today = yesterdayUtc()
  if (set.day !== today) {
    console.error(
      `[femida:values] набор просрочен: эталон за ${set.day}, а «вчера» уже ${today}. Пересоздайте: pnpm femida:values:make`,
    )
    process.exitCode = 1
    return
  }
  setOracleStorage({ getDb, getDataUntil })
  const params = mergeParams(baseParams(), loadFittedParams()?.params ?? null)

  const rows: Array<{
    id: string
    q: string
    verdict: 'exact' | 'wrong' | 'silent' | 'unparsed'
    expected: number
    got: number | null
    detail: string
  }> = []
  let exact = 0
  let wrong = 0
  let silent = 0
  let unparsed = 0
  for (const item of set.cases) {
    const decided = decide(item.q, params)
    const gate = passGates(decided)
    if (gate.outcome !== 'answer' || gate.frame == null) {
      silent += 1
      rows.push({
        id: item.id,
        q: item.q,
        verdict: 'silent',
        expected: item.expected,
        got: null,
        detail: `ворота: ${gate.outcome}${gate.reason != null ? ` (${gate.reason})` : ''}`,
      })
      continue
    }
    if (gate.frame.metric !== item.metric) {
      wrong += 1
      rows.push({
        id: item.id,
        q: item.q,
        verdict: 'wrong',
        expected: item.expected,
        got: null,
        detail: `ответ на другой показатель: ${gate.frame.metric} (ждали ${item.metric})`,
      })
      continue
    }
    const answer = await answerFrame(gate.frame)
    if (answer.status !== 'answer') {
      silent += 1
      rows.push({
        id: item.id,
        q: item.q,
        verdict: 'silent',
        expected: item.expected,
        got: null,
        detail: answer.reason ?? answer.status,
      })
      continue
    }
    const got = parseDisplayValue(answer.value ?? '')
    if (got == null) {
      unparsed += 1
      rows.push({
        id: item.id,
        q: item.q,
        verdict: 'unparsed',
        expected: item.expected,
        got: null,
        detail: `значение не число: «${answer.value}»`,
      })
      continue
    }
    if (Math.abs(got - item.expected) <= item.tolerance) {
      exact += 1
      rows.push({
        id: item.id,
        q: item.q,
        verdict: 'exact',
        expected: item.expected,
        got,
        detail: '',
      })
    } else {
      wrong += 1
      rows.push({
        id: item.id,
        q: item.q,
        verdict: 'wrong',
        expected: item.expected,
        got,
        detail: `разница ${(got - item.expected).toFixed(3)} при допуске ${item.tolerance}`,
      })
    }
  }

  const at = new Date().toISOString()
  const total = set.cases.length
  const rate = total === 0 ? 0 : wrong / total
  const lines = [
    `# Значения — ${at.slice(0, 16).replace('T', ' ')}`,
    '',
    `**Набор:** ${total} вопросов за ${set.day} (создан ${set.created}); эталон — SQL из данных, не сверка рамок.`,
    '',
    `**Итог:** точных ${exact} (${((exact / total) * 100).toFixed(1)} %) · неверных ${wrong} (${(rate * 100).toFixed(1)} %) · молчание ${silent} (${((silent / total) * 100).toFixed(1)} %) · не разобрано ${unparsed}.`,
    '',
    '| id | Вопрос | Вердикт | Эталон | Ответ | Примечание |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows.map(
      (row) =>
        `| ${row.id} | ${row.q} | ${row.verdict} | ${row.expected} | ${row.got ?? '—'} | ${row.detail} |`,
    ),
    '',
    'Вердикт: exact — значение совпало с эталоном в допуске; wrong — ответ на другой показатель или значение вне допуска; silent — честный отказ или уточнение; unparsed — ответ не число.',
    '',
  ]
  mkdirSync(resolve(repoRoot, 'reports/femida'), { recursive: true })
  writeFileSync(resolve(repoRoot, 'reports/femida/values.md'), `${lines.join('\n')}\n`, 'utf8')
  writeFileSync(
    resolve(repoRoot, 'reports/femida/values.json'),
    `${JSON.stringify({ at, day: set.day, total, exact, wrong, silent, unparsed, rows }, null, 2)}\n`,
    'utf8',
  )
  console.log(
    `[femida:values] за ${set.day}: точных ${exact}/${total} (${((exact / total) * 100).toFixed(1)} %), неверных ${wrong}, молчание ${silent}, не разобрано ${unparsed}`,
  )
  for (const row of rows) {
    if (row.verdict === 'wrong') {
      console.log(`  неверно [${row.id}] ${row.q} — ${row.detail}`)
    }
  }
  console.log(`[femida:values] отчёт: ${resolve(repoRoot, 'reports/femida/values.md')}`)
}

main().catch((error) => {
  console.error(
    '[femida:values] замер не отработал:',
    error instanceof Error ? error.message : error,
  )
  process.exitCode = 1
})
