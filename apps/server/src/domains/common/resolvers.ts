import { isCollecting, startCollectionInBackground } from '../../collector/run.js'
import { oracle } from '../../data.js'
import { getSourceOverview, getSourceOverviews, getSourceRuns, toSourceRun } from '../../db.js'
import type { SourceRunFilter } from '../../db.js'
import { fetchGatewayMonitoring } from '../../gateway/monitor-client.js'
import { insightLogEntries, insightLogRowId } from '../insight-log.js'
import { clampPage } from '../../query-utils.js'
import type { AppContext } from '../../context.js'
import { collectTokenRequired } from './collect-token.js'

interface SourceRunsArgs {
  filter?: SourceRunFilter | null
  limit?: number | null
  offset?: number | null
}

export const commonResolvers = {
  Query: {
    hello: () => 'Привет от Pythia — граф жив',
    oracle: () => oracle,
    sources: () => getSourceOverviews(),
    sourceRuns: (_parent: unknown, args: SourceRunsArgs) => {
      const { limit, offset } = clampPage(args.limit, args.offset)
      const page = getSourceRuns(args.filter ?? {}, limit, offset)
      return { ...page, items: page.items.map(toSourceRun) }
    },
    // canCollect: токен не требуется — сбор открыт всем; при заданном COLLECT_TOKEN
    // подграфа не видит заголовков клиента, верный токен проверяет шлюз (E2.2).
    collectorState: () => ({ running: isCollecting(), canCollect: !collectTokenRequired() }),
    // Сводка шлюза через GraphQL (требование 1): REST /monitoring остаётся для внешних дашбордов.
    gatewayMonitoring: () => fetchGatewayMonitoring(),
    // Архив наблюдений за один день: N дней назад, по источнику или по всем.
    insightLog: (_parent: unknown, args: { daysAgo?: number | null; sourceId?: string | null }) =>
      insightLogEntries(args.daysAgo ?? 0, args.sourceId).map((row) => ({
        ...row,
        id: insightLogRowId(row),
      })),
  },
  Mutation: {
    // Токен проверяет шлюз (gateway/security.ts): клиентские заголовки до подграфы не доходят.
    collectNow: () => startCollectionInBackground(),
  },
  Oracle: {
    __resolveReference(reference: { name: string }) {
      return reference.name === oracle.name ? oracle : null
    },
  },
  Source: {
    // Один источник — один набор запросов, без пересчёта сводки всех источников.
    __resolveReference(reference: { id: string }) {
      return getSourceOverview(reference.id)
    },
  },
  SourceRun: {
    // Связь через лоадер: страница запусков бьётся одним запросом по source_id (без N+1).
    source: (parent: { sourceId: string }, _args: unknown, context: AppContext) =>
      context.loaders.sourceById.load(parent.sourceId),
  },
  InsightLogEntry: {
    // Полный обзор через лоадер: голая ссылка { id } не разворачивается в Source внутри подграфы.
    source: (parent: { sourceId: string }, _args: unknown, context: AppContext) =>
      context.loaders.sourceById.load(parent.sourceId),
  },
}
