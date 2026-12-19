import { SOURCES, sourceHash } from './nav'

/**
 * Наблюдения оракула: шесть подграф отдают выборки одинаковой формы
 * (hnInsights … financeInsights, см. отчёт S3). Здесь они сливаются в один
 * тихий список: по важности, не больше двух от одного источника, до шести
 * всего. Без React и Apollo — только преобразования, их покрывает
 * insights.test.ts.
 */

/** Сколько наблюдений показывать на главном экране. */
export const MAX_INSIGHTS = 6
/** Сколько наблюдений одного источника может попасть в список. */
export const MAX_INSIGHTS_PER_SOURCE = 2

/** Домены, отдающие наблюдения, — столько же подграф в строке фактов. */
export const INSIGHT_DOMAINS = ['hn', 'weather', 'wiki', 'geo', 'energy', 'finance'] as const

/** Форма наблюдения — одинаковая у всех шести доменов. */
export interface InsightItem {
  id: string
  kind: string
  title: string
  detail: string
  significance: number
  observedAt: string | null
  refId: string | null
  refLabel: string | null
}

/** Ответ шести подграф с наблюдениями — часть документа главного экрана. */
export interface InsightSets {
  hnInsights: InsightItem[]
  weatherInsights: InsightItem[]
  wikiInsights: InsightItem[]
  geoInsights: InsightItem[]
  energyInsights: InsightItem[]
  financeInsights: InsightItem[]
}

/** Наблюдение, подготовленное к показу: с пометой, источником и адресом. */
export interface Insight {
  key: string
  /** Домен-подграфа, откуда пришло наблюдение. */
  domain: (typeof INSIGHT_DOMAINS)[number]
  /** Название источника из реестра навигации — как пилюля второго уровня. */
  sourceLabel: string
  kind: string
  /** Помета вида: «рекорд», «изменение», «экстремум», «аномалия», «факт». */
  kindLabel: string
  /** Класс бейджа пометы — тон цветом существующего токена. */
  kindTone: string
  title: string
  detail: string
  significance: number
  observedAt: string | null
  /** Адрес экрана источника: клик по наблюдению ведёт туда. */
  href: string
}

const KIND_LABELS: Record<string, string> = {
  record: 'рекорд',
  change: 'изменение',
  extreme: 'экстремум',
  anomaly: 'аномалия',
  fact: 'факт',
}

/** Тон пометы — готовые классы бейджей, новых цветов нет. */
const KIND_TONES: Record<string, string> = {
  record: 'badge--ok',
  change: 'badge--info',
  extreme: 'badge--accent',
  anomaly: 'badge--warn',
  fact: 'badge--muted',
}

/** Название источника по домену — из реестра навигации, как пилюля. */
export function insightSourceLabel(domain: string): string {
  return SOURCES.find((entry) => entry.id === domain)?.label ?? domain
}

/** Наблюдение одного домена → строка общего списка. */
function toInsight(domain: (typeof INSIGHT_DOMAINS)[number], item: InsightItem): Insight {
  return {
    key: `${domain}-${item.id}`,
    domain,
    sourceLabel: insightSourceLabel(domain),
    kind: item.kind,
    kindLabel: KIND_LABELS[item.kind] ?? item.kind,
    kindTone: KIND_TONES[item.kind] ?? 'badge--muted',
    title: item.title,
    detail: item.detail,
    significance: item.significance,
    observedAt: item.observedAt,
    href: sourceHash(domain),
  }
}

/**
 * Слить шесть наборов в один тихий список: по убыванию важности, не больше
 * двух наблюдений от одного источника, всего не больше шести. Сортировка
 * устойчива, поэтому при равной важности домены идут в порядке документа.
 */
/**
 * Ограничить список: по убыванию важности, не больше двух наблюдений от
 * одного источника, всего не больше шести. Сортировка устойчива, поэтому при
 * равной важности домены идут в порядке документа. Тот же предел — у архива.
 */
export function limitInsights(insights: readonly Insight[]): Insight[] {
  const tagged = [...insights].sort((a, b) => b.significance - a.significance)
  const taken = new Map<string, number>()
  const chosen: Insight[] = []
  for (const insight of tagged) {
    if (chosen.length >= MAX_INSIGHTS) {
      break
    }
    const used = taken.get(insight.domain) ?? 0
    if (used >= MAX_INSIGHTS_PER_SOURCE) {
      continue
    }
    taken.set(insight.domain, used + 1)
    chosen.push(insight)
  }
  return chosen
}

export function mergeInsights(data: InsightSets): Insight[] {
  const tagged: Insight[] = INSIGHT_DOMAINS.flatMap((domain) => {
    const field = `${domain}Insights` as keyof InsightSets
    return (data[field] ?? []).map((item) => toInsight(domain, item))
  })
  return limitInsights(tagged)
}
