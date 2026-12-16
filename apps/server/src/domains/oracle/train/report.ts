/**
 * Отчёт тренировки: Markdown и JSON. Пишется в reports/femida/ проекта и
 * копией — в хранилище Femida (02-Наработки/Тренировки) в стиле заметок
 * хранилища: frontmatter, callouts, таблицы. История тренировок не удаляется.
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { CorpusResult } from './corpus.js'
import type { EvaluationResult } from './evaluate.js'
import { missTable } from './evaluate.js'
import { paramDiff, type FitResult } from './fit.js'
import type { ValueCheckResult } from './value-check.js'

export interface ReportInput {
  dateIso: string
  seed: number
  size: number
  generationMs: number
  corpus: CorpusResult
  evaluation: EvaluationResult
  evaluationMs: number
  fit: FitResult | null
  paramsBefore: Record<string, number>
  paramsAfter: Record<string, number>
  paramsSource: string
  valueCheck: ValueCheckResult
  reportDir?: string
  vaultPath: string | null
}

function groupStatRow(
  label: string,
  stat: { total: number; answered: number; exact: number; trapAnswered: number },
): string {
  const exactRate = stat.answered === 0 ? '—' : pct(stat.exact / Math.max(1, stat.answered))
  return `| ${label} | ${stat.total} | ${stat.answered} | ${stat.exact} | ${exactRate} | ${stat.trapAnswered} |`
}

function paramsJson(params: Record<string, number>): string {
  return Object.entries(params)
    .map(([key, value]) => `${key}=${value}`)
    .join(' · ')
}

function pct(value: number): string {
  return `${(value * 100).toFixed(2)} %`
}

export function buildReportMarkdown(input: ReportInput): string {
  const { evaluation, corpus, valueCheck } = input
  const lines: string[] = []
  lines.push(
    `# Femida — тренировка ${input.dateIso} (${input.size.toLocaleString('ru-RU')} вопросов)`,
  )
  lines.push('')
  lines.push(
    `- Зерно: **${input.seed}** · размер: **${input.size}** · клеток «показатель × агрегат»: ${corpus.cells} · минимум вопросов на клетку: ${corpus.minCellCount}`,
  )
  lines.push(
    `- Время: генерация ${input.generationMs} мс · прогон ${input.evaluationMs} мс (${Math.round((input.size / Math.max(1, input.evaluationMs)) * 1000)} вопр/с) · value-check ${valueCheck.ms} мс`,
  )
  lines.push(`- Параметры (${input.paramsSource}): ${paramsJson(input.paramsBefore)}`)
  if (input.fit != null && paramDiff(input.fit.before, input.fit.after).length > 0) {
    lines.push(
      `- Подгон: ${input.fit.passes} кандидатов за ${input.fit.ms} мс · выборка ${input.fit.sampleSize}`,
    )
    for (const line of paramDiff(input.fit.before, input.fit.after)) {
      lines.push(`  - ${line}`)
    }
  } else {
    lines.push('- Подгон: не выполнялся или изменений нет')
  }
  lines.push('')

  lines.push('## Метрики по частям')
  lines.push('')
  lines.push('| Часть | Вопросов | Ответили | Точных рамок | Точность | Ловушек с ответом |')
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: |')
  for (const split of ['train', 'holdout', 'control'] as const) {
    const name =
      split === 'train' ? 'Обучающая' : split === 'holdout' ? 'Отложенная' : 'Контрольная'
    lines.push(groupStatRow(name, evaluation.splits[split]))
  }
  lines.push(
    `| **Итого** | **${evaluation.total}** | **${evaluation.answeredTotal}** | **${evaluation.exactTotal}** | **${pct(evaluation.exactRate)}** | **${evaluation.trapAnswered}/${evaluation.trapTotal}** |`,
  )
  lines.push('')
  lines.push(
    `Исходы: ${Object.entries(evaluation.outcomes)
      .map(([name, count]) => `${name}=${count}`)
      .join(' · ')} · отзывчивость ${pct(evaluation.responsiveRate)}`,
  )
  lines.push('')
  lines.push('Точность по осям (среди ответивших):')
  lines.push('')
  lines.push('| Ось | Совпало | Доля |')
  lines.push('| --- | ---: | ---: |')
  for (const [axis, stat] of Object.entries(evaluation.axes)) {
    lines.push(
      `| ${axis} | ${stat.hit}/${stat.total} | ${stat.total === 0 ? '—' : pct(stat.hit / stat.total)} |`,
    )
  }
  lines.push('')

  lines.push('## По стилям речи')
  lines.push('')
  lines.push('| Стиль | Вопросов | Ответили | Точных | Ловушек с ответом |')
  lines.push('| --- | ---: | ---: | ---: | ---: |')
  for (const row of evaluation.byStyle) {
    lines.push(
      `| ${row.style} | ${row.stat.total} | ${row.stat.answered} | ${row.stat.exact} | ${row.stat.trapAnswered} |`,
    )
  }
  lines.push('')

  lines.push('## Ловушки по видам')
  lines.push('')
  lines.push('| Вид | Вопросов | Получили ответ |')
  lines.push('| --- | ---: | ---: |')
  for (const row of evaluation.byTrap) {
    lines.push(`| ${row.trap} | ${row.stat.total} | ${row.stat.trapAnswered} |`)
  }
  lines.push('')

  lines.push('## Топ классов промахов')
  lines.push('')
  lines.push(missTable(evaluation))
  lines.push('')

  lines.push('## Value-check на живых данных')
  lines.push('')
  lines.push(
    `Проверок: ${valueCheck.rows.length} · ok: ${valueCheck.ok} · честное «не знает»: ${valueCheck.unknown} · провал: ${valueCheck.fail}`,
  )
  lines.push('')
  if (valueCheck.fail > 0) {
    lines.push('| Проверка | Итог | Числа |')
    lines.push('| --- | --- | --- |')
    for (const row of valueCheck.rows.filter((row) => row.status === 'fail')) {
      lines.push(`| ${row.check} | ${row.status} | ${row.numbers} |`)
    }
    lines.push('')
  }
  lines.push('| Проверка | Итог | Числа |')
  lines.push('| --- | --- | --- |')
  for (const row of valueCheck.rows.filter((row) => row.status === 'unknown').slice(0, 12)) {
    lines.push(`| ${row.check} | ${row.status} | ${row.numbers.slice(0, 90)} |`)
  }
  lines.push('')

  lines.push('## Состав корпуса')
  lines.push('')
  lines.push(
    `- Показателей: ${new Set(corpus.items.filter((item) => item.want != null).map((item) => item.want?.metric)).size} · стилей речи: ${new Set(corpus.items.map((item) => item.style)).size} · ловушек: ${corpus.items.filter((item) => item.trap != null).length}`,
  )
  lines.push(`- Дубликатов отсеяно при генерации: ${corpus.duplicatesSkipped}`)
  lines.push('')
  return lines.join('\n')
}

const NOTE_FRONTMATTER = (dateIso: string, size: number): string => {
  return [
    '---',
    `tags: [femida/наработка, femida/тренировка]`,
    `создано: ${dateIso}`,
    `обновлено: ${dateIso}`,
    '---',
    '',
    `# Тренировка ${dateIso} — ${size.toLocaleString('ru-RU')} вопросов`,
    '',
    '> [!abstract] Прогон Femida',
    '> Сгенерированный корпус по каталогу, подгон параметров решателя и',
    '> проверка движка на живых данных. История тренировок не удаляется;',
    '> машинный отчёт — в `reports/femida/` проекта Pythia.',
    '',
  ].join('\n')
}

/** Тело отчёта без первого заголовка — он уже в шапке заметки хранилища. */
function bodyWithoutH1(body: string): string {
  const lines = body.split('\n')
  if (lines[0]?.startsWith('# ')) lines.shift()
  return lines.join('\n').replace(/^\s+/, '')
}

