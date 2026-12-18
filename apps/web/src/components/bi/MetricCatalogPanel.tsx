import { useMemo, useState } from 'react'
import {
  changeArrow,
  changeDirectionWord,
  changeTone,
  clampProgress,
  formatChange,
  goalTargetLabel,
} from '../../bi'
import { describeError } from '../../errors'
import { formatCount, formatFraction } from '../../format'
import type { BiCatalog, BiMetricInfo, BiPulseCard } from '../../graphql/bi'
import { OracleEmpty } from '../OracleEmpty'
import { OracleLoader } from '../OracleLoader'
import { usePulseCards } from './usePulseCards'

/**
 * Сейчас по показателю — в каноне карточки пульса: значение за его период,
 * изменение тоном, затем цель одной строкой с полосой.
 */
function MetricNow({ metric, card }: { metric: BiMetricInfo; card: BiPulseCard | null }) {
  const known = card != null && card.status !== 'UNKNOWN' && card.value != null
  const tone = changeTone(card?.direction, metric.goal?.direction)
  const directionWord = changeDirectionWord(card?.direction)
  const progress =
    metric.goal != null && card?.goalProgressPct != null
      ? Math.round(clampProgress(card.goalProgressPct))
      : null
  const goalLine =
    metric.goal != null
      ? goalTargetLabel(metric.goal.target, metric.goal.direction, metric.unit)
      : ''
  if (card == null && goalLine.length === 0) {
    return null
  }
  return (
    <div className="bi-metric__now">
      {known && card != null && (
        <>
          <span className="bi-metric__value">{card.value}</span>
          {card.changePct != null && (
            <span className={`bi-change--${tone} bi-metric__change`}>
              <span aria-hidden="true">{changeArrow(card.direction)}</span>
              {formatChange(card.changePct)}
              {directionWord.length > 0 && (
                <span className="bi-visually-hidden"> {directionWord}</span>
              )}
            </span>
          )}
        </>
      )}
      {card != null && !known && <span className="bi-metric__nodata">Нет данных</span>}
      {goalLine.length > 0 && (
        <div className="bi-goal bi-metric__goalline">
          <div className="bi-goal__row">
            <span>{goalLine}</span>
            {progress != null && <span>· {formatFraction(progress, 0)} %</span>}
          </div>
          {progress != null && (
            <div
              className="bi-progress"
              role="progressbar"
              aria-label={`Прогресс к цели «${metric.label}»: ${progress} %`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
            >
              <span className="bi-progress__bar" style={{ width: `${progress}%` }} />
            </div>
          )}
        </div>
      )}
      {card != null && card.periodLabel.length > 0 && (
        <span className="bi-metric__period">{card.periodLabel}</span>
      )}
    </div>
  )
}

/** Каталог показателей: сейчас, определение, владелец, источник, цель и история версий. */
export function MetricCatalogPanel({
  catalog,
  catalogLoading,
  catalogError,
  onRetryCatalog,
}: {
  catalog: BiCatalog | null
  catalogLoading: boolean
  catalogError: unknown
  onRetryCatalog: () => void
}) {
  const [query, setQuery] = useState('')
  const { cards } = usePulseCards()
  const metrics = useMemo(() => {
    const list = catalog?.metrics ?? []
    const search = query.trim().toLowerCase()
    if (search.length === 0) {
      return list
    }
    return list.filter((metric) => {
      const source = catalog?.sources.find((entry) => entry.id === metric.source)
      return (
        metric.label.toLowerCase().includes(search) ||
        metric.description.toLowerCase().includes(search) ||
        metric.owner.toLowerCase().includes(search) ||
        (source?.label ?? '').toLowerCase().includes(search) ||
        metric.id.toLowerCase().includes(search)
      )
    })
  }, [catalog, query])

  if (catalog == null) {
    if (catalogLoading) {
      return <OracleLoader text="Загружаю каталог показателей…" />
    }
    const failure = catalogError != null ? describeError(catalogError) : null
    return (
      <div className="bi-errorbox">
        <p className="state state--error" role="alert" title={failure?.detail}>
          {failure?.title ?? 'Каталог показателей недоступен'}
        </p>
        <button type="button" className="btn btn--ghost bi-btn-sm" onClick={onRetryCatalog}>
          Повторить
        </button>
      </div>
    )
  }

  return (
    <section className="bi-block" aria-labelledby="bi-metrics-title">
      <div className="bi-block__head">
        <h3 className="panel__title" id="bi-metrics-title">
          Каталог показателей
        </h3>
        <span className="panel__hint">
          {formatCount(metrics.length, ['показатель', 'показателя', 'показателей'])}
        </span>
      </div>
      <div className="bi-catalog__search">
        <input
          className="bi-input"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Поиск: название, описание, владелец, источник"
          aria-label="Поиск по каталогу показателей"
        />
      </div>
      {metrics.length === 0 ? (
        <OracleEmpty title="Ничего не найдено" hint="Измените запрос." />
      ) : (
        <div className="bi-catalog">
          {metrics.map((metric) => {
            const source = catalog.sources.find((entry) => entry.id === metric.source)
            const dimensions = metric.dimensions
              .map((id) => catalog.dimensions.find((dimension) => dimension.id === id)?.label ?? id)
              .join(', ')
            const card = cards.find((entry) => entry.metric === metric.id) ?? null
            // Единица уже внутри значения — в строке владельца не дублируется.
            const valueKnown = card != null && card.status !== 'UNKNOWN' && card.value != null
            return (
              <article key={metric.id} className="bi-metric">
                <div className="bi-metric__head">
                  <h4 className="bi-metric__title">{metric.label}</h4>
                  {metric.certified && <span className="badge badge--ok">Сертифицировано</span>}
                </div>
                <MetricNow metric={metric} card={card} />
                <p className="bi-metric__desc">{metric.description}</p>
                <p className="bi-metric__line">
                  {metric.owner} · {source?.label ?? metric.source}
                  {metric.unit && !valueKnown ? ` · ${metric.unit}` : ''}
                </p>
                <p className="bi-metric__line bi-metric__line--muted">
                  Версия {metric.version}
                  {metric.freshness ? ` · ${metric.freshness}` : ''}
                  {` · Измерения: ${dimensions || '—'}`}
                </p>
                {metric.history.length > 0 && (
                  <details className="bi-metric__history">
                    <summary>История версий</summary>
                    <ul>
                      {metric.history.map((entry) => (
                        <li key={`${entry.version}-${entry.date}`}>
                          <strong>Версия {entry.version}</strong> · {entry.date} — {entry.note}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
