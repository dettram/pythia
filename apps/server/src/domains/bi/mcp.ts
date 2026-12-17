/**
 * MCP-сервер BI-контура Pythia (stdio, JSON-RPC 2.0): инструменты для
 * агентов поверх того же детерминированного ядра, что biAsk/biQuery/biPulse.
 * Без LLM, без SQL-консоли и без доступа к записи; значения — только из
 * реестра, provenance и честный отказ возвращаются как есть.
 */

import { BiService, LOCAL_OWNER } from './service.js'
import type {
  BiAction,
  BiActor,
  BiFilterInput,
  BiPeriodInput,
  BiQueryInput,
  BiRankOrder,
  BiRole,
} from './types.js'

export const MCP_PROTOCOL_VERSION = '2025-06-18'
export const MCP_SERVER_INFO = { name: 'pythia-bi', version: '0.1.1' } as const
const SUPPORTED_PROTOCOL_VERSIONS = new Set(['2025-06-18', '2025-03-26', '2024-11-05'])

export interface McpToolDefinition {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export interface McpContentItem {
  type: 'text'
  text: string
}

export interface McpToolResult {
  content: McpContentItem[]
  isError: boolean
}

export interface JsonRpcErrorObject {
  code: number
  message: string
  data?: unknown
}

export interface JsonRpcResponse {
  jsonrpc: '2.0'
  id: string | number | null
  result?: unknown
  error?: JsonRpcErrorObject
}

class McpInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'McpInputError'
  }
}

const PERIOD_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  description:
    'Период: TODAY, YESTERDAY, LAST_DAYS (days 1..3650), MONTH (year, month 1..12) или YEAR (year). Без периода берётся период показателя по умолчанию.',
  properties: {
    kind: {
      type: 'string',
      enum: ['TODAY', 'YESTERDAY', 'LAST_DAYS', 'MONTH', 'YEAR'],
      description: 'Вид периода',
    },
    days: { type: 'integer', minimum: 1, maximum: 3650, description: 'Для LAST_DAYS' },
    year: { type: 'integer', minimum: 1900, maximum: 2100, description: 'Для MONTH и YEAR' },
    month: { type: 'integer', minimum: 1, maximum: 12, description: 'Для MONTH' },
  },
  required: ['kind'],
  additionalProperties: false,
}

const FILTER_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    dimension: { type: 'string', description: 'id измерения из bi_catalog' },
    values: {
      type: 'array',
      items: { type: 'string' },
      minItems: 1,
      description: 'Канонические значения измерения из bi_catalog',
    },
  },
  required: ['dimension', 'values'],
  additionalProperties: false,
}

const BI_QUERY_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    metric: { type: 'string', description: 'id показателя из bi_catalog' },
    period: PERIOD_INPUT_SCHEMA,
    filters: {
      type: 'array',
      items: FILTER_INPUT_SCHEMA,
      description: 'Фильтры по измерениям (значения только из реестра)',
    },
    groupBy: {
      type: ['string', 'null'],
      description: 'id измерения для среза/рейтинга; null — одно число',
    },
    limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Лимит строк среза' },
    action: { type: 'string', enum: ['VALUE', 'CHANGE'], description: 'Значение или изменение' },
    order: { type: 'string', enum: ['DESC', 'ASC'], description: 'Порядок среза' },
  },
  required: ['metric'],
  additionalProperties: false,
}

