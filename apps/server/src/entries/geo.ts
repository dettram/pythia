import { startSubgraph } from '../subgraph-server.js'
import { installShutdown } from '../shutdown.js'
import { geoResolvers } from '../domains/geo/resolvers.js'
import { geoTypeDefs } from '../domains/geo/schema.js'

/** Подграфа «Гео» — домен USGS, порт 4005. */
installShutdown({ name: 'geo', closeDb: true })

startSubgraph({
  name: 'geo',
  port: 4005,
  modules: [{ typeDefs: geoTypeDefs, resolvers: geoResolvers }],
}).catch((error: unknown) => {
  console.error(`[geo] запуск не удался: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
