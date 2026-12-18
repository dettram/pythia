import { useLazyQuery, useMutation, useQuery } from '@apollo/client/react'
import { useMemo, useState } from 'react'
import { goalTargetLabel } from '../../bi'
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

/** Серверные алерты по целям: правило хранится в метабазе, состояние считается по пульсу. */
export function AlertsPanel({ catalog }: { catalog: BiCatalog | null }) {
  const rulesQuery = useQuery(BI_ALERT_RULES_QUERY)
  const statusesQuery = useQuery(BI_ALERT_STATUSES_QUERY)
  const deliveriesQuery = useQuery(BI_ALERT_DELIVERIES_QUERY)
  const [createRule, { loading: creating }] = useMutation(BI_CREATE_ALERT_RULE_MUTATION)
  const [updateRule, { loading: updating }] = useMutation(BI_UPDATE_ALERT_RULE_MUTATION)
  const [deleteRule, { loading: deleting }] = useMutation(BI_DELETE_ALERT_RULE_MUTATION)
  const [loadDigest, { loading: digestLoading }] = useLazyQuery(BI_ALERT_DIGEST_QUERY)
  const [digest, setDigest] = useState<string | null>(null)
  const goalMetrics = useMemo(
    () => (catalog?.metrics ?? []).filter((metric) => metric.goal != null),
    [catalog],
  )
  const rules = rulesQuery.data?.biAlertRules ?? []
  const statuses = statusesQuery.data?.biAlertStatuses ?? []
  const deliveries = deliveriesQuery.data?.biAlertDeliveries ?? []
  const failure =
    rulesQuery.error != null
      ? String(rulesQuery.error)
      : statusesQuery.error != null
        ? String(statusesQuery.error)
        : null

  const refresh = async () => {
    await Promise.all([rulesQuery.refetch(), statusesQuery.refetch(), deliveriesQuery.refetch()])
  }

  const onCreate = async (metric: string) => {
    await createRule({ variables: { input: { metric, thresholdPct: 90, enabled: true } } })
    await refresh()
  }

  const onUpdate = async (
    rule: BiAlertRule,
    patch: { thresholdPct?: number; enabled?: boolean },
  ) => {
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
  }

  const onDelete = async (id: string) => {
    await deleteRule({ variables: { id } })
    await refresh()
  }

  if (catalog == null) {
    return <OracleEmpty title="Алерты недоступны" hint="Загрузите каталог показателей." />
  }

  return (
    <section className="bi-block" aria-labelledby="bi-alerts-title">
      <div className="bi-block__head">
        <h3 className="panel__title" id="bi-alerts-title">
          Алерты по целям
        </h3>
        <div className="bi-actions">
          <span className="panel__hint">порог прогресса к цели, %</span>
          <button
            type="button"
            className="btn btn--ghost bi-btn-sm"
            onClick={() => {
              void loadDigest().then((result) => {
                const text = result.data?.biAlertDigest.text ?? ''
                setDigest(text)
                if (typeof navigator !== 'undefined' && navigator.clipboard != null) {
                  void navigator.clipboard.writeText(text)
                }
              })
            }}
            disabled={digestLoading}
          >
            {digestLoading ? 'Готовлю…' : 'Скопировать дайджест'}
          </button>
        </div>
      </div>
      {digest != null && <pre className="bi-alert-digest">{digest}</pre>}
      {deliveries.length > 0 && (
        <div className="bi-alert-deliveries">
          <span className="panel__hint">Последние доставки</span>
          <ul>
            {deliveries.map((delivery) => (
              <li key={delivery.id}>
                {delivery.createdAt} · {delivery.channel} · {delivery.status}
                {delivery.detail ? ` · ${delivery.detail}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="bi-note">
        Правила хранятся в метабазе BI. Срабатывание видно на экране; внешние уведомления —
        следующий этап.
      </p>
      {rulesQuery.loading && rules.length === 0 && <OracleLoader text="Читаю правила…" />}
      {statusesQuery.loading && statuses.length === 0 && <OracleLoader text="Проверяю цели…" />}
      {failure != null && <p className="state state--error">{failure}</p>}
      {goalMetrics.length === 0 ? (
        <OracleEmpty
          title="Целей пока нет"
          hint="Добавьте goal к показателям реестра, чтобы настроить пороги."
        />
      ) : (
        <div className="bi-alerts">
          {goalMetrics.map((metric) => {
            const rule = rules.find((entry) => entry.metric === metric.id)
            const status = statuses.find((entry) => entry.rule.metric === metric.id)
            const risk = status?.triggered === true
            const progress = status?.progressPct ?? null
            return (
              <article key={metric.id} className={`bi-alert${risk ? ' bi-alert--risk' : ''}`}>
                <div className="bi-alert__head">
                  <h4 className="bi-alert__title">{metric.label}</h4>
                  <span className={`badge ${risk ? 'badge--danger' : ''}`}>
                    {risk ? 'риск' : progress != null ? `${Math.round(progress)} %` : 'нет данных'}
                  </span>
                </div>
                <p className="bi-alert__target">
                  {goalTargetLabel(
                    metric.goal?.target ?? 0,
                    metric.goal?.direction ?? 'up',
                    metric.unit,
                  )}
                </p>
                {rule == null ? (
                  <button
                    type="button"
                    className="btn btn--ghost bi-btn-sm"
                    onClick={() => void onCreate(metric.id)}
                    disabled={creating}
                  >
                    {creating ? 'Создаю…' : 'Создать правило'}
                  </button>
                ) : (
                  <div className="bi-alert__controls">
                    <label className="bi-control bi-control--inline">
                      <span>Порог, %</span>
                      <input
                        className="bi-input"
                        type="number"
                        min={0}
                        max={100}
                        key={`${rule.id}-${rule.thresholdPct}`}
                        defaultValue={rule.thresholdPct}
                        onBlur={(event) =>
                          void onUpdate(rule, {
                            thresholdPct: Math.max(
                              0,
                              Math.min(100, Number(event.target.value) || 0),
                            ),
                          })
                        }
                        disabled={updating}
                      />
                    </label>
                    <label className="bi-control bi-control--check">
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onChange={(event) => void onUpdate(rule, { enabled: event.target.checked })}
                        disabled={updating}
                      />
                      <span>Включено</span>
                    </label>
                    <button
                      type="button"
                      className="btn btn--ghost bi-btn-sm"
                      onClick={() => void onDelete(rule.id)}
                      disabled={deleting}
                    >
                      {deleting ? 'Удаляю…' : 'Удалить'}
                    </button>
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
