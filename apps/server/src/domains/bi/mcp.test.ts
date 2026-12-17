/**
 * MCP-сервер BI-контура (stdio JSON-RPC): инструменты каталога, вопроса,
 * структурного запроса и пульса; валидация аргументов и протокольные ошибки.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  BI_MCP_TOOLS,
  handleMcpLine,
  handleMcpMessage,
  MCP_PROTOCOL_VERSION,
  mcpActorForRole,
  type JsonRpcResponse,
  type McpToolResult,
} from './mcp.js'
import { BiService, LOCAL_OWNER } from './service.js'

const NOW = Date.parse('2026-12-17T12:00:00.000Z')

let tempDir = ''
let service: BiService
let savedRegistryPath: string | undefined

beforeAll(() => {
  savedRegistryPath = process.env.BI_REGISTRY_PATH
  delete process.env.BI_REGISTRY_PATH
  tempDir = mkdtempSync(join(tmpdir(), 'pythia-bi-mcp-'))
  service = new BiService({
    baseDir: tempDir,
    metaDbPath: join(tempDir, 'bi-meta.sqlite'),
    cacheTtlMs: 0,
    nowMs: () => NOW,
  })
})

afterAll(() => {
  service?.close()
  if (savedRegistryPath === undefined) {
    delete process.env.BI_REGISTRY_PATH
  } else {
    process.env.BI_REGISTRY_PATH = savedRegistryPath
  }
  rmSync(tempDir, { recursive: true, force: true })
})

function rpc(message: unknown): JsonRpcResponse {
  const response = handleMcpMessage(service, message)
  expect(response).not.toBeNull()
  return response as JsonRpcResponse
}

function rec(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>
}

function arr(value: unknown): unknown[] {
  return value as unknown[]
}

function parseText(text: string): unknown {
  return JSON.parse(text) as unknown
}

function callTool(
  name: string,
  args?: Record<string, unknown>,
  id: number | string = 1,
): { text: string; parsed: unknown; isError: boolean; response: JsonRpcResponse } {
  const response = rpc({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, ...(args === undefined ? {} : { arguments: args }) },
  })
  const result = rec(response.result) as unknown as McpToolResult
  const text = result.content[0]?.text ?? ''
  let parsed: unknown
  try {
    parsed = parseText(text)
  } catch {
    parsed = null
  }
  return { text, parsed, isError: result.isError === true, response }
}

describe('BI MCP: инициализация и список инструментов', () => {
  it('initialize возвращает протокол, сервер и возможности tools', () => {
    const response = rpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'test-client', version: '1.0.0' },
      },
    })
    const result = rec(response.result)
    expect(result.protocolVersion).toBe('2025-03-26')
    expect(rec(result.serverInfo)).toMatchObject({ name: 'pythia-bi' })
    expect(rec(result.capabilities)).toHaveProperty('tools')
    expect(String(result.instructions)).toContain('bi_catalog')

    const unsupported = rpc({
      jsonrpc: '2.0',
      id: 2,
      method: 'initialize',
      params: { protocolVersion: '2099-01-01' },
    })
    expect(rec(unsupported.result).protocolVersion).toBe(MCP_PROTOCOL_VERSION)
  })

  it('нотификация без id не получает ответа, ping отвечает пустым результатом', () => {
    expect(
      handleMcpMessage(service, { jsonrpc: '2.0', method: 'notifications/initialized' }),
    ).toBeNull()
    expect(
      handleMcpMessage(service, { jsonrpc: '2.0', method: 'notifications/cancelled' }),
    ).toBeNull()
    const ping = rpc({ jsonrpc: '2.0', id: 'p', method: 'ping' })
    expect(ping.result).toEqual({})
  })

  it('tools/list отдаёт четыре безопасных инструмента без SQL и записи', () => {
    const response = rpc({ jsonrpc: '2.0', id: 3, method: 'tools/list' })
    const tools = arr(rec(response.result).tools).map(rec)
    expect(tools.map((tool) => tool.name)).toEqual(['bi_catalog', 'bi_ask', 'bi_query', 'bi_pulse'])
    for (const tool of tools) {
      expect(typeof tool.description).toBe('string')
      expect(String(tool.description).length).toBeGreaterThan(30)
      expect(rec(tool.inputSchema)).toMatchObject({ type: 'object' })
    }
    expect(BI_MCP_TOOLS.map((tool) => tool.name)).not.toContain('bi_sql')
    const querySchema = rec(tools.find((tool) => tool.name === 'bi_query')?.inputSchema)
    expect(Object.keys(rec(querySchema.properties))).not.toContain('sql')
    expect(Object.keys(rec(querySchema.properties))).toEqual([
      'metric',
      'period',
      'filters',
      'groupBy',
      'limit',
      'action',
      'order',
    ])
  })
})

describe('BI MCP: инструменты чтения', () => {
  it('bi_catalog отдаёт показатели и измерения без путей источников', () => {
    const { parsed, isError } = callTool('bi_catalog', {})
    expect(isError).toBe(false)
    const catalog = rec(parsed)
    expect(arr(catalog.metrics).length).toBeGreaterThanOrEqual(10)
    expect(arr(catalog.dimensions).length).toBeGreaterThanOrEqual(3)
    const source = rec(arr(catalog.sources)[0])
    expect(source).toHaveProperty('id', 'sales')
    expect(source).not.toHaveProperty('path')
    expect(source).not.toHaveProperty('url')
    expect(JSON.stringify(catalog.sources)).not.toContain('bi-demo.sqlite')
  })

  it('bi_ask отвечает с provenance и честно отказывает на непонятом вопросе', () => {
    const answered = callTool('bi_ask', {
      question: 'какая выручка в Москве за последние 7 дней?',
    })
    expect(answered.isError).toBe(false)
    const asking = rec(answered.parsed)
    expect(asking.outcome).toBe('answer')
    const answer = rec(asking.answer)
    expect(answer.status).toBe('answer')
    const provenance = rec(answer.provenance)
    expect(String(provenance.sql)).toContain('?')
    expect(String(provenance.sql)).not.toContain('moscow')
    expect(arr(provenance.params)).toContain('moscow')
    expect(arr(provenance.lineage).length).toBeGreaterThan(0)
    expect(String(provenance.owner).length).toBeGreaterThan(0)

    const refused = callTool('bi_ask', { question: 'какая погода в Минске?' })
    expect(refused.isError).toBe(false)
    const refusal = rec(refused.parsed)
    expect(refusal.outcome).toBe('refuse')
    expect(refusal.answer).toBeNull()
    expect(String(refusal.reason)).toContain('показател')
  })

  it('bi_query принимает структурную рамку, фильтры и действие CHANGE', () => {
    const value = callTool('bi_query', {
      metric: 'sales.revenue',
      period: { kind: 'LAST_DAYS', days: 7 },
      filters: [{ dimension: 'region', values: ['moscow'] }],
    })
    expect(value.isError).toBe(false)
    const answer = rec(value.parsed)
    expect(answer.status).toBe('answer')
    expect(answer.rawValue as number).toBeGreaterThan(0)
    const provenance = rec(answer.provenance)
    expect(arr(provenance.params)).toContain('moscow')
    expect(String(provenance.sql)).not.toContain('moscow')

    const change = callTool('bi_query', {
      metric: 'sales.revenue',
      period: { kind: 'LAST_DAYS', days: 30 },
      action: 'CHANGE',
    })
    expect(rec(change.parsed)).toMatchObject({ status: 'answer', unit: '%' })

    const unknown = callTool('bi_query', { metric: 'sales.unknown' })
    expect(unknown.isError).toBe(false)
    expect(rec(unknown.parsed).status).toBe('unknown')
    expect(String(rec(unknown.parsed).reason)).toContain('не найден')
  })

  it('bi_pulse отдаёт карточки и честный UNKNOWN для пустого периода', () => {
    const pulse = callTool('bi_pulse', {})
    expect(pulse.isError).toBe(false)
    const cards = arr(pulse.parsed).map(rec)
    expect(cards.length).toBeGreaterThanOrEqual(10)
    expect(cards[0]).toMatchObject({ metric: 'sales.revenue', status: 'answer' })

    const empty = callTool('bi_pulse', { period: { kind: 'YEAR', year: 2020 } })
    expect(empty.isError).toBe(false)
    const emptyCards = arr(empty.parsed).map(rec)
    expect(emptyCards.length).toBeGreaterThan(0)
    for (const card of emptyCards) {
      expect(card.status).toBe('unknown')
      expect(card.value).toBeNull()
      expect(String(card.reason).length).toBeGreaterThan(0)
    }
  })

  it('роль MCP применяется к запросам и попадает в аудит как mcp-<роль>', () => {
    const viewer = mcpActorForRole('viewer')
    expect(viewer).toMatchObject({ role: 'viewer', login: 'mcp-viewer' })
    const response = handleMcpMessage(
      service,
      {
        jsonrpc: '2.0',
        id: 21,
        method: 'tools/call',
        params: {
          name: 'bi_query',
          arguments: { metric: 'sales.revenue', period: { kind: 'LAST_DAYS', days: 7 } },
        },
      },
      viewer,
    )
    expect(response?.error).toBeUndefined()
    const audit = service.listAudit(LOCAL_OWNER, 50)
    expect(audit.some((entry) => entry.login === 'mcp-viewer' && entry.action === 'query')).toBe(
      true,
    )
    expect(mcpActorForRole('owner')).toBe(LOCAL_OWNER)
  })
})

describe('BI MCP: ошибки протокола и аргументов', () => {
  it('некорректный JSON и неизвестный метод дают коды -32700 / -32601', () => {
    const badJson = handleMcpLine(service, '{не json')
    expect(badJson?.error?.code).toBe(-32700)
    const unknownMethod = rpc({ jsonrpc: '2.0', id: 7, method: 'resources/list' })
    expect(unknownMethod.error?.code).toBe(-32601)
    const badRequest = rpc({ jsonrpc: '1.0', id: 8, method: 'ping' })
    expect(badRequest.error?.code).toBe(-32600)
    const batch = rpc([{ jsonrpc: '2.0', id: 9, method: 'ping' }])
    expect(batch.error?.code).toBe(-32600)
  })

  it('неизвестный инструмент — ошибка -32602, плохие аргументы — isError', () => {
    const unknownTool = rpc({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'bi_sql', arguments: {} },
    })
    expect(unknownTool.error?.code).toBe(-32602)
    expect(String(unknownTool.error?.message)).toContain('bi_sql')

    const missingMetric = callTool('bi_query', { period: { kind: 'TODAY' } })
    expect(missingMetric.isError).toBe(true)
    expect(missingMetric.text).toContain('metric')

    const badPeriod = callTool('bi_query', {
      metric: 'sales.revenue',
      period: { kind: 'CENTURY' },
    })
    expect(badPeriod.isError).toBe(true)
    expect(badPeriod.text).toContain('period.kind')

    const badFilter = callTool('bi_query', {
      metric: 'sales.revenue',
      filters: [{ dimension: 'region', values: [] }],
    })
    expect(badFilter.isError).toBe(true)
    expect(badFilter.text).toContain('values')

    const extraField = callTool('bi_query', {
      metric: 'sales.revenue',
      sql: 'SELECT 1',
    })
    expect(extraField.isError).toBe(true)
    expect(extraField.text).toContain('sql')

    const emptyQuestion = callTool('bi_ask', { question: '   ' })
    expect(emptyQuestion.isError).toBe(true)

    const longQuestion = callTool('bi_ask', { question: 'а'.repeat(1001) })
    expect(longQuestion.isError).toBe(true)
    expect(longQuestion.text).toContain('1000')

    const badPulse = callTool('bi_pulse', { period: { kind: 'LAST_DAYS', days: 'семь' } })
    expect(badPulse.isError).toBe(true)
    expect(badPulse.text).toContain('days')

    const extraCatalog = callTool('bi_catalog', { limit: 5 })
    expect(extraCatalog.isError).toBe(true)
  })
})
