import type { Request, Response } from 'express'
import { SUBGRAPHS } from './config.js'
import { admissionStats } from './admission.js'
import { inFlightCount, latencyStats } from './metrics.js'
import { rateLimitStats } from './rate-limit.js'
import { cacheHits, cacheRevalidations, cacheStaleHits } from '../response-cache.js'
import { recentTraces } from './tracing.js'

interface SubgraphHealth {
  name: string
  status: string
  code: number | null
  latencyMs: number
  uptimeSec: number
  db: string
}

const HEALTH_TTL_MS = 5000
let healthCache: { at: number; value: SubgraphHealth[] } = { at: 0, value: [] }
// Опрос в полёте: параллельные вызовы при истёкшем TTL делят один fetch.
let healthInFlight: Promise<SubgraphHealth[]> | null = null

async function fetchSubgraphHealth(): Promise<SubgraphHealth[]> {
  const value = await Promise.all(
    SUBGRAPHS.map(async (subgraph) => {
      try {
        const startedAt = performance.now()
        const response = await fetch(subgraph.healthUrl, {
          signal: AbortSignal.timeout(3000),
        })
        const body = (await response.json()) as {
          status?: string
          uptimeSec?: number
          db?: string
        }
        return {
          name: subgraph.name,
          status: body.status ?? 'unknown',
          code: response.status,
          latencyMs: Math.round(performance.now() - startedAt),
          uptimeSec: body.uptimeSec ?? 0,
          db: body.db ?? 'unknown',
        }
      } catch {
        return {
          name: subgraph.name,
          status: 'unreachable',
          code: null,
          latencyMs: -1,
          uptimeSec: 0,
          db: 'unknown',
        }
      }
    }),
  )
  return value
}

/** Здоровье подграф: TTL-кэш + кэширование обещания (без дублирующих опросов). */
function subgraphHealth(): Promise<SubgraphHealth[]> {
  if (Date.now() - healthCache.at < HEALTH_TTL_MS) {
    return Promise.resolve(healthCache.value)
  }
  if (!healthInFlight) {
    healthInFlight = fetchSubgraphHealth()
      .then((value) => {
        healthCache = { at: Date.now(), value }
        return value
      })
      .finally(() => {
        healthInFlight = null
      })
  }
  return healthInFlight
}

/** Сводка для вкладки «Мониторинг»: те же данные отдаёт REST /monitoring и Query.gatewayMonitoring. */
export interface MonitoringPayload {
  gateway: Record<string, unknown>
  subgraphs: SubgraphHealth[]
  traces: ReturnType<typeof recentTraces>
}

// TTL сводки /monitoring (решение S2.4): без него каждый опрос ходит во все подграфы,
// и GatewayMonitoring — самый медленный запрос под холодной нагрузкой (A2, проблема 4:
// двойной хоп шлюз → core → HTTP GET /monitoring, p99 1217 мс на c200 cold).
const MONITORING_TTL_MS = Number(process.env.MONITORING_TTL_MS ?? 1000)
let monitoringCache: { at: number; payload: MonitoringPayload } | null = null
// Опрос в полёте: параллельные вызовы при истёкшем TTL делят одну сборку payload.
let monitoringInFlight: Promise<MonitoringPayload> | null = null

async function buildMonitoringPayload(): Promise<MonitoringPayload> {
  const subgraphs = await subgraphHealth()
  const revalidations = cacheRevalidations()
  return {
    gateway: {
      uptimeSec: Math.round(process.uptime()),
      ...latencyStats(),
      inFlight: inFlightCount(),
      cacheHits: cacheHits(),
      cacheStaleHits: cacheStaleHits(),
      cacheRevalidations: revalidations.started,
      cacheRevalidationFailures: revalidations.failed,
      rateLimit: rateLimitStats(),
      admission: admissionStats(),
    },
    subgraphs,
    traces: recentTraces(20),
  }
}

/** Сводка мониторинга: TTL-кэш 1 с + кэширование обещания (без дублирующих сборок). */
export async function collectMonitoringPayload(): Promise<MonitoringPayload> {
  const cached = monitoringCache
  if (cached != null && Date.now() - cached.at < MONITORING_TTL_MS) {
    return cached.payload
  }
  if (monitoringInFlight == null) {
    monitoringInFlight = buildMonitoringPayload()
      .then((payload) => {
        monitoringCache = { at: Date.now(), payload }
        return payload
      })
      .finally(() => {
        monitoringInFlight = null
      })
  }
  return monitoringInFlight
}

/** JSON-сводка для вкладки «Мониторинг»: шлюз + подграфы + свежие трейсы. */
export async function monitoringEndpoint(_req: Request, res: Response): Promise<void> {
  res.json(await collectMonitoringPayload())
}

export async function gatewayHealthEndpoint(_req: Request, res: Response): Promise<void> {
  const subgraphs = await subgraphHealth()
  const broken = subgraphs.filter((entry) => entry.status !== 'ok' && entry.status !== 'degraded')
  const degraded = subgraphs.some((entry) => entry.status === 'degraded')
  res.status(broken.length > 0 ? 503 : 200).json({
    status: broken.length > 0 ? 'unhealthy' : degraded ? 'degraded' : 'ok',
    service: 'pythia-gateway',
    subgraphs: subgraphs.map((entry) => ({ name: entry.name, status: entry.status })),
    uptimeSec: Math.round(process.uptime()),
  })
}
