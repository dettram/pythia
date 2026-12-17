/**
 * Синхронизация REST-источников реестра BI в локальный кэш SQLite:
 * `pnpm bi:sync` (или `pnpm bi:sync -- --registry путь`). Для каждого
 * источника kind='rest' скачивает JSON и атомарно обновляет кэш; источники
 * csv/sqlite не трогает. Ошибка одного источника не отменяет остальные —
 * код возврата 1, если был хотя бы один сбой.
 */

import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { materializeRestSource } from './rest.js'
import { parseBiRegistryJson } from './registry.js'
import { resolveBiRegistryPath } from './service.js'

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const flagIndex = args.indexOf('--registry')
  const registryArg = flagIndex >= 0 ? (args[flagIndex + 1] ?? null) : null
  const registryPath = registryArg ?? process.env.BI_REGISTRY_PATH ?? null
  if (registryPath == null || registryPath.length === 0) {
    console.log('[bi:sync] BI_REGISTRY_PATH не задан — REST-источников нет (демо-набор)')
    return
  }
  const file = resolveBiRegistryPath(registryPath)
  const loaded = parseBiRegistryJson(readFileSync(file, 'utf8'), dirname(file))
  const restSources = loaded.definition.sources.filter((source) => source.kind === 'rest')
  if (restSources.length === 0) {
    console.log('[bi:sync] в реестре нет REST-источников')
    return
  }
  let failed = 0
  for (const source of restSources) {
    const started = Date.now()
    try {
      const result = await materializeRestSource(source, { baseDir: loaded.baseDir })
      console.log(`[bi:sync] ${source.label}: строк ${result.rows} за ${Date.now() - started} мс`)
    } catch (error) {
      failed += 1
      console.error(
        `[bi:sync] ${source.label}: ошибка — ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
  if (failed > 0) {
    process.exitCode = 1
  }
}

void main()
