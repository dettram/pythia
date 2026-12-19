import { useQuery } from '@apollo/client/react'
import { useState } from 'react'

import { formatCount, formatTimeAgo } from '../format'
import { describeError } from '../errors'
import {
  INSIGHT_LOG_QUERY,
  SOURCE_TO_DOMAIN,
  ARCHIVE_DAYS,
  type InsightLogEntry,
} from '../graphql/trends'
import { INSIGHT_DOMAINS, insightSourceLabel, limitInsights, type Insight } from '../insights'
import { SOURCE_COUNT_FORMS } from '../labels'
import { sourceHash } from '../nav'
import './trends.css'

/** Пометы вида наблюдения: подпись и тон бейджа — как в insights.ts. */
const KIND_LABELS: Record<string, string> = {
  record: 'рекорд',
  change: 'изменение',
  extreme: 'экстремум',
  anomaly: 'аномалия',
  fact: 'факт',
}

const KIND_TONES: Record<string, string> = {
  record: 'badge--ok',
  change: 'badge--info',
  extreme: 'badge--accent',
  anomaly: 'badge--warn',
  fact: 'badge--muted',
}

/** Запись архива → строка списка: с пометой, источником и адресом экрана. */
function toPanelInsight(entry: InsightLogEntry): Insight {
  const domain = (SOURCE_TO_DOMAIN[entry.source.id] ?? 'hn') as Insight['domain']
  return {
    key: entry.id,
    domain,
    sourceLabel: insightSourceLabel(domain),
    kind: entry.kind,
    kindLabel: KIND_LABELS[entry.kind] ?? entry.kind,
    kindTone: KIND_TONES[entry.kind] ?? 'badge--muted',
    title: entry.title,
    detail: entry.detail,
    significance: entry.significance,
    observedAt: entry.observedAt,
    href: sourceHash(domain),
  }
}

/**
 * «Что заметил оракул» — тихая строка наблюдений на главном экране: помета
 * вида, источник, заголовок и пояснение. Клик по наблюдению ведёт на экран
 * источника. Переключатель «Сегодня · Вчера · 7 дней назад · 14 дней назад»:
 * сегодня — живые наблюдения, прочие дни — архив; если за дату записей нет —
 * спокойная подпись. Список уже слит и упорядочен (insights.ts): не больше
 * шести строк и не больше двух от одного источника.
 */
export function InsightsPanel({ insights }: { insights: Insight[] }) {
  const [daysAgo, setDaysAgo] = useState(0)
  const archiveActive = daysAgo !== 0
  const { loading, data, error } = useQuery(INSIGHT_LOG_QUERY, {
    variables: { daysAgo },
    skip: !archiveActive,
  })
  // Ошибка чтения архива — своя строка: «наблюдений ещё не было» сказало бы,
  // что архив пуст, хотя он не прочитался.
  const archiveFailure = archiveActive && error != null ? describeError(error) : null

  if (insights.length === 0 && !archiveActive) {
    return null
  }

  const archive = limitInsights(
    archiveActive ? (data?.insightLog ?? []).map(toPanelInsight) : insights,
  )

  return (
    <section className="panel panel--flush insights" aria-label="Что заметил оракул">
      <div className="panel__head">
        <h2 className="panel__title">Что заметил оракул</h2>
        <span className="panel__hint">
          Один запрос · {formatCount(INSIGHT_DOMAINS.length, SOURCE_COUNT_FORMS)}
        </span>
      </div>
      <div className="chips insights__days" role="group" aria-label="День наблюдений">
        {ARCHIVE_DAYS.map((option) => (
          <button
            key={option.daysAgo}
            type="button"
            aria-pressed={option.daysAgo === daysAgo}
            className={`chip${option.daysAgo === daysAgo ? ' chip--on' : ''}`}
            onClick={() => setDaysAgo(option.daysAgo)}
          >
            {option.label}
          </button>
        ))}
      </div>
      {archiveActive && loading && (
        <p className="insights__empty" role="status">
          Читаю архив…
        </p>
      )}
      {archiveFailure != null && (
        <p className="state state--error" role="alert" title={archiveFailure.detail}>
          {archiveFailure.title}
        </p>
      )}
      {archiveActive && !loading && archiveFailure == null && archive.length === 0 && (
        <p className="insights__empty" role="status">
          В этот день наблюдений ещё не было
        </p>
      )}
      {archive.length > 0 && (
        <ul className="rows">
          {archive.map((insight) => (
            <li key={insight.key} className="row insight">
              <a
                className="row__main insight__main"
                href={insight.href}
                title={insight.detail}
                aria-label={`${insight.sourceLabel}: ${insight.title}`}
              >
                <span className="row__title">
                  <span className="insight__head">
                    <span className={`badge ${insight.kindTone}`}>{insight.kindLabel}</span>
                    <span className="insight__source">{insight.sourceLabel}</span>
                    <span className="insight__time">
                      {formatTimeAgo(insight.observedAt) ?? '—'}
                    </span>
                  </span>
                  {insight.title}
                </span>
                <span className="row__meta">{insight.detail}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
