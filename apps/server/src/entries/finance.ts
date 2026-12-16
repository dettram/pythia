import { startSubgraph } from '../subgraph-server.js'
import { installShutdown } from '../shutdown.js'
import { financeResolvers } from '../domains/finance/resolvers.js'
import { financeTypeDefs } from '../domains/finance/schema.js'

/** Подграфа «Финансы» — домен курсов ЕЦБ (Frankfurter), порт 4007. */
installShutdown({ name: 'finance', closeDb: true })

startSubgraph({
  name: 'finance',
  port: 4007,
  modules: [{ typeDefs: financeTypeDefs, resolvers: financeResolvers }],
}).catch((error: unknown) => {
  console.error(
    `[finance] запуск не удался: ${error instanceof Error ? error.message : String(error)}`,
  )
  process.exit(1)
})