export const BI_MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'bi_catalog',
    description:
      'Каталог BI-реестра Pythia (metrics-as-code): показатели с id, подписью, единицей, владельцем, периодом по умолчанию, измерениями и целью; измерения со значениями. Пути к файлам источников не раскрываются.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'bi_ask',
    description:
      'Задать вопрос словами по реестру BI (детерминированный разбор без LLM): показатель × период × фильтры × разрез/топ × изменение. Возвращает outcome answer/refuse, понятую рамку, ответ с provenance (SQL, bind-параметры, линейка, владелец, свежесть) или честный отказ с причиной.',
    inputSchema: {
      type: 'object',
      properties: {
        question: {
          type: 'string',
          minLength: 1,
          maxLength: 1000,
          description: 'Вопрос по-русски, например «какая выручка в Москве за последние 7 дней?»',
        },
      },
      required: ['question'],
      additionalProperties: false,
    },
  },
  {
    name: 'bi_query',
    description:
      'Структурный BI-запрос по реестру: показатель × период × фильтры × разрез (groupBy) × действие VALUE/CHANGE. Возвращает число или срез с provenance или честный отказ status UNKNOWN с причиной.',
    inputSchema: BI_QUERY_INPUT_SCHEMA,
  },
  {
    name: 'bi_pulse',
    description:
      'Пульс показателей: значение за период, изменение к предыдущему периоду, краткая сводка и прогресс к цели; для показателей без данных — status UNKNOWN с причиной.',
    inputSchema: {
      type: 'object',
      properties: { period: PERIOD_INPUT_SCHEMA },
      additionalProperties: false,
    },
  },
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function rejectUnknownKeys(
  raw: Record<string, unknown>,
  allowed: readonly string[],
  field: string,
): void {
  for (const key of Object.keys(raw)) {
    if (!allowed.includes(key)) {
      throw new McpInputError(`Поле «${field}.${key}» не поддерживается`)
    }
  }
}

function readInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new McpInputError(`Поле «${field}» должно быть целым числом`)
  }
  return value
}

const PERIOD_KIND_FROM_NAME: Record<string, BiPeriodInput['kind']> = {
  TODAY: 'today',
  YESTERDAY: 'yesterday',
  LAST_DAYS: 'lastDays',
  MONTH: 'month',
  YEAR: 'year',
}

function parsePeriod(raw: unknown, field = 'period'): BiPeriodInput | null {
  if (raw == null) {
    return null
  }
  if (!isRecord(raw)) {
    throw new McpInputError(`Поле «${field}» должно быть объектом периода`)
  }
  rejectUnknownKeys(raw, ['kind', 'days', 'year', 'month'], field)
  const rawKind = typeof raw.kind === 'string' ? raw.kind.trim().toUpperCase() : ''
  const kind = PERIOD_KIND_FROM_NAME[rawKind]
  if (kind == null) {
    throw new McpInputError(
      `Поле «${field}.kind»: допустимо TODAY, YESTERDAY, LAST_DAYS, MONTH, YEAR`,
    )
  }
  const period: BiPeriodInput = { kind }
  if (raw.days != null) {
    period.days = readInteger(raw.days, `${field}.days`)
  }
  if (raw.year != null) {
    period.year = readInteger(raw.year, `${field}.year`)
  }
  if (raw.month != null) {
    period.month = readInteger(raw.month, `${field}.month`)
  }
  return period
}

function parseFilters(raw: unknown): BiFilterInput[] {
  if (raw == null) {
    return []
  }
  if (!Array.isArray(raw)) {
    throw new McpInputError('Поле «filters» должно быть массивом фильтров')
  }
  return raw.map((item, index) => {
    const field = `filters[${index}]`
    if (!isRecord(item)) {
      throw new McpInputError(`Поле «${field}» должно быть объектом фильтра`)
    }
    rejectUnknownKeys(item, ['dimension', 'values'], field)
    if (typeof item.dimension !== 'string' || item.dimension.trim().length === 0) {
      throw new McpInputError(`Поле «${field}.dimension» должно быть непустой строкой`)
    }
    if (!Array.isArray(item.values) || item.values.length === 0) {
      throw new McpInputError(`Поле «${field}.values» должно быть непустым массивом строк`)
    }
    const values: string[] = []
    for (const [valueIndex, value] of item.values.entries()) {
      if (typeof value !== 'string') {
        throw new McpInputError(`Поле «${field}.values[${valueIndex}]» должно быть строкой`)
      }
      values.push(value)
    }
    return { dimension: item.dimension.trim(), values }
  })
}

const ACTION_FROM_NAME: Record<string, BiAction> = { VALUE: 'value', CHANGE: 'change' }
const ORDER_FROM_NAME: Record<string, BiRankOrder> = { DESC: 'desc', ASC: 'asc' }

