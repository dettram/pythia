import { useQuery } from '@apollo/client/react'
import {
  changeArrow,
  changeDirectionWord,
  changeTone,
  clampProgress,
  formatChange,
  goalTargetLabel,
} from '../../bi'
import { OracleLoader } from '../OracleLoader'
import { describeError } from '../../errors'
import { formatFraction } from '../../format'
import { BI_PULSE_QUERY, type BiPeriodInput } from '../../graphql/bi'

/**
 * Пульс показателей (metrics store B1): компактные карточки-этикетки
 * «подпись → значение (с единицей) → изменение тоном → цель».
 * Период показывается один раз: в шапке, если он общий для всех карточек,
 * иначе короткой пометкой в карточке. Длинная сводка summary остаётся в API
 * (экспорт/копирование), но не дублирует карточку на экране.
 */
export function PulsePanel({ period }: { period: BiPeriodInput | null }) {
  const { data, loading, error } = useQuery(BI_PULSE_QUERY, {
    variables: { period },
  })
  const cards = data?.biPulse ?? []
  const failure = error != null ? describeError(error) : null
  const periodLabels = Array.from(
    new Set(cards.map((card) => card.periodLabel).filter((label) => label.length > 0)),
  )
  const uniformPeriodLabel = periodLabels.length === 1 ? (periodLabels[0] ?? null) : null
  const headerHint =
    uniformPeriodLabel ?? (period != null ? 'выбранный период' : 'периоды по умолчанию')

  return (
    <section className="bi-block" aria-labelledby="bi-pulse-title">
      <div className="bi-block__head">
        <h3 className="panel__title" id="bi-pulse-title">
          Пульс показателей
        </h3>
        {cards.length > 0 && <span className="panel__hint">{headerHint}</span>}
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
            const showPeriod = uniformPeriodLabel == null && card.periodLabel.length > 0
            const directionWord = changeDirectionWord(card.direction)
            const goalLine =
              card.goal != null
                ? goalTargetLabel(card.goal.target, card.goal.direction, card.unit)
                : ''
            const progress =
              card.goal != null && card.goalProgressPct != null
                ? Math.round(clampProgress(card.goalProgressPct))
                : null
            return (
              <article key={card.metric} className="bi-pulse__card">
                <p className="bi-pulse__label">{card.label}</p>
                {unknown ? (
                  <>
                    <p className="bi-pulse__unknown">Нет данных</p>
                    <p className="bi-pulse__reason">
                      {card.reason ?? 'За выбранный период данных недостаточно.'}
                    </p>
                    {showPeriod && <p className="bi-pulse__period">{card.periodLabel}</p>}
                  </>
                ) : (
                  <>
                    <p className="bi-pulse__value">{card.value}</p>
                    <p className="bi-pulse__delta">
                      {card.changePct != null ? (
                        <span className={`bi-pulse__change bi-change--${tone}`}>
                          <span aria-hidden="true">{changeArrow(card.direction)}</span>
                          <span>{formatChange(card.changePct)}</span>
                          {directionWord.length > 0 && (
                            <span className="bi-visually-hidden">{directionWord}</span>
                          )}
                        </span>
                      ) : (
                        <span className="bi-pulse__change bi-change--muted">нет сравнения</span>
                      )}
                      {showPeriod && <span className="bi-pulse__period">{card.periodLabel}</span>}
                    </p>
                  </>
                )}
                {!unknown && card.goal != null && progress != null && goalLine.length > 0 && (
                  <div className="bi-goal">
                    <div className="bi-goal__row">
                      <span>{goalLine}</span>
                      <span>· {formatFraction(progress, 0)} %</span>
                    </div>
                    <div
                      className="bi-progress"
                      role="progressbar"
                      aria-label={`Прогресс к цели «${card.label}»: ${progress} %`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={progress}
                    >
                      <span className="bi-progress__bar" style={{ width: `${progress}%` }} />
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
