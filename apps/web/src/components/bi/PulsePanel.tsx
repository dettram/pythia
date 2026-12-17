import { useQuery } from '@apollo/client/react'
import { changeArrow, changeTone, clampProgress, formatChange, goalDirectionLabel } from '../../bi'
import { OracleLoader } from '../OracleLoader'
import { describeError } from '../../errors'
import { formatFraction, formatNumber } from '../../format'
import { BI_PULSE_QUERY, type BiPeriodInput } from '../../graphql/bi'

/**
 * Пульс показателей (metrics store B1): карточки с значением, изменением к
 * прошлому периоду, краткой сводкой и прогрессом к цели. Период — глобальный
 * выбор дашборда; без него сервер берёт период по умолчанию у метрики.
 */
export function PulsePanel({ period }: { period: BiPeriodInput | null }) {
  const { data, loading, error } = useQuery(BI_PULSE_QUERY, {
    variables: { period },
  })
  const cards = data?.biPulse ?? []
  const failure = error != null ? describeError(error) : null

  return (
    <section className="bi-block" aria-labelledby="bi-pulse-title">
      <div className="bi-block__head">
        <h3 className="panel__title" id="bi-pulse-title">
          Пульс показателей
        </h3>
        <span className="panel__hint">
          {period != null ? 'за выбранный период' : 'периоды по умолчанию'}
        </span>
      </div>

      {loading && data == null && <OracleLoader text="Считаю показатели…" />}
      {failure != null && (
        <p className="state state--error" title={failure.detail}>
          {failure.title}
        </p>
      )}
      {!loading && failure == null && cards.length === 0 && (
        <p className="panel__note">Показателей пока нет — реестр метрик пуст.</p>
      )}

      {cards.length > 0 && (
        <div className="bi-pulse">
          {cards.map((card) => {
            const unknown = card.status === 'UNKNOWN' || card.value == null
            const tone = changeTone(card.direction, card.goal?.direction)
            return (
              <article key={card.metric} className="bi-pulse__card">
                <p className="bi-pulse__label">{card.label}</p>
                {unknown ? (
                  <>
                    <p className="bi-pulse__unknown">Нет данных</p>
                    <p className="bi-pulse__summary">
                      {card.reason ?? 'За выбранный период данных недостаточно.'}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="bi-pulse__value">
                      {card.value}
                      {card.unit != null && <span className="bi-pulse__unit"> {card.unit}</span>}
                    </p>
                    <p className={`bi-pulse__change bi-change--${tone}`}>
                      {card.changePct != null ? (
                        <>
                          <span aria-hidden="true">{changeArrow(card.direction)}</span>
                          <span>{formatChange(card.changePct)}</span>
                          <span className="bi-pulse__period"> · {card.periodLabel}</span>
                        </>
                      ) : (
                        <span className="bi-pulse__period">{card.periodLabel}</span>
                      )}
                    </p>
                  </>
                )}
                {!unknown && card.summary.length > 0 && (
                  <p className="bi-pulse__summary">{card.summary}</p>
                )}
                {card.goal != null && card.goalProgressPct != null && (
                  <div className="bi-goal">
                    <div className="bi-goal__row">
                      <span>
                        Цель: {goalDirectionLabel(card.goal.direction)} до{' '}
                        {formatNumber(card.goal.target)}
                      </span>
                      <span>{formatFraction(clampProgress(card.goalProgressPct), 0)} %</span>
                    </div>
                    <div
                      className="bi-progress"
                      role="progressbar"
                      aria-label={`Прогресс к цели: ${card.label}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(clampProgress(card.goalProgressPct))}
                    >
                      <span
                        className="bi-progress__bar"
                        style={{ width: `${clampProgress(card.goalProgressPct)}%` }}
                      />
                    </div>
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
