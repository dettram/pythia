/**
 * MCP-сервер оракула Pythia по stdio (JSON-RPC 2.0, newline-delimited):
 * `pnpm oracle:mcp`. В stdout идут только протокольные JSON-сообщения;
 * диагностика — в stderr. Инструменты: oracle_catalog, oracle_ask,
 * oracle_answer (только чтение, без LLM).
 *
 * Строки читаются кусками с пределом длины: гигантская строка не копится
 * в памяти до перевода строки, а получает ошибку JSON-RPC.
 */

import { handleOracleMcpLine, ORACLE_MCP_MAX_LINE, type OracleJsonRpcResponse } from './mcp.js'

const OVERSIZED_ERROR = {
  jsonrpc: '2.0',
  id: null,
  error: {
    code: -32600,
    message: `Строка запроса длиннее ${ORACLE_MCP_MAX_LINE} символов`,
  },
} as const

let buffer = ''
let skipping = false
let chain: Promise<void> = Promise.resolve()

function reportError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(`[oracle:mcp] ошибка обработки строки: ${message}\n`)
}

function enqueueLine(rawLine: string): void {
  const line = rawLine.replace(/\r$/, '')
  if (line.trim().length === 0) {
    return
  }
  chain = chain
    .then(async () => {
      const response: OracleJsonRpcResponse | null = await handleOracleMcpLine(line)
      if (response != null) {
        process.stdout.write(`${JSON.stringify(response)}\n`)
      }
    })
    .catch(reportError)
}

process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk: string) => {
  buffer += chunk
  for (;;) {
    const newline = buffer.indexOf('\n')
    if (newline < 0) {
      break
    }
    const line = buffer.slice(0, newline)
    buffer = buffer.slice(newline + 1)
    if (skipping) {
      skipping = false
      continue
    }
    if (line.length > ORACLE_MCP_MAX_LINE) {
      process.stdout.write(`${JSON.stringify(OVERSIZED_ERROR)}\n`)
      continue
    }
    enqueueLine(line)
  }
  if (buffer.length > ORACLE_MCP_MAX_LINE) {
    // Строка без перевода строки длиннее предела: сообщаем один раз и
    // отбрасываем её остаток до ближайшего \n.
    buffer = ''
    if (!skipping) {
      skipping = true
      process.stdout.write(`${JSON.stringify(OVERSIZED_ERROR)}\n`)
    }
  }
})
process.stdin.on('end', () => {
  if (!skipping && buffer.trim().length > 0) {
    enqueueLine(buffer)
  }
  buffer = ''
})
