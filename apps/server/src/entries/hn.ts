import { startSubgraph } from '../subgraph-server.js'
import { installShutdown } from '../shutdown.js'
import { hnResolvers } from '../domains/hn/resolvers.js'
import { hnTypeDefs } from '../domains/hn/schema.js'

/** Подграфа «Лента» — домен Hacker News, порт 4003. */
installShutdown({ name: 'hn', closeDb: true })

startSubgraph({
  name: 'hn',
  port: 4003,
  modules: [{ typeDefs: hnTypeDefs, resolvers: hnResolvers }],
}).catch((error: unknown) => {
  console.error(`[hn] запуск не удался: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
