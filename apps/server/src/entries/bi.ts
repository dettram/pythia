import { startSubgraph } from '../subgraph-server.js'
import { installShutdown } from '../shutdown.js'
import { getBiService } from '../domains/bi/service.js'
import { biResolvers } from '../domains/bi/resolvers.js'
import { biTypeDefs } from '../domains/bi/schema.js'

/**
 * Подграфа «BI» — аналитический контур Pythia (ADR-020/021), порт 4008.
 * Сначала поднимается и проверяется на своём порту; в шлюз добавляется после
 * зелёного smoke (правило AGENTS).
 */
function portFrom(raw: string | undefined): number | null {
  if (raw == null || raw.trim() === '') return null
  const port = Number(raw)
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null
}

// Порт подграфы: PORT (Docker/CI) → BI_PORT (локальный запуск) → 4008.
const PORT = portFrom(process.env.PORT) ?? portFrom(process.env.BI_PORT) ?? 4008

installShutdown({ name: 'bi', closeDb: true })

try {
  // Прогрев: ошибка реестра/демо-источника видна на старте, а не на запросе.
  getBiService()
} catch (error) {
  console.error(
    `[bi] загрузка BI-реестра не удалась: ${error instanceof Error ? error.message : String(error)}`,
  )
  process.exit(1)
}

startSubgraph({
  name: 'bi',
  port: PORT,
  modules: [{ typeDefs: biTypeDefs, resolvers: biResolvers }],
}).catch((error: unknown) => {
  console.error(`[bi] запуск не удался: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