function parseQueryInput(raw: Record<string, unknown>): BiQueryInput {
  rejectUnknownKeys(
    raw,
    ['metric', 'period', 'filters', 'groupBy', 'limit', 'action', 'order'],
    'input',
  )
  if (typeof raw.metric !== 'string' || raw.metric.trim().length === 0) {
    throw new McpInputError(
      'Поле «metric» должно быть непустой строкой — id показателя из bi_catalog',
    )
  }
  let groupBy: string | null = null
  if (raw.groupBy != null) {
    if (typeof raw.groupBy !== 'string') {
      throw new McpInputError('Поле «groupBy» должно быть строкой — id измерения из bi_catalog')
    }
    groupBy = raw.groupBy.trim()
  }
  let limit: number | null = null
  if (raw.limit != null) {
    limit = readInteger(raw.limit, 'limit')
  }
  let action: BiAction | null = null
  if (raw.action != null) {
    if (typeof raw.action !== 'string') {
      throw new McpInputError('Поле «action»: допустимо VALUE или CHANGE')
    }
    action = ACTION_FROM_NAME[raw.action.trim().toUpperCase()] ?? null
    if (action == null) {
      throw new McpInputError('Поле «action»: допустимо VALUE или CHANGE')
    }
  }
  let order: BiRankOrder | null = null
  if (raw.order != null) {
    if (typeof raw.order !== 'string') {
      throw new McpInputError('Поле «order»: допустимо DESC или ASC')
    }
    order = ORDER_FROM_NAME[raw.order.trim().toUpperCase()] ?? null
    if (order == null) {
      throw new McpInputError('Поле «order»: допустимо DESC или ASC')
    }
  }
  return {
    metric: raw.metric.trim(),
    period: parsePeriod(raw.period),
    filters: parseFilters(raw.filters),
    groupBy,
    limit,
    action,
    order,
  }
}

function emptyArguments(raw: unknown): Record<string, unknown> {
  if (raw == null) {
    return {}
  }
  if (!isRecord(raw)) {
    throw new McpInputError('Аргументы инструмента должны быть объектом')
  }
  return raw
}

function executeTool(
  service: BiService,
  name: string,
  rawArguments: unknown,
  actor: BiActor,
): unknown {
  if (name === 'bi_catalog') {
    const args = emptyArguments(rawArguments)
    rejectUnknownKeys(args, [], 'arguments')
    return service.catalog()
  }
  if (name === 'bi_ask') {
    const args = emptyArguments(rawArguments)
    rejectUnknownKeys(args, ['question'], 'arguments')
    if (typeof args.question !== 'string' || args.question.trim().length === 0) {
      throw new McpInputError('Поле «question» должно быть непустой строкой')
    }
    const question = args.question.trim()
    if (question.length > 1000) {
      throw new McpInputError('Вопрос длиннее 1000 символов')
    }
    return service.ask(question, actor)
  }
  if (name === 'bi_query') {
    const args = emptyArguments(rawArguments)
    return service.query(parseQueryInput(args), actor)
  }
  if (name === 'bi_pulse') {
    const args = emptyArguments(rawArguments)
    rejectUnknownKeys(args, ['period'], 'arguments')
    return service.pulse(parsePeriod(args.period), actor)
  }
  throw new McpInputError(`Инструмент «${name}» не найден`)
}

/** Локальный актор MCP по роли (owner — локальный владелец, viewer получает RLS/CLS). */
export function mcpActorForRole(role: BiRole): BiActor {
  if (role === 'owner') {
    return LOCAL_OWNER
  }
  return {
    id: `mcp-${role}`,
    login: `mcp-${role}`,
    name: role === 'analyst' ? 'MCP (аналитик)' : 'MCP (наблюдатель)',
    role,
    workspaceId: 'default',
  }
}

function toolResult(payload: unknown, isError = false): McpToolResult {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2)
  return { content: [{ type: 'text', text }], isError }
}

