import { startSubgraph } from '../subgraph-server.js'
import { installShutdown } from '../shutdown.js'
import { airResolvers } from '../domains/weather/air-resolvers.js'
import { airTypeDefs } from '../domains/weather/air-schema.js'
import { weatherResolvers } from '../domains/weather/resolvers.js'
import { weatherTypeDefs } from '../domains/weather/schema.js'

/**
 * Подграфа «Погода» — домен Open-Meteo, порт 4002.
 * Тот же процесс отдаёт и качество воздуха (тот же вендор, те же локации).
 */
installShutdown({ name: 'weather', closeDb: true })

startSubgraph({
  name: 'weather',
  port: 4002,
  modules: [
    { typeDefs: weatherTypeDefs, resolvers: weatherResolvers },
    { typeDefs: airTypeDefs, resolvers: airResolvers },
  ],
}).catch((error: unknown) => {
  console.error(
    `[weather] запуск не удался: ${error instanceof Error ? error.message : String(error)}`,
  )
  process.exit(1)
})
