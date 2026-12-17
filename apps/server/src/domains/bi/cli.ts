/**
 * CLI-демо BI-ядра B0: `pnpm bi:demo`, `pnpm bi:demo -- --ask "…" [--json]`.
 * Показывает каталог metrics-as-code, ответы словами и provenance (SQL).
 * Работает без сервера и без записи в источник (read-only коннекторы).
 */

import { BiService } from './service.js'
import type { BiAnswer, BiAsking } from './types.js'

const DEFAULT_QUESTIONS = [
  'какая выручка за последние 30 дней?',
  'сколько заказов было в Москве за последние 30 дней?',
  'какой регион дал больше всего выручки за последние 30 дней?',
  'какой товар самый прибыльный за последние 30 дней?',
  'как изменилась маржинальность за последние 30 дней?',
  'какая средняя цена единицы ноутбука за последние 30 дней?',
]

function printAnswer(answer: BiAnswer): void {
  console.log(`  ${answer.label}: ${answer.value ?? '—'}`)
  if (answer.detail.length > 0) {
    console.log(`  ${answer.detail}`)
  }
  if (answer.reason != null) {
    console.log(`  причина: ${answer.reason}`)
  }
  if (answer.items.length > 0) {
    console.log(`  срез: ${answer.items.map((item) => `${item.label} — ${item.value}`).join('; ')}`)
  }
  console.log(`  meta: ${answer.meta}`)
  console.log(`  sql: ${answer.provenance.sql}`)
  if (answer.provenance.params.length > 0) {
    console.log(`  params: ${JSON.stringify(answer.provenance.params)}`)
  }
}

function printAsking(question: string, asking: BiAsking): void {
  console.log(`\n[${asking.outcome === 'answer' ? 'ответ' : 'отказ'}] ${question}`)
  if (asking.understood.length > 0) {
    console.log(`  понято: ${asking.understood.join(' · ')}`)
  }
  if (asking.answer != null) {
    printAnswer(asking.answer)
  } else {
    console.log(`  причина: ${asking.reason ?? 'данных нет'}`)
  }
}

function argValue(flag: string): string | null {
  const index = process.argv.indexOf(flag)
  return index >= 0 ? (process.argv[index + 1] ?? null) : null
}

function main(): void {
  const json = process.argv.includes('--json')
  const ask = argValue('--ask')
  const registryPath = argValue('--registry')
  const service = new BiService(registryPath == null ? {} : { registryPath })
  try {
    if (json) {
      const questions = ask == null ? DEFAULT_QUESTIONS : [ask]
      const results = questions.map((question) => ({
        question,
        asking: service.ask(question),
      }))
      console.log(JSON.stringify({ catalog: service.catalog(), results }, null, 2))
      return
    }
    console.log(`BI-ядро: ${service.definition.name} (реестр v${service.definition.version})`)
    console.log(
      `  показателей ${service.definition.metrics.length}, измерений ${service.definition.dimensions.length}, источников ${service.definition.sources.length}`,
    )
    console.log(
      `  пример: ${service.definition.metrics
        .slice(0, 5)
        .map((metric) => metric.label)
        .join(', ')}`,
    )
    const questions = ask == null ? DEFAULT_QUESTIONS : [ask]
    for (const question of questions) {
      printAsking(question, service.ask(question))
    }
  } finally {
    service.close()
  }
}

main()