function rpcError(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcResponse {
  return {
    jsonrpc: '2.0',
    id,
    error: { code, message, ...(data === undefined ? {} : { data }) },
  }
}

function rpcResult(id: string | number | null, result: unknown): JsonRpcResponse {
  return { jsonrpc: '2.0', id, result }
}

function negotiateProtocolVersion(params: unknown): string {
  const requested =
    isRecord(params) && typeof params.protocolVersion === 'string'
      ? params.protocolVersion.trim()
      : null
  if (requested != null && SUPPORTED_PROTOCOL_VERSIONS.has(requested)) {
    return requested
  }
  return MCP_PROTOCOL_VERSION
}

/**
 * Обработка одного JSON-RPC сообщения MCP. Возвращает ответ или null для
 * нотификаций (без id), на которые по протоколу отвечать нельзя.
 */
export function handleMcpMessage(
  service: BiService,
  message: unknown,
  actor: BiActor = LOCAL_OWNER,
): JsonRpcResponse | null {
  if (!isRecord(message)) {
    return rpcError(null, -32600, 'Некорректный JSON-RPC запрос')
  }
  const hasId = Object.prototype.hasOwnProperty.call(message, 'id')
  const rawId = message.id
  const validId =
    rawId == null || typeof rawId === 'string' || typeof rawId === 'number' ? (rawId ?? null) : null
  if (!hasId) {
    // Нотификации (включая notifications/initialized) ответа не требуют.
    if (message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return rpcError(null, -32600, 'Некорректный JSON-RPC запрос')
    }
    return null
  }
  if (message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return rpcError(validId, -32600, 'Некорректный JSON-RPC запрос')
  }
  const method = message.method
  const params = message.params

  try {
    if (method === 'initialize') {
      return rpcResult(validId, {
        protocolVersion: negotiateProtocolVersion(params),
        capabilities: { tools: {} },
        serverInfo: { ...MCP_SERVER_INFO },
        instructions:
          'Детерминированный BI-контур Pythia: сначала вызовите bi_catalog, затем bi_ask (вопрос словами), bi_query (структурная рамка) или bi_pulse. Числа считает код без LLM; provenance и честный отказ возвращаются как есть.',
      })
    }
    if (method === 'ping') {
      return rpcResult(validId, {})
    }
    if (method === 'tools/list') {
      return rpcResult(validId, { tools: BI_MCP_TOOLS })
    }
    if (method === 'tools/call') {
      if (!isRecord(params)) {
        return rpcError(validId, -32602, 'Параметры tools/call должны быть объектом')
      }
      if (typeof params.name !== 'string' || params.name.trim().length === 0) {
        return rpcError(validId, -32602, 'Поле params.name должно быть непустой строкой')
      }
      const name = params.name.trim()
      if (!BI_MCP_TOOLS.some((tool) => tool.name === name)) {
        return rpcError(validId, -32602, `Инструмент «${name}» не найден`)
      }
      try {
        const payload = executeTool(service, name, params.arguments, actor)
        return rpcResult(validId, toolResult(payload))
      } catch (error) {
        if (error instanceof McpInputError) {
          return rpcResult(validId, toolResult(error.message, true))
        }
        const messageText = error instanceof Error ? error.message : String(error)
        return rpcResult(validId, toolResult(`Ошибка BI-запроса: ${messageText}`, true))
      }
    }
    return rpcError(validId, -32601, `Метод не найден: ${method}`)
  } catch (error) {
    const messageText = error instanceof Error ? error.message : String(error)
    return rpcError(validId, -32603, `Внутренняя ошибка MCP: ${messageText}`)
  }
}

/** Удобная обёртка для stdio-строки: ошибка JSON даёт JSON-RPC -32700. */
export function handleMcpLine(
  service: BiService,
  line: string,
  actor: BiActor = LOCAL_OWNER,
): JsonRpcResponse | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(line) as unknown
  } catch {
    return rpcError(null, -32700, 'Некорректный JSON')
  }
  return handleMcpMessage(service, parsed, actor)
}
