import { useLazyQuery, useMutation, useQuery } from '@apollo/client/react'
import { useMemo, useState } from 'react'
import {
  alertStateFor,
  changeArrow,
  changeDirectionWord,
  changeTone,
  clampProgress,
  formatChange,
  goalTargetShort,
} from '../../bi'
import { describeError } from '../../errors'
import { formatDateTime, formatFraction } from '../../format'
import {
  BI_ALERT_DIGEST_QUERY,
  BI_ALERT_DELIVERIES_QUERY,
  BI_ALERT_RULES_QUERY,
  BI_ALERT_STATUSES_QUERY,
  BI_CREATE_ALERT_RULE_MUTATION,
  BI_DELETE_ALERT_RULE_MUTATION,
  BI_UPDATE_ALERT_RULE_MUTATION,
  type BiAlertRule,
  type BiCatalog,
} from '../../graphql/bi'
import { OracleEmpty } from '../OracleEmpty'
import { OracleLoader } from '../OracleLoader'
import { useOverflowX } from './useOverflowX'
import { usePulseCards } from './usePulseCards'

const CHANNEL_LABELS: Record<string, string> = {
  telegram: 'Telegram',
  webhook: 'Webhook',
  none: 'Без канала',
}

const DELIVERY_STATUS_LABELS: Record<string, string> = {
  sent: 'отправлено',
  failed: 'ошибка',
  skipped: 'пропущено',
}

const ALERT_BADGE_CLASS: Record<string, string> = {
  risk: 'badge--danger',
  ok: 'badge--ok',
  nodata: 'badge--muted',
  off: 'badge--muted',
  none: 'badge--muted',
}

const RULE_HINT_ID = 'bi-alerts-rule-hint'
const THRESHOLD_ERROR_ID = 'bi-alerts-threshold-error'

/** Копирует текст в буфер обмена; false — буфер недоступен или запрещён. */
async function copyText(text: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || navigator.clipboard == null) {
    return false
  }
  return navigator.clipboard.writeText(text).then(
    () => true,
    () => false,
  )
}

export interface AlertsPanelProps {
  catalog: BiCatalog | null
  catalogLoading: boolean
  catalogError: unknown
  onRetryCatalog: () => void
  canEdit: boolean
}

/**
 * Оповещения по целям: правило хранится в метабазе, состояние считается на
 * сервере по пульсу. Одна строка на показатель с целью — значение, цель,
 * прогресс и порог видны вместе, без правила тоже.
 */
