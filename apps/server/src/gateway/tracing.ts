import { RemoteGraphQLDataSource } from '@apollo/gateway'
import { subgraphRequestsTotal } from './metrics.js'

export interface TraceSpan {
  subgraph: string
  durationMs: number
  error?: string
}

export interface TraceRecord {
  traceId: string
  operation: string
  startedAt: number
  durationMs: number
  status: 'ok' | 'error'
  /** Ответ выдан из кэша ответов шлюза (настоящее попадание, а не «нет спанов»). */
  fromCache: boolean
  /** Сообщение об ошибке запроса (валидация, недоступная подграфа); undefined — ошибок нет. */
  error?: string
  spans: TraceSpan[]
}

export interface GatewayContext {
  traceId: string
  operation: string
  startedAt: number
  fromCache: boolean
  spanStart: Record<string, number>
  spans: TraceSpan[]
  /** Authorization для подграфы bi (B2): пробрасывается только в неё. */
  biAuthorization?: string
}

const TRACE_LIMIT = 100
const traces: TraceRecord[] = []

/** Опросы экрана мониторинга: сами по себе шум, кольцо «последних трейсов» не должны забивать. */
const INTERNAL_OPERATION = 'GatewayMonitoring'

export function createGatewayContext(
  operation: string,
  fromCache = false,
  biAuthorization?: string,
): GatewayContext {
  return {
    traceId: crypto.randomUUID(),
    operation,
    startedAt: performance.now(),
    fromCache,
    spanStart: {},
    spans: [],
    ...(biAuthorization == null ? {} : { biAuthorization }),
  }
}

/** Собирает сообщения ошибок запроса в одну строку для трейса. */
function errorText(errors: readonly unknown[]): string | undefined {
  const messages = errors
    .map((error) => {
      if (error instanceof Error) {
        return error.message
      }
      const message = (error as { message?: unknown } | null)?.message
      return typeof message === 'string' ? message : String(error)
    })
    .filter((message) => message.length > 0)
  return messages.length > 0 ? messages.join('; ') : undefined
}

export function finishTrace(context: GatewayContext, errors: readonly unknown[]): void {
  if (context.operation === INTERNAL_OPERATION) {
    return
  }
  const error = errorText(errors)
  const record: TraceRecord = {
    traceId: context.traceId,
    operation: context.operation,
    startedAt: context.startedAt,
    durationMs: performance.now() - context.startedAt,
    status: errors.length > 0 ? 'error' : 'ok',
    fromCache: context.fromCache,
    error,
    spans: [...context.spans],
  }
  traces.push(record)
  if (traces.length > TRACE_LIMIT) {
    traces.shift()
  }
}

export function recentTraces(limit = 20): TraceRecord[] {
  return traces.slice(-limit).reverse()
}

/** Трейс ответа из кэша ответов: подграфы не вызывались, спанов нет, fromCache. */
export function recordCacheHitTrace(operation: string, durationMs: number): void {
  if (operation === INTERNAL_OPERATION) {
    return
  }
  const record: TraceRecord = {
    traceId: crypto.randomUUID(),
    operation,
    startedAt: performance.now(),
    durationMs,
    status: 'ok',
    fromCache: true,
    spans: [],
  }
  traces.push(record)
  if (traces.length > TRACE_LIMIT) {
    traces.shift()
  }
}

type WillSendArgs = Parameters<NonNullable<RemoteGraphQLDataSource['willSendRequest']>>[0]
type DidReceiveArgs = Parameters<NonNullable<RemoteGraphQLDataSource['didReceiveResponse']>>[0]

/**
 * Дата-сорс шлюза: каждому запросу к подграфе ставит заголовок трассировки
 * x-trace-id и пишет спан (подграфа + длительность + ошибка) в контекст трейса.
 */
export class TracingDataSource extends RemoteGraphQLDataSource {
  constructor(
    url: string,
    private readonly subgraphName: string,
  ) {
    super({ url })
  }

  async willSendRequest({ request, context }: WillSendArgs): Promise<void> {
    // На фазе загрузки схемы контекста запроса нет — ставим заглушки.
    const gatewayContext = context as Partial<GatewayContext> | undefined
    request.http?.headers.set('x-trace-id', gatewayContext?.traceId ?? 'schema-load')
    // Токен BI-сессии уходит только в подграфу bi — остальным он не нужен.
    if (this.subgraphName === 'bi' && gatewayContext?.biAuthorization != null) {
      request.http?.headers.set('authorization', gatewayContext.biAuthorization)
    }
    if (gatewayContext?.spanStart) {
      gatewayContext.spanStart[this.subgraphName] = performance.now()
    }
  }

  async didReceiveResponse({
    response,
    context,
  }: DidReceiveArgs): Promise<DidReceiveArgs['response']> {
    const gatewayContext = context as Partial<GatewayContext> | undefined
    const startedAt = gatewayContext?.spanStart?.[this.subgraphName]
    if (startedAt != null && gatewayContext?.spans) {
      const error = response.errors?.length
        ? response.errors.map((graphqlError) => graphqlError.message).join('; ')
        : undefined
      gatewayContext.spans.push({
        subgraph: this.subgraphName,
        durationMs: performance.now() - startedAt,
        error,
      })
      subgraphRequestsTotal.inc({ subgraph: this.subgraphName, status: error ? 'error' : 'ok' })
    }
    return response
  }

  /**
   * Сетевая ошибка подграфы (didReceiveResponse не вызывается): пишем спан с ошибкой,
   * чтобы трейс не выглядел «кэшем» без спанов. Контекст — четвёртый параметр.
   */
  didEncounterError(
    error: Error,
    _fetchRequest: unknown,
    _fetchResponse: unknown,
    context?: unknown,
  ): void {
    const gatewayContext = context as Partial<GatewayContext> | undefined
    const startedAt = gatewayContext?.spanStart?.[this.subgraphName]
    if (gatewayContext?.spans) {
      gatewayContext.spans.push({
        subgraph: this.subgraphName,
        durationMs: startedAt != null ? performance.now() - startedAt : 0,
        error: error.message,
      })
      subgraphRequestsTotal.inc({ subgraph: this.subgraphName, status: 'error' })
    }
  }
}
