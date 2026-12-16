/**
 * CLI калибровки Femida (ров 3 ADR-014): доля неверных ответов на слепых
 * наборах. Запуск: `pnpm femida:calibrate`. Отчёт — в консоль и
 * reports/femida/calibration.md, машинный вид — calibration.json.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getDb, getDataUntil } from '../../../db.js'
import { setOracleStorage } from '../engine.js'
import { BLIND_SETS, calibrate, loadBlindSets } from './calibrate.js'

/** Папка слепых наборов и отчётов — от корня репозитория. */
const repoRoot = fileURLToPath(new URL('../../../../../..', import.meta.url))
const reportsDir = resolve(repoRoot, 'reports')

async function main(): Promise<void> {
  const sets = loadBlindSets(reportsDir)
  if (sets.length === 0) {
    console.error('[femida] калибровка: слепых наборов нет в reports/ — замер не состоялся')
    process.exitCode = 1
    return
  }
  // Шов хранилища — как в живом сервере (core.ts): движок читает базу.
  setOracleStorage({ getDb, getDataUntil })
  const started = Date.now()
  const result = await calibrate(sets)
  const at = new Date().toISOString().slice(0, 10)

  const certificate = `неверных ответов ${result.total.wrongAnswered + result.total.trapAnswered} из ${result.total.positives} (${(result.wrongRate * 100).toFixed(2)} %) · ловушек с ответом ${result.total.trapAnswered}/${result.total.trapTotal}`
  // Честная тройка: верные / неверные / молчание — доля от вопросов,
  // ждущих числа. Молчание — честный отказ или уточнение, не ошибка, но
  // и не ответ: отзывчивость видна отдельно.
  const silent = result.total.positives - result.total.answered
  const silentRate = result.total.positives === 0 ? 0 : silent / result.total.positives
  const answeredRate =
    result.total.positives === 0 ? 0 : result.total.answered / result.total.positives
  const lines = [
    `# Калиброванная честность — ${at}`,
    '',
    `**Сертификат:** ${certificate}.`,
    '',
    `**Тройка:** верные ${result.total.exact} (${((result.total.exact / result.total.positives) * 100).toFixed(1)} %) · неверные ${result.total.wrongAnswered + result.total.trapAnswered} (${(result.wrongRate * 100).toFixed(1)} %) · молчание ${silent} (${(silentRate * 100).toFixed(1)} %). Отзывчивость ${(answeredRate * 100).toFixed(1)} %.`,
    '',
    `Замер детерминирован: решатель в процессе, без морфологии и шлюза; ${BLIND_SETS.length} наборов, ${result.sets.length} найдено.`,
    '',
    '| Набор | Вопросов | Ответов | Точных | Неверных | Молчит | Ловушек с ответом |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...result.sets.map(
      (stat) =>
        `| ${stat.set} | ${stat.positives} | ${stat.answered} | ${stat.exact} | ${stat.wrongAnswered} | ${stat.positives - stat.answered} | ${stat.trapAnswered}/${stat.trapTotal} |`,
    ),
    `| **итого** | **${result.total.positives}** | **${result.total.answered}** | **${result.total.exact}** | **${result.total.wrongAnswered}** | **${silent}** | **${result.total.trapAnswered}/${result.total.trapTotal}** |`,
    '',
    'Неверный ответ — вопрос ждёт числа, оракул ответил, но рамка неточная; ловушка с ответом — тоже неверный ответ. Молчание — честный отказ или уточнение: не ошибка, но и не ответ.',
    '',
  ]
  mkdirSync(resolve(repoRoot, 'reports/femida'), { recursive: true })
  writeFileSync(resolve(repoRoot, 'reports/femida/calibration.md'), `${lines.join('\n')}\n`, 'utf8')
  writeFileSync(
    resolve(repoRoot, 'reports/femida/calibration.json'),
    `${JSON.stringify({ at, ...result }, null, 2)}\n`,
    'utf8',
  )
  console.log(
    `[femida] калибровка: ${certificate} (${sets.length} наборов, ${Date.now() - started} мс)`,
  )
  console.log(
    `[femida] тройка: верные ${result.total.exact} (${((result.total.exact / result.total.positives) * 100).toFixed(1)} %) · неверные ${result.total.wrongAnswered + result.total.trapAnswered} · молчание ${silent} (${(silentRate * 100).toFixed(1)} %) · отзывчивость ${(answeredRate * 100).toFixed(1)} %`,
  )
  for (const stat of result.sets) {
    console.log(
      `  ${stat.set}: точных ${stat.exact}/${stat.answered}, неверных ${stat.wrongAnswered}, ловушек ${stat.trapAnswered}/${stat.trapTotal}`,
    )
  }
  console.log(`[femida] отчёт: ${resolve(repoRoot, 'reports/femida/calibration.md')}`)
}

main().catch((error) => {
  console.error(
    '[femida] калибровка не отработала:',
    error instanceof Error ? error.message : error,
  )
  process.exitCode = 1
})
