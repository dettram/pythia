import promClient from 'prom-client'
import type { NextFunction, Request, Response } from 'express'

promClient.collectDefaultMetrics({ prefix: 'pythia_' })

export const httpRequestsTotal = new promClient.Counter({
  name: 'pythia_http_requests_total',
  help: 'HTTP-запросы к шлюзу',
  labelNames: ['route', 'code'] as const,
})

export const httpDurationSeconds = new promClient.Histogram({
  name: 'pythia_http_request_duration_seconds',
  help: 'Длительность HTTP-запросов к шлюзу, секунды',
  labelNames: ['route'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
})

export const httpInFlight = new promClient.Gauge({
  name: 'pythia_http_in_flight',
  help: 'HTTP-запросы в обработке',
})

export const graphqlOperationsTotal = new promClient.Counter({
  name: 'pythia_graphql_operations_total',
  help: 'GraphQL-операции по имени',
  labelNames: ['operation'] as const,
})

export const subgraphRequestsTotal = new promClient.Counter({
  name: 'pythia_subgraph_requests_total',
  help: 'Запросы шлюза к подграфам',
  labelNames: ['subgraph', 'status'] as const,
})

export const rateLimitedTotal = new promClient.Counter({
  name: 'pythia_rate_limited_total',
  help: 'Запросы, отклонённые ограничителем частоты',
})

export const cacheHitsTotal = new promClient.Counter({
  name: 'pythia_cache_hits_total',
  help: 'Попадания в кэш ответов шлюза',
})

export const cacheStaleTotal = new promClient.Counter({
  name: 'pythia_cache_stale_hits_total',
  help: 'Ответы, отданные из кэша с истёкшим TTL (stale-while-revalidate)',
})

export const graphqlInFlight = new promClient.Gauge({
  name: 'pythia_graphql_in_flight',
  help: 'Одновременные GraphQL-запросы в допуске шлюза (после кэша и ограничителя)',
})

export const gatewayMaxInflight = new promClient.Gauge({
  name: 'pythia_gateway_max_inflight',
  help: 'Предел одновременных GraphQL-запросов шлюза (GATEWAY_MAX_INFLIGHT)',
})

export const gatewayOverloadedTotal = new promClient.Counter({
  name: 'pythia_gateway_overloaded_total',
  help: 'Запросы, отклонённые допуском шлюза (503 OVERLOADED)',
})

/** Кольцо последних запросов для живой статистики /monitoring. */
export interface Sample {
  ts: number
  durationMs: number
}

// Предохранитель кольца: пробы чистятся по времени окна (см. recordSample),
// счётчик страхует лишь от экстремальных темпов — 10 с при 1200 rps.
const SAMPLES_LIMIT = 12_000
const RECENT_WINDOW_MS = 10_000

const samples: Sample[] = []
let totalRequests = 0

export interface LatencyStats {
  requests: number
  rps: number
  avgMs: number
  p50Ms: number
  p95Ms: number
}

/**
 * Считает статистику из проб: total — по счётчику всех запросов с момента старта
 * (кольцо проб capped, поэтому samples.length замирал на ёмкости кольца), rps/avg/перцентили —
 * только по свежим пробам последнего окна, а не по всему кольцу.
 */
export function computeLatencyStats(
  probeSamples: readonly Sample[],
  total: number,
  now: number,
): LatencyStats {
  const recent = probeSamples.filter((sample) => now - sample.ts < RECENT_WINDOW_MS)
  const durations = recent.map((sample) => sample.durationMs).sort((a, b) => a - b)
  const avg =
    durations.length > 0 ? durations.reduce((sum, value) => sum + value, 0) / durations.length : 0
  return {
    requests: total,
    rps: Number((recent.length / (RECENT_WINDOW_MS / 1000)).toFixed(1)),
    avgMs: Number(avg.toFixed(1)),
    p50Ms: Number((durations[Math.floor(durations.length * 0.5)] ?? 0).toFixed(1)),
    p95Ms: Number((durations[Math.floor(durations.length * 0.95)] ?? 0).toFixed(1)),
  }
}

export function latencyStats(): LatencyStats {
  return computeLatencyStats(samples, totalRequests, Date.now())
}

function recordSample(durationMs: number): void {
  const now = Date.now()
  samples.push({ ts: now, durationMs })
  // Окно 10 с должно вмещать все пробы: кольцо фиксированной ёмкости на высокой
  // нагрузке покрывало доли секунды, и rps занижался (600 rps → ~50). Чистим по
  // времени окна; SAMPLES_LIMIT — только предохранитель от экстремальных темпов.
  let oldest = samples[0]
  while (oldest != null && now - oldest.ts >= RECENT_WINDOW_MS) {
    samples.shift()
    oldest = samples[0]
  }
  if (samples.length > SAMPLES_LIMIT) {
    samples.shift()
  }
}

let inFlightNow = 0

export function inFlightCount(): number {
  return inFlightNow
}

/** Считает каждый запрос к /graphql: счётчики, гистограмма, кольцо, имя операции. */
export function requestMetrics(req: Request, res: Response, next: NextFunction): void {
  const startedAt = performance.now()
  httpInFlight.inc()
  inFlightNow += 1
  let finished = false
  const release = (): void => {
    if (finished) {
      return
    }
    finished = true
    httpInFlight.dec()
    inFlightNow -= 1
    const durationMs = performance.now() - startedAt
    httpRequestsTotal.inc({ route: 'graphql', code: String(res.statusCode) })
    httpDurationSeconds.observe({ route: 'graphql' }, durationMs / 1000)
    const operation = (req.body as { operationName?: string } | undefined)?.operationName
    if (operation) {
      graphqlOperationsTotal.inc({ operation })
    }
    totalRequests += 1
    recordSample(durationMs)
  }
  res.on('finish', release)
  // Обрыв клиента (AbortController в браузере, убийство нагрузочного клиента):
  // finish не приходит вовсе, и счётчики одновременных текли бы. close приходит
  // и после finish — флаг страхует от двойного списания.
  res.on('close', release)
  next()
}

export function metricsEndpoint(_req: Request, res: Response): void {
  res.setHeader('Content-Type', promClient.register.contentType)
  void promClient.register.metrics().then((body) => res.send(body))
}
