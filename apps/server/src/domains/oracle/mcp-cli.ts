/**
 * MCP-сервер оракула Pythia по stdio (JSON-RPC 2.0, newline-delimited):
 * `pnpm oracle:mcp`. В stdout идут только протокольные JSON-сообщения;
 * диагностика — в stderr. Инструменты: oracle_catalog, oracle_ask,
 * oracle_answer (только чтение, без LLM).
 */

import { createInterface } from 'node:readline'

import { handleOracleMcpLine } from './mcp.js'

function main(): void {
  const reader = createInterface({ input: process.stdin, crlfDelay: Infinity })
  reader.on('line', (line) => {
    const trimmed = line.trim()
    if (trimmed.length === 0) {
      return
    }
    void handleOracleMcpLine(trimmed)
      .then((response) => {
        if (response != null) {
          process.stdout.write(`${JSON.stringify(response)}\n`)
        }
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        process.stderr.write(`[oracle:mcp] ошибка обработки строки: ${message}\n`)
      })
  })
}

main()