/** Записать отчёт: JSON в reports/femida/, Markdown туда же и копией в хранилище. */
export function writeReports(input: ReportInput): {
  markdownPath: string
  jsonPath: string
  vaultPath: string | null
} {
  // Папка отчётов — от корня репозитория (cwd при tsx может быть apps/server).
  const repoRoot = fileURLToPath(new URL('../../../../../..', import.meta.url))
  const reportDir = input.reportDir ?? resolve(repoRoot, 'reports/femida')
  mkdirSync(reportDir, { recursive: true })
  const slug = `${input.dateIso}-${input.size}`
  const markdownPath = `${reportDir}/train-${slug}.md`
  const jsonPath = `${reportDir}/train-${slug}.json`

  const body = buildReportMarkdown(input)
  writeFileSync(markdownPath, body, 'utf8')
  writeFileSync(
    jsonPath,
    JSON.stringify(
      {
        date: input.dateIso,
        seed: input.seed,
        size: input.size,
        generationMs: input.generationMs,
        evaluationMs: input.evaluationMs,
        corpus: {
          cells: input.corpus.cells,
          minCellCount: input.corpus.minCellCount,
          duplicatesSkipped: input.corpus.duplicatesSkipped,
        },
        paramsBefore: input.paramsBefore,
        paramsAfter: input.paramsAfter,
        paramsSource: input.paramsSource,
        metrics: {
          exactRate: input.evaluation.exactRate,
          responsiveRate: input.evaluation.responsiveRate,
          trapAnswered: input.evaluation.trapAnswered,
          trapTotal: input.evaluation.trapTotal,
          outcomes: input.evaluation.outcomes,
          axes: input.evaluation.axes,
          splits: input.evaluation.splits,
        },
        missClasses: input.evaluation.missClasses,
        valueCheck: {
          ok: input.valueCheck.ok,
          unknown: input.valueCheck.unknown,
          fail: input.valueCheck.fail,
          rows: input.valueCheck.rows,
        },
      },
      null,
      2,
    ) + '\n',
    'utf8',
  )

  let vaultPath: string | null = null
  if (input.vaultPath != null) {
    try {
      mkdirSync(dirname(input.vaultPath), { recursive: true })
      const note = NOTE_FRONTMATTER(input.dateIso, input.size) + bodyWithoutH1(body)
      writeFileSync(input.vaultPath, note, 'utf8')
      vaultPath = input.vaultPath
    } catch {
      vaultPath = null
    }
  }
  return { markdownPath, jsonPath, vaultPath }
}
