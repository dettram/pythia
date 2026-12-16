import { startSubgraph } from '../subgraph-server.js'
import { installShutdown } from '../shutdown.js'
import { wikiResolvers } from '../domains/wiki/resolvers.js'
import { wikiTypeDefs } from '../domains/wiki/schema.js'

/** Подграфа «Вики» — домен Wikimedia Pageviews, порт 4004. */
installShutdown({ name: 'wiki', closeDb: true })

startSubgraph({
  name: 'wiki',
  port: 4004,
  modules: [{ typeDefs: wikiTypeDefs, resolvers: wikiResolvers }],
}).catch((error: unknown) => {
  console.error(
    `[wiki] запуск не удался: ${error instanceof Error ? error.message : String(error)}`,
  )
  process.exit(1)
})
