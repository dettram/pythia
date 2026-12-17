/**
 * Резолверы подграфы `bi`: только перевод GraphQL-форм (enum-значения
 * заглавными, null-поля) в контракт BI-сервиса и обратно. Расчётов здесь нет.
 */

import { getBiService, periodForGraphQL } from './service.js'
import type {
  BiAnswer,
  BiAsking,
  BiPeriodInput,
  BiQueryInput,
  BiRankOrder,
  BiAction,
  BiFrame,
} from './types.js'

interface GqlPeriodInput {
  kind: string
  days?: number | null
  year?: number | null
  month?: number | null
}

interface GqlQueryInput {
  metric: string
  period?: GqlPeriodInput | null
  filters?: Array<{ dimension: string; values: string[] }> | null
  groupBy?: string | null
  limit?: number | null
  action?: string | null
  order?: string | null
}

const PERIOD_FROM_GRAPHQL: Record<string, BiPeriodInput['kind']> = {
  TODAY: 'today',
  YESTERDAY: 'yesterday',
  LAST_DAYS: 'lastDays',
  MONTH: 'month',
  YEAR: 'year',
}

export function queryFromGraphQL(input: GqlQueryInput): BiQueryInput {
  const kind = input.period == null ? null : PERIOD_FROM_GRAPHQL[input.period.kind]
  if (input.period != null && kind == null) {
    throw new Error(`Неизвестный вид периода: ${input.period.kind}`)
  }
  return {
    metric: input.metric,
    period:
      input.period == null || kind == null
        ? null
        : {
            kind,
            days: input.period.days ?? null,
            year: input.period.year ?? null,
            month: input.period.month ?? null,
          },
    filters: input.filters?.map((filter) => ({
      dimension: filter.dimension,
      values: [...filter.values],
    })),
    groupBy: input.groupBy ?? null,
    limit: input.limit ?? null,
    action: input.action == null ? null : (input.action.toLowerCase() as BiAction),
    order: input.order == null ? null : (input.order.toLowerCase() as BiRankOrder),
  }
}

function frameForGraphQL(frame: BiFrame): {
  metric: string
  period: ReturnType<typeof periodForGraphQL>
  filters: Array<{ dimension: string; values: string[] }>
  groupBy: string | null
  action: string
} {
  return {
    metric: frame.metric,
    period: periodForGraphQL(frame.period),
    filters: frame.filters.map((filter) => ({
      dimension: filter.dimension,
      values: [...filter.values],
    })),
    groupBy: frame.groupBy,
    action: frame.action.toUpperCase(),
  }
}

function answerForGraphQL(answer: BiAnswer): {
  status: 'ANSWER' | 'UNKNOWN'
  value: string | null
  rawValue: number | null
  unit: string | null
  label: string
  detail: string
  meta: string
  reason: string | null
  items: Array<{ label: string; value: string; rawValue: number }>
  provenance: {
    sql: string
    params: string[]
    lineage: string[]
    freshness: string | null
    owner: string
  }
} {
  return {
    status: answer.status === 'answer' ? 'ANSWER' : 'UNKNOWN',
    value: answer.value ?? null,
    rawValue: answer.rawValue ?? null,
    unit: answer.unit ?? null,
    label: answer.label,
    detail: answer.detail,
    meta: answer.meta,
    reason: answer.reason ?? null,
    items: answer.items,
    provenance: {
      sql: answer.provenance.sql,
      params: answer.provenance.params,
      lineage: answer.provenance.lineage,
      freshness: answer.provenance.freshness,
      owner: answer.provenance.owner,
    },
  }
}

function askingForGraphQL(asking: BiAsking): {
  outcome: 'ANSWER' | 'REFUSE'
  understood: string[]
  answer: ReturnType<typeof answerForGraphQL> | null
  reason: string | null
  frame: ReturnType<typeof frameForGraphQL> | null
} {
  return {
    outcome: asking.outcome === 'answer' ? 'ANSWER' : 'REFUSE',
    understood: asking.understood,
    answer: asking.answer == null ? null : answerForGraphQL(asking.answer),
    reason: asking.reason,
    frame: asking.frame == null ? null : frameForGraphQL(asking.frame),
  }
}

export const biResolvers = {
  Query: {
    biCatalog: () => getBiService().catalog(),
    biQuery: (_parent: unknown, args: { input: GqlQueryInput }) =>
      answerForGraphQL(getBiService().query(queryFromGraphQL(args.input))),
    biAsk: (_parent: unknown, args: { question: string }) =>
      askingForGraphQL(getBiService().ask(args.question)),
  },
}
