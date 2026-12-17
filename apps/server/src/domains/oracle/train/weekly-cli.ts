/**
 * Недельная сводка журнала вопросов: исходы, топ-20 молчаний и сообщения
 * «Ответ неверный». Запуск: `pnpm oracle:weekly` (опции `--days N`,
 * `--out путь`). Читает только журналы oracle_questions / oracle_feedback;
 * персональных данных в них нет.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getDb, getOracleFeedback } from '../../../db.js'

const repoRoot = fileURLToPath(new URL('../../../../../..', import.meta.url))
const DAY_MS = 86_400_000

function argValue(flag: string): string | null {
  const index = process.argv.indexOf(flag)
  return index >= 0 ? (process.argv[index + 1] ?? null) : null
}

function main(): void {
  const days = Math.max(1, Math.min(90, Number(argValue('--days') ?? 7) || 7))
  const since = new Date(Date.now() - days * DAY_MS).toISOString()
  const out = resolve(repoRoot, argValue('--out') ?? 'reports/femida/weekly.md')
  const db = getDb()

  const totals = db
    .prepare(
      `SELECT outcome, count(*) AS c FROM oracle_questions
       WHERE asked_at >= ? GROUP BY outcome ORDER BY c DESC`,
    )
    .all(since) as Array<{ outcome: string; c: number }>
  const total = totals.reduce((sum, row) => sum + row.c, 0)
  const byOutcome = new Map(totals.map((row) => [row.outcome, row.c]))

  const silences = db
    .prepare(
      `SELECT question, outcome, metric, reason, count(*) AS c, max(asked_at) AS last_at
       FROM oracle_questions
       WHERE asked_at >= ? AND outcome != 'ANSWER'
       GROUP BY question, outcome, metric, reason
       ORDER BY c DESC, last_at DESC
       LIMIT 20`,
    )
    .all(since) as Array<{
    question: string
    outcome: string
    metric: string | null
    reason: string | null
    c: number
    last_at: string
  }>
  const feedback = getOracleFeedback(30).filter((row) => row.created_at >= since)
  const feedbackTotal = (
    db.prepare('SELECT count(*) AS c FROM oracle_feedback WHERE created_at >= ?').get(since) as {
      c: number
    }
  ).c

  const lines = [
    `# Недельная сводка оракула — ${new Date().toISOString().slice(0, 10)}`,
    '',
    `**Окно:** последние ${days} дн. (с ${since.slice(0, 10)}); вопросов: ${total}.`,
    '',
    '| Исход | Вопросов | Доля |',
    '| --- | --- | --- |',
    ...[...byOutcome.entries()].map(
      ([outcome, count]) =>
        `| ${outcome} | ${count} | ${total === 0 ? '0.0' : ((count / total) * 100).toFixed(1)} % |`,
    ),
    '',
    `**Обратная связь «неверный ответ»:** ${feedbackTotal}.`,
    '',
    '## Топ-20 молчаний',
    '',
    ...(silences.length === 0
      ? ['За период молчаний не было.']
      : [
          '| № | Вопрос | Исход | Показатель | Причина | Раз | Последний раз |',
          '| --- | --- | --- | --- | --- | --- | --- |',
          ...silences.map(
            (row, index) =>
              `| ${index + 1} | ${row.question.replaceAll('|', '\\|')} | ${row.outcome} | ${row.metric ?? '—'} | ${(row.reason ?? '—').replaceAll('|', '\\|')} | ${row.c} | ${row.last_at.slice(0, 16).replace('T', ' ')} |`,
          ),
        ]),
    '',
    '## Сообщения «Ответ неверный»',
    '',
    ...(feedback.length === 0
      ? ['За период сообщений не было.']
      : feedback.map(
          (row) =>
            `- ${row.created_at.slice(0, 16).replace('T', ' ')} — ${row.question}${row.comment == null ? '' : ` — «${row.comment}»`}`,
        )),
    '',
  ]
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, `${lines.join('\n')}`, 'utf8')
  console.log(
    `[femida:weekly] вопросов ${total} (ANSWER ${byOutcome.get('ANSWER') ?? 0}, CLARIFY ${byOutcome.get('CLARIFY') ?? 0}, REFUSE ${byOutcome.get('REFUSE') ?? 0}, NONE ${byOutcome.get('NONE') ?? 0}), молчаний ${silences.reduce((s, r) => s + r.c, 0)}, обратной связи ${feedbackTotal} → ${out}`,
  )
}

main()
