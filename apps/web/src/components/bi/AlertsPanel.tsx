import { useQuery } from '@apollo/client/react'
import { useMemo, useState } from 'react'
import { goalTargetLabel } from '../../bi'
import { BI_PULSE_QUERY, type BiCatalog } from '../../graphql/bi'
import { OracleEmpty } from '../OracleEmpty'
import { OracleLoader } from '../OracleLoader'

const ALERT_RULES_KEY = 'pythia.bi.alertRules'

interface AlertRule {
  metric: string
  threshold: number
  enabled: boolean
}

function readRules(): AlertRule[] {
  if (typeof window === 'undefined') {
    return []
  }
  try {
    const parsed = JSON.parse(window.localStorage.getItem(ALERT_RULES_KEY) ?? '[]')
    return Array.isArray(parsed)
      ? parsed.filter(
          (rule): rule is AlertRule =>
            rule != null &&
            typeof rule.metric === 'string' &&
            typeof rule.threshold === 'number' &&
            typeof rule.enabled === 'boolean',
        )
      : []
  } catch {
    return []
  }
}

function writeRules(rules: readonly AlertRule[]): void {
  try {
    window.localStorage.setItem(ALERT_RULES_KEY, JSON.stringify(rules))
  } catch {
    // localStorage может быть недоступен — правила останутся в памяти
  }
}

/** Первая версия алертов: порог прогресса к цели, состояние видно на экране. */
export function AlertsPanel({ catalog }: { catalog: BiCatalog | null }) {
  const [savedRules, setSavedRules] = useState<AlertRule[]>(readRules)
  const goalMetrics = useMemo(
    () => (catalog?.metrics ?? []).filter((metric) => metric.goal != null),
    [catalog],
  )
  const rules = useMemo(
    () =>
      goalMetrics.map(
        (metric) =>
          savedRules.find((rule) => rule.metric === metric.id) ?? {
            metric: metric.id,
            threshold: 90,
            enabled: true,
          },
      ),
    [goalMetrics, savedRules],
  )
  const { data, loading, error } = useQuery(BI_PULSE_QUERY, { variables: { period: null } })
  const cards = data?.biPulse ?? []
  const failure = error != null ? String(error) : null

  const updateRule = (metric: string, patch: Partial<AlertRule>) => {
    const next = rules.map((rule) => (rule.metric === metric ? { ...rule, ...patch } : rule))
    setSavedRules(next)
    writeRules(next)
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
        <span className="panel__hint">порог прогресса к цели, %</span>
      </div>
      <p className="bi-note">
        Правило срабатывает, когда прогресс к цели опускается ниже порога. Внешние уведомления —
        следующий этап; сейчас состояние видно на экране.
      </p>
      {loading && data == null && <OracleLoader text="Проверяю цели…" />}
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
            const card = cards.find((entry) => entry.metric === metric.id)
            const progress = card?.goalProgressPct ?? null
            const risk =
              rule?.enabled === true &&
              progress != null &&
              card?.status === 'ANSWER' &&
              progress < rule.threshold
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
                <div className="bi-alert__controls">
                  <label className="bi-control bi-control--inline">
                    <span>Порог, %</span>
                    <input
                      className="bi-input"
                      type="number"
                      min={0}
                      max={100}
                      value={rule?.threshold ?? 90}
                      onChange={(event) =>
                        updateRule(metric.id, {
                          threshold: Math.max(0, Math.min(100, Number(event.target.value) || 0)),
                        })
                      }
                    />
                  </label>
                  <label className="bi-control bi-control--check">
                    <input
                      type="checkbox"
                      checked={rule?.enabled ?? true}
                      onChange={(event) => updateRule(metric.id, { enabled: event.target.checked })}
                    />
                    <span>Включено</span>
                  </label>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
