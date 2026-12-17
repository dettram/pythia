/** Топология подграф для шлюза. */
export interface SubgraphDefinition {
  name: string
  url: string
  healthUrl: string
}

export const SUBGRAPHS: SubgraphDefinition[] = [
  {
    name: 'core',
    url: process.env.CORE_GRAPHQL_URL ?? 'http://localhost:4001/graphql',
    healthUrl: process.env.CORE_HEALTH_URL ?? 'http://localhost:4001/health',
  },
  {
    name: 'weather',
    url: process.env.WEATHER_GRAPHQL_URL ?? 'http://localhost:4002/graphql',
    healthUrl: process.env.WEATHER_HEALTH_URL ?? 'http://localhost:4002/health',
  },
  {
    name: 'hn',
    url: process.env.HN_GRAPHQL_URL ?? 'http://localhost:4003/graphql',
    healthUrl: process.env.HN_HEALTH_URL ?? 'http://localhost:4003/health',
  },
  {
    name: 'wiki',
    url: process.env.WIKI_GRAPHQL_URL ?? 'http://localhost:4004/graphql',
    healthUrl: process.env.WIKI_HEALTH_URL ?? 'http://localhost:4004/health',
  },
  {
    name: 'geo',
    url: process.env.GEO_GRAPHQL_URL ?? 'http://localhost:4005/graphql',
    healthUrl: process.env.GEO_HEALTH_URL ?? 'http://localhost:4005/health',
  },
  {
    name: 'energy',
    url: process.env.ENERGY_GRAPHQL_URL ?? 'http://localhost:4006/graphql',
    healthUrl: process.env.ENERGY_HEALTH_URL ?? 'http://localhost:4006/health',
  },
  {
    name: 'finance',
    url: process.env.FINANCE_GRAPHQL_URL ?? 'http://localhost:4007/graphql',
    healthUrl: process.env.FINANCE_HEALTH_URL ?? 'http://localhost:4007/health',
  },
  {
    name: 'bi',
    url: process.env.BI_GRAPHQL_URL ?? 'http://localhost:4008/graphql',
    healthUrl: process.env.BI_HEALTH_URL ?? 'http://localhost:4008/health',
  },
]
