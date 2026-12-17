/**
 * CLI проверки BI-реестра перед подключением:
 *   pnpm bi:check -- --registry путь/registry.json [--questions вопросы.json] [--json]
 * Проверяет валидатор metrics-as-code, доступность read-only источников
 * (отсутствие REST-кэша — предупреждение, нужна синхронизация bi:sync) и
 * вопросы с ожидаемым исходом answer/refuse. Код возврата 1 при провале.
 */

import { checkBiRegistry, loadCheckQuestions, type BiCheckQuestion } from './check.js'

function argValue(flag: string): string | null {
  const index = process.argv.indexOf(flag)
  return index >= 0 ? (process.argv[index + 1] ?? null) : null
}

function main(): void {
  const json = process.argv.includes('--json')
  const registryArg = argValue('--registry')
  const questionsArg = argValue('--questions')
  const registryPath = registryArg ?? process.env.BI_REGISTRY_PATH ?? null
  if (registryPath == null || registryPath.trim().length === 0) {
    console.error('[bi:check] укажите --registry путь/registry.json или BI_REGISTRY_PATH')
    process.exit(1)
  }

  let questions: BiCheckQuestion[] = []
  try {
    if (questionsArg != null) {
      questions = loadCheckQuestions(questionsArg)
    }
  } catch (error) {
    console.error(`[bi:check] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }

  const result = checkBiRegistry({
    ...(process.env.BI_META_DB_PATH == null ? {} : { metaDbPath: process.env.BI_META_DB_PATH }),
    registryPath: registryPath.trim(),
    questions,
  })

  if (json) {
    console.log(JSON.stringify(result, null, 2))
    process.exitCode = result.ok ? 0 : 1
    return
  }

  if (result.name == null) {
    console.error('[bi:check] реестр не загружен:')
    for (const error of result.errors) {
      console.error(`  ошибка: ${error}`)
    }
    process.exitCode = 1
    return
  }

  console.log(`BI-реестр: ${result.name} (v${String(result.version)})`)
  console.log(
    `  показателей ${result.metrics}, измерений ${result.dimensions}, источников ${result.sources.length}`,
  )
  for (const source of result.sources) {
    if (source.status === 'ok') {
      console.log(`  [ok] источник «${source.label}» (${source.kind})`)
    } else if (source.kind === 'rest') {
      console.log(
        `  [предупреждение] источник «${source.label}» (rest): ${source.message ?? 'кэш не синхронизирован'} — выполните pnpm bi:sync`,
      )
    } else {
      console.log(
        `  [ошибка] источник «${source.label}» (${source.kind}): ${source.message ?? 'недоступен'}`,
      )
    }
  }
  for (const question of result.questions) {
    const mark = question.ok ? 'ok' : 'ошибка'
    const detail =
      question.actual === 'answer' ? (question.value ?? '—') : (question.reason ?? 'отказ')
    console.log(
      `  [${mark}] «${question.question}» — ожидалось ${question.expect}, получено ${question.actual}: ${detail}`,
    )
  }
  for (const error of result.errors) {
    console.log(`  ошибка: ${error}`)
  }
  console.log(result.ok ? '[bi:check] OK' : '[bi:check] ПРОВЕРКА НЕ ПРОЙДЕНА')
  process.exitCode = result.ok ? 0 : 1
}

main()