export function AlertsPanel({
  catalog,
  catalogLoading,
  catalogError,
  onRetryCatalog,
  canEdit,
}: AlertsPanelProps) {
  const rulesQuery = useQuery(BI_ALERT_RULES_QUERY)
  const statusesQuery = useQuery(BI_ALERT_STATUSES_QUERY)
  const deliveriesQuery = useQuery(BI_ALERT_DELIVERIES_QUERY, { skip: !canEdit })
  const [createRule, { loading: creating }] = useMutation(BI_CREATE_ALERT_RULE_MUTATION)
  const [updateRule, { loading: updating }] = useMutation(BI_UPDATE_ALERT_RULE_MUTATION)
  const [deleteRule, { loading: deleting }] = useMutation(BI_DELETE_ALERT_RULE_MUTATION)
  const [loadDigest, { loading: digestLoading }] = useLazyQuery(BI_ALERT_DIGEST_QUERY)
  const [digest, setDigest] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [actionFailure, setActionFailure] = useState<ReturnType<typeof describeError> | null>(null)
  const [thresholdError, setThresholdError] = useState<{ metric: string; text: string } | null>(
    null,
  )
  const { cards } = usePulseCards()
  const goalMetrics = useMemo(
    () => (catalog?.metrics ?? []).filter((metric) => metric.goal != null),
    [catalog],
  )
  const rules = rulesQuery.data?.biAlertRules ?? []
  const statuses = statusesQuery.data?.biAlertStatuses ?? []
  const deliveries = deliveriesQuery.data?.biAlertDeliveries ?? []
  const catalogFailure = catalogError != null ? describeError(catalogError) : null
  // Сбой запроса правил нельзя показывать таблицей с «Нет правила» — это обман.
  const queryFailure =
    rulesQuery.error != null
      ? describeError(rulesQuery.error)
      : statusesQuery.error != null
        ? describeError(statusesQuery.error)
        : null
  const pending =
    (rulesQuery.loading && rulesQuery.data == null) ||
    (statusesQuery.loading && statusesQuery.data == null)
  const tableShown = goalMetrics.length > 0 && !pending && queryFailure == null
  const wrap = useOverflowX<HTMLDivElement>(tableShown)

  const refresh = async () => {
    await Promise.all([rulesQuery.refetch(), statusesQuery.refetch(), deliveriesQuery.refetch()])
  }

  const run = async (action: () => Promise<unknown>) => {
    setActionFailure(null)
    setThresholdError(null)
    try {
      await action()
    } catch (err) {
      setActionFailure(describeError(err))
    }
  }

  const onCreate = (metric: string) =>
    run(async () => {
      await createRule({ variables: { input: { metric, thresholdPct: 90, enabled: true } } })
      await refresh()
    })

  const onUpdate = (rule: BiAlertRule, patch: { thresholdPct?: number; enabled?: boolean }) =>
    run(async () => {
      await updateRule({
        variables: {
          id: rule.id,
          input: {
            metric: rule.metric,
            thresholdPct: patch.thresholdPct ?? rule.thresholdPct,
            enabled: patch.enabled ?? rule.enabled,
          },
        },
      })
      await refresh()
    })

  const onDelete = (id: string) =>
    run(async () => {
      await deleteRule({ variables: { id } })
      await refresh()
    })

  const copyDigest = async () => {
    setNotice(null)
    setActionFailure(null)
    try {
      const result = await loadDigest()
      if (result.error != null) {
        setActionFailure(describeError(result.error))
        return
      }
      const text = result.data?.biAlertDigest.text ?? ''
      setDigest(text)
      setNotice(
        (await copyText(text))
          ? 'Отчёт скопирован в буфер обмена'
          : 'Отчёт готов — скопируйте текст вручную',
      )
    } catch (err) {
      setActionFailure(describeError(err))
    }
  }

  if (catalog == null) {
    if (catalogLoading) {
      return <OracleLoader text="Загружаю каталог показателей…" />
    }
    return (
      <div className="bi-errorbox">
        <p className="state state--error" role="alert" title={catalogFailure?.detail}>
          {catalogFailure?.title ?? 'Каталог показателей недоступен'}
        </p>
        <button type="button" className="btn btn--ghost bi-btn-sm" onClick={onRetryCatalog}>
          Повторить
        </button>
      </div>
    )
  }

  return (
    <section className="bi-block" aria-labelledby="bi-alerts-title">
      <div className="bi-block__head">
        <h3 className="panel__title" id="bi-alerts-title">
          Оповещения по целям
        </h3>
        <span className="panel__hint" id={RULE_HINT_ID}>
          Риск — прогресс к цели ниже порога
        </span>
        <div className="bi-actions">
          <button
            type="button"
            className="btn btn--ghost bi-btn-sm"
            onClick={() => void copyDigest()}
            disabled={digestLoading}
          >
            {digestLoading ? 'Готовлю отчёт…' : 'Скопировать отчёт'}
          </button>
        </div>
      </div>
      {notice != null && (
        <p className="bi-note" role="status">
          {notice}
        </p>
      )}
      {digest != null && <pre className="bi-alert-digest">{digest}</pre>}
      {deliveries.length > 0 && (
        <details className="bi-alert-deliveries">
          <summary>Последние отправки</summary>
          <ul>
            {deliveries.map((delivery) => (
              <li key={delivery.id}>
                {formatDateTime(delivery.createdAt) ?? delivery.createdAt} ·{' '}
                {CHANNEL_LABELS[delivery.channel] ?? delivery.channel} ·{' '}
                {DELIVERY_STATUS_LABELS[delivery.status] ?? delivery.status}
                {delivery.detail ? ` · ${delivery.detail}` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
      {queryFailure != null && (
        <div className="bi-errorbox">
          <p className="state state--error" role="alert" title={queryFailure.detail}>
            {queryFailure.title}
          </p>
          <button
            type="button"
            className="btn btn--ghost bi-btn-sm"
            onClick={() => {
              void rulesQuery.refetch()
              void statusesQuery.refetch()
            }}
          >
            Повторить
          </button>
        </div>
      )}
      {actionFailure != null && (
        <p className="state state--error" role="alert" title={actionFailure.detail}>
          {actionFailure.title}
        </p>
      )}
      {thresholdError != null && (
        <p className="state state--error" role="alert" id={THRESHOLD_ERROR_ID}>
          {thresholdError.text}
        </p>
      )}

      {goalMetrics.length === 0 ? (
        <OracleEmpty
          title="Целей пока нет"
          hint="Назначьте цель показателю в реестре — тогда появятся пороги."
        />
      ) : pending ? (
        <OracleLoader text="Проверяю цели…" />
      ) : (
        tableShown && (
          <div
            ref={wrap.ref}
            className="bi-table-wrap"
            tabIndex={wrap.overflows ? 0 : undefined}
            role={wrap.overflows ? 'region' : undefined}
            aria-label={
              wrap.overflows ? 'Таблица оповещений, прокручивается по горизонтали' : undefined
            }
          >
            <table className="bi-table bi-table--alerts">
              <caption className="vh">Оповещения по целям</caption>
              <thead>
                <tr>
                  <th scope="col">Показатель</th>
                  <th scope="col" className="bi-num">
                    Значение
                  </th>
                  <th scope="col">Цель</th>
                  <th scope="col">Прогресс</th>
                  <th scope="col" className="bi-num" aria-describedby={RULE_HINT_ID}>
                    Порог
                  </th>
                  <th scope="col">Состояние</th>
                  {canEdit && (
                    <th scope="col">
                      <span className="vh">Действия</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {goalMetrics.map((metric) => {
                  const rule = rules.find((entry) => entry.metric === metric.id) ?? null
                  const status = statuses.find((entry) => entry.rule.metric === metric.id) ?? null
                  const card = cards.find((entry) => entry.metric === metric.id) ?? null
                  const known = card != null && card.status !== 'UNKNOWN' && card.value != null
                  const tone = changeTone(card?.direction, metric.goal?.direction)
                  const directionWord = changeDirectionWord(card?.direction)
                  const view = alertStateFor(rule, status, card)
                  const progress =
                    view.progress != null ? Math.round(clampProgress(view.progress)) : null
                  return (
                    <tr
                      key={metric.id}
                      className={view.state === 'risk' ? 'bi-alerts-table__row--risk' : undefined}
                    >
                      <td className="bi-nowrap bi-alerts-table__metric">{metric.label}</td>
                      <td className="bi-num bi-nowrap">
                        {known && card != null ? (
                          <>
                            {card.value}
                            {card.changePct != null && (
                              <span className={`bi-change--${tone} bi-alerts-table__change`}>
                                <span aria-hidden="true"> {changeArrow(card.direction)}</span>
                                {formatChange(card.changePct)}
                                {directionWord.length > 0 && (
                                  <span className="bi-visually-hidden"> {directionWord}</span>
                                )}
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="bi-change--muted">Нет данных</span>
                        )}
                      </td>
                      <td className="bi-nowrap">
                        {goalTargetShort(
                          metric.goal?.target,
                          metric.goal?.direction,
                          metric.unit,
                        ) || '—'}
                      </td>
                      <td className="bi-alerts-table__progress">
                        {progress != null ? (
                          <>
                            <div
                              className="bi-progress"
                              role="progressbar"
                              aria-label={`Прогресс к цели «${metric.label}»: ${progress} %`}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-valuenow={progress}
                            >
                              <span
                                className="bi-progress__bar"
                                style={{ width: `${progress}%` }}
                              />
                            </div>
                            <span className="bi-nowrap">{formatFraction(progress, 0)} %</span>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="bi-num bi-nowrap">
                        {rule == null ? (
                          '—'
                        ) : canEdit ? (
                          <input
                            className="bi-input bi-alerts-table__threshold"
                            type="number"
                            min={0}
                            max={100}
                            aria-label={`Порог оповещения «${metric.label}», %`}
                            aria-describedby={
                              thresholdError?.metric === metric.id ? THRESHOLD_ERROR_ID : undefined
                            }
                            aria-invalid={thresholdError?.metric === metric.id}
                            key={`${rule.id}-${rule.thresholdPct}`}
                            defaultValue={rule.thresholdPct}
                            onBlur={(event) => {
                              const raw = event.target.value.trim()
                              const next = Number(raw)
                              const wrong = raw.length === 0 || !Number.isFinite(next)
                              if (wrong || next < 0 || next > 100) {
                                setThresholdError({
                                  metric: metric.id,
                                  text: `Порог — число от 0 до 100. У «${metric.label}» введено ${
                                    wrong ? 'не число' : raw
                                  } — изменение не сохранено.`,
                                })
                                return
                              }
                              setThresholdError(null)
                              if (next !== rule.thresholdPct) {
                                void onUpdate(rule, { thresholdPct: next })
                              }
                            }}
                            disabled={updating}
                          />
                        ) : (
                          `${rule.thresholdPct} %`
                        )}
                      </td>
                      <td>
                        <span
                          className={`badge ${ALERT_BADGE_CLASS[view.state] ?? 'badge--muted'}`}
                        >
                          {view.label}
                        </span>
                      </td>
                      {canEdit && (
                        <td>
                          {rule == null ? (
                            <button
                              type="button"
                              className="btn btn--ghost bi-btn-sm"
                              onClick={() => void onCreate(metric.id)}
                              disabled={creating}
                              aria-label={`Создать правило для «${metric.label}»`}
                            >
                              {creating ? 'Создаю…' : 'Создать правило'}
                            </button>
                          ) : (
                            <div className="bi-actions bi-alerts-table__actions">
                              <label className="bi-control bi-control--check">
                                <input
                                  type="checkbox"
                                  checked={rule.enabled}
                                  onChange={(event) =>
                                    void onUpdate(rule, { enabled: event.target.checked })
                                  }
                                  disabled={updating}
                                  aria-label={`Правило «${metric.label}»: включено`}
                                />
                                <span>Включено</span>
                              </label>
                              <button
                                type="button"
                                className="btn btn--ghost bi-btn-sm"
                                onClick={() => void onDelete(rule.id)}
                                disabled={deleting}
                                aria-label={`Удалить правило «${metric.label}»`}
                              >
                                {deleting ? 'Удаляю…' : 'Удалить правило'}
                              </button>
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )
      )}
      {!canEdit && tableShown && <p className="bi-note">Изменяют владелец и аналитик.</p>}
    </section>
  )
}
