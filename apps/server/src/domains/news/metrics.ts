/**
 * Описатель новостей (`src-news`, RSS-лента): сколько публикаций вышло за
 * окно и какая новость вышла последней. Ряд-накопление (ADR-015): лента
 * копит публикации, рейтинг — счёт окна.
 */

import type { MetricDescriptor } from '../oracle/catalog.js'

const WEEK: MetricDescriptor['defaultPeriod'] = { kind: 'lastDays', days: 7 }

export const NEWS_RSS_URL = 'https://lenta.ru/rss/'

export const newsMetrics: MetricDescriptor[] = [
  {
    id: 'news.stories',
    sourceId: 'src-news',
    label: 'Новости ленты',
    about:
      'новости: заголовки СМИ, свежие публикации, лента новостей, новости часа, последние новости',
    entityKind: null,
    entityOptional: true,
    supports: ['count', 'change', 'top'],
    defaultAggregate: 'count',
    worse: null,
    change: 'percent',
    kind: 'series',
    canonical: true,
    // Лента копит публикации: «за сутки» — сумма часов (ADR-015).
    accumulate: true,
    granularity: 'hour',
    series: {
      table: 'news_stories',
      time: 'published_at',
      value: 'count(*)',
      where: 'published_at IS NOT NULL',
    },
    records: {
      table: 'news_stories',
      order: 'published_at DESC',
      titleColumn: 'title',
      timeColumn: 'published_at',
    },
    defaultPeriod: WEEK,
  },
]
