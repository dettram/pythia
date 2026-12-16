import { startSubgraph } from '../subgraph-server.js'
import { installShutdown } from '../shutdown.js'
import { energyResolvers } from '../domains/energy/resolvers.js'
import { energyTypeDefs } from '../domains/energy/schema.js'

/** Подграфа «Энергетика» — домен углеродоёмкости Британии, порт 4006. */
installShutdown({ name: 'energy', closeDb: true })

startSubgraph({
  name: 'energy',
  port: 4006,
  modules: [{ typeDefs: energyTypeDefs, resolvers: energyResolvers }],
}).catch((error: unknown) => {
  console.error(
    `[energy] запуск не удался: ${error instanceof Error ? error.message : String(error)}`,
  )
  process.exit(1)
})
