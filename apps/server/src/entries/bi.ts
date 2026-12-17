import { startSubgraph } from '../subgraph-server.js'
import { installShutdown } from '../shutdown.js'
import { materializeRestSource } from '../domains/bi/rest.js'
import { getBiService, type BiService } from '../domains/bi/service.js'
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

/** Материализует REST-источники реестра до старта (BI_SYNC_ON_START=1). */
async function syncRestSources(service: BiService): Promise<void> {
  if (process.env.BI_SYNC_ON_START !== '1') {
    return
  }
  for (const source of service.definition.sources) {
    if (source.kind !== 'rest') {
      continue
    }
    try {
      const result = await materializeRestSource(source, { baseDir: service.loaded.baseDir })
      console.log(`[bi] REST-источник «${source.label}» синхронизирован: строк ${result.rows}`)
    } catch (error) {
      // Старый кэш остаётся рабочим; запросы к недоступному источнику честно откажут.
      console.error(
        `[bi] REST-источник «${source.label}» не синхронизирован: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
}

async function main(): Promise<void> {
  let service: BiService
  try {
    // Прогрев: ошибка реестра/демо-источника видна на старте, а не на запросе.
    service = getBiService()
  } catch (error) {
    console.error(
      `[bi] загрузка BI-реестра не удалась: ${error instanceof Error ? error.message : String(error)}`,
    )
    process.exit(1)
  }
  await syncRestSources(service)
  await startSubgraph({
    name: 'bi',
    port: PORT,
    modules: [{ typeDefs: biTypeDefs, resolvers: biResolvers }],
  })
}

void main().catch((error: unknown) => {
  console.error(`[bi] запуск не удался: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
