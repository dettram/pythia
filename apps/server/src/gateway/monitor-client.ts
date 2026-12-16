const TIMEOUT_MS = 2_000
const LOG_THROTTLE_MS = 30_000

let lastErrorLogAt = 0

/**
 * Тянет служебную сводку шлюза: GET {GATEWAY_INTERNAL_URL}/monitoring — те же данные,
 * что у REST-эндпоинта. Требование 1 проекта: интерфейс получает данные только через
 * GraphQL, поэтому core выставляет их как Query.gatewayMonitoring.
 * Любая ошибка — null (nullable-поле), в лог не чаще раза в 30 с: экран опрашивает часто.
 */
export async function fetchGatewayMonitoring(): Promise<unknown> {
  const baseUrl = process.env.GATEWAY_INTERNAL_URL ?? 'http://127.0.0.1:4000'
  try {
    const response = await fetch(`${baseUrl}/monitoring`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`)
    }
    return await response.json()
  } catch (error) {
    const now = Date.now()
    if (now - lastErrorLogAt >= LOG_THROTTLE_MS) {
      lastErrorLogAt = now
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[core] gatewayMonitoring: сводка шлюза недоступна (${message})`)
    }
    return null
  }
}
