/**
 * MCP-сервер BI-контура Pythia по stdio (JSON-RPC 2.0, newline-delimited):
 * `pnpm bi:mcp` (опционально `-- --registry путь` или BI_REGISTRY_PATH).
 * В stdout идут только протокольные JSON-сообщения; диагностика — в stderr.
 * Инструменты: bi_catalog, bi_ask, bi_query, bi_pulse (только чтение).
 */

import { createInterface } from 'node:readline'

import { handleMcpLine, mcpActorForRole } from './mcp.js'
import { BiService } from './service.js'
import type { BiRole } from './types.js'

function argValue(flag: string): string | null {
  const index = process.argv.indexOf(flag)
  return index >= 0 ? (process.argv[index + 1] ?? null) : null
}

function main(): void {
  const registryArg = argValue('--registry')
  const roleArg = argValue('--role') ?? process.env.BI_MCP_ROLE ?? 'owner'
  const role = roleArg.trim().toLowerCase()
  if (role !== 'owner' && role !== 'analyst' && role !== 'viewer') {
    process.stderr.write(
      `[bi:mcp] неизвестная роль «${roleArg}»: допустимо owner, analyst или viewer\n`,
    )
    process.exit(1)
  }
  const actor = mcpActorForRole(role as BiRole)
  let service: BiService
  try {
    service = new BiService(registryArg == null ? {} : { registryPath: registryArg })
  } catch (error) {
    process.stderr.write(
      `[bi:mcp] загрузка BI-реестра не удалась: ${error instanceof Error ? error.message : String(error)}\n`,
    )
    process.exit(1)
  }

  // Закрытый конец stdout (клиент завершился) не должен ронять процесс ошибкой EPIPE.
  process.stdout.on('error', () => {
    service.close()
    process.exitCode = 0
  })

  const reader = createInterface({ input: process.stdin, crlfDelay: Infinity })
  reader.on('line', (line) => {
    const trimmed = line.trim()
    if (trimmed.length === 0) {
      return
    }
    const response = handleMcpLine(service, trimmed, actor)
    if (response != null) {
      process.stdout.write(`${JSON.stringify(response)}\n`)
    }
  })
  reader.on('close', () => {
    service.close()
  })
}

main()
