/**
 * Описатель показателя Википедии для реестра оракула: просмотры статей —
 * ряд по дням (сумма по проекту) и запись «статья дня с наибольшим числом
 * просмотров за один день».
 */

import type { MetricDescriptor } from '../oracle/catalog.js'
import { articleLabel } from './insights.js'

const WEEK: MetricDescriptor['defaultPeriod'] = { kind: 'lastDays', days: 7 }

export const wikiMetrics: MetricDescriptor[] = [
  {
    id: 'wiki.views',
    sourceId: 'src-wiki',
    label: 'Просмотры статей',
    about:
      'просмотры статей Википедии: что читают, читаемость, интерес, трафик, популярность, просмотры страниц, самая читаемая статья',
    entityKind: 'project',
    // «Просмотры за 10 дней» — сумма за период, а не среднее и не число дней.
    supports: ['count', 'sum', 'last', 'avg', 'max', 'change', 'top'],
    defaultAggregate: 'count',
    worse: null,
    change: 'percent',
    kind: 'series',
    granularity: 'day',
    // Значение дня — сумма просмотров за день: окно накапливается (ADR-015).
    accumulate: true,
    series: {
      table: 'wiki_pageviews',
      time: 'date',
      value: 'sum(views)',
      entityColumn: 'project',
    },
    records: {
      table: 'wiki_pageviews',
      order: 'views DESC, date DESC',
      titleColumn: 'article',
      timeColumn: 'date',
      entityColumn: 'project',
      entityMatch: 'equals',
    },
    // Заголовок записи по-русски: движок зовёт, домен знает как.
    formatTitle: articleLabel,
    defaultPeriod: WEEK,
  },
]
