import { useQuery } from '@apollo/client/react'
import { useState } from 'react'
import { canEditRole, canUseSql, canViewAudit, effectiveRole, roleLabel } from '../bi'
import { describeError } from '../errors'
import { BI_AUTH_STATE_QUERY, BI_CATALOG_QUERY } from '../graphql/bi'
import { AccessPanel } from '../components/bi/AccessPanel'
import { AlertsPanel } from '../components/bi/AlertsPanel'
import { AuditPanel } from '../components/bi/AuditPanel'
import { AuthCard, LogoutButton } from '../components/bi/AuthForms'
import { DashboardSection } from '../components/bi/DashboardSection'
import { MetricCatalogPanel } from '../components/bi/MetricCatalogPanel'
import { SqlPanel } from '../components/bi/SqlPanel'
import { OracleEmpty } from '../components/OracleEmpty'
import { OracleLoader } from '../components/OracleLoader'
import '../bi.css'

type AnalyticsSection = 'dashboard' | 'metrics' | 'alerts' | 'access' | 'sql' | 'audit'

/**
 * Экран «Аналитика» BI-контура Pythia: проверяемый ответ из реестра
 * показателей (дашборды, пульс, drill-down), SQL-консоль для владельца и
 * аналитика при включённом флаге и журнал действий владельца. Вход и роли —
 * по ответу `biAuthState`; токен сессии хранит localStorage (`pythia.bi.token`).
 */
export function AnalyticsScreen() {
  const authQuery = useQuery(BI_AUTH_STATE_QUERY)
  const auth = authQuery.data?.biAuthState ?? null
  const authenticated = auth != null && (!auth.authRequired || auth.currentUser != null)
  const catalogQuery = useQuery(BI_CATALOG_QUERY, { skip: !authenticated })
  const catalog = catalogQuery.data?.biCatalog ?? null
  const [section, setSection] = useState<AnalyticsSection>('dashboard')
  const [showSetup, setShowSetup] = useState(false)

  const role = auth != null ? effectiveRole(auth) : 'VIEWER'
  const canEdit = canEditRole(role)
  const sqlAllowed = auth != null && canUseSql(role, auth.adhocSqlEnabled)
  const auditAllowed = canViewAudit(role)
  const accessAllowed = auth != null && auth.authRequired && auth.currentUser?.role === 'OWNER'
  const showSetupForm = auth != null && !auth.authRequired && auth.canSetupOwner && showSetup

  const sections: Array<{ id: AnalyticsSection; label: string }> = [
    { id: 'dashboard', label: 'Дашборд' },
    { id: 'metrics', label: 'Показатели' },
    { id: 'alerts', label: 'Оповещения' },
    ...(accessAllowed ? [{ id: 'access' as const, label: 'Доступ' }] : []),
    ...(sqlAllowed ? [{ id: 'sql' as const, label: 'SQL' }] : []),
    ...(auditAllowed ? [{ id: 'audit' as const, label: 'Журнал' }] : []),
  ]
  const activeSection = sections.some((entry) => entry.id === section) ? section : 'dashboard'
  const authFailure = authQuery.error != null ? describeError(authQuery.error) : null
  const catalogFailure = catalogQuery.error != null ? describeError(catalogQuery.error) : null

  return (
    <section className="screen bi" aria-labelledby="analytics-title">
      <header className="screen__header">
        <h1 className="screen__title" id="analytics-title">
          Аналитика
        </h1>
        <p className="screen__hint">Показатели, цели и причины отклонений.</p>
      </header>

      {authQuery.loading && auth == null && <OracleLoader text="Проверяю вход…" />}

      {authFailure != null && auth == null && (
        <div className="bi-errorbox">
          <p className="state state--error" role="alert" title={authFailure.detail}>
            {authFailure.title}
          </p>
          <button
            type="button"
            className="btn btn--ghost bi-btn-sm"
            onClick={() => void authQuery.refetch()}
          >
            Повторить
          </button>
        </div>
      )}

      {auth != null && !authenticated && <AuthCard canSetupOwner={auth.canSetupOwner} />}

      {auth != null && authenticated && (
        <>
          <div className="bi-account">
            {!auth.authRequired ? (
              <>
                <span className="badge badge--info">Локальный владелец</span>
                {auth.canSetupOwner && !showSetupForm && (
                  <button
                    type="button"
                    className="btn btn--ghost bi-btn-sm"
                    onClick={() => setShowSetup(true)}
                  >
                    Создать владельца
                  </button>
                )}
              </>
            ) : (
              <>
                {auth.currentUser != null && (
                  <span className="bi-account__user">
                    {auth.currentUser.name} · {roleLabel(auth.currentUser.role)}
                  </span>
                )}
                <LogoutButton />
              </>
            )}
            {canEdit && !auth.adhocSqlEnabled && (
              <span className="bi-hint" title="SQL-консоль выключена администратором">
                SQL выключен
              </span>
            )}
          </div>

          {showSetupForm ? (
            <AuthCard canSetupOwner onCancel={() => setShowSetup(false)} />
          ) : (
            <>
              <nav className="chips bi__sections" aria-label="Разделы аналитики">
                {sections.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    className={`chip${activeSection === entry.id ? ' chip--on' : ''}`}
                    aria-current={activeSection === entry.id ? 'page' : undefined}
                    onClick={() => setSection(entry.id)}
                  >
                    {entry.label}
                  </button>
                ))}
              </nav>

              {activeSection === 'dashboard' && (
                <DashboardSection
                  catalog={catalog}
                  catalogLoading={catalogQuery.loading}
                  catalogError={catalogQuery.error}
                  onRetryCatalog={() => void catalogQuery.refetch()}
                  canEdit={canEdit}
                />
              )}

              {activeSection === 'metrics' && (
                <MetricCatalogPanel
                  catalog={catalog}
                  catalogLoading={catalogQuery.loading}
                  catalogError={catalogQuery.error}
                  onRetryCatalog={() => void catalogQuery.refetch()}
                />
              )}

              {activeSection === 'alerts' && (
                <AlertsPanel
                  catalog={catalog}
                  catalogLoading={catalogQuery.loading}
                  catalogError={catalogQuery.error}
                  onRetryCatalog={() => void catalogQuery.refetch()}
                  canEdit={canEdit}
                />
              )}

              {activeSection === 'access' && accessAllowed && <AccessPanel />}

              {activeSection === 'sql' && (
                <>
                  {catalogQuery.loading && catalog == null && (
                    <OracleLoader text="Загружаю каталог показателей…" />
                  )}
                  {catalogFailure != null && catalog == null && (
                    <div className="bi-errorbox">
                      <p className="state state--error" role="alert" title={catalogFailure.detail}>
                        {catalogFailure.title}
                      </p>
                      <button
                        type="button"
                        className="btn btn--ghost bi-btn-sm"
                        onClick={() => void catalogQuery.refetch()}
                      >
                        Повторить
                      </button>
                    </div>
                  )}
                  {catalog != null && <SqlPanel catalog={catalog} />}
                  {catalog == null && !catalogQuery.loading && catalogFailure == null && (
                    <OracleEmpty
                      title="Каталог показателей недоступен"
                      hint="SQL откроется, когда загрузится каталог показателей."
                    />
                  )}
                </>
              )}

              {activeSection === 'audit' && <AuditPanel catalog={catalog} />}
            </>
          )}
        </>
      )}
    </section>
  )
}
