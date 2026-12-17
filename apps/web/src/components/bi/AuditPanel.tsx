import { useQuery } from '@apollo/client/react'
import {
  auditActionLabel,
  auditDetails,
  auditStatusLabel,
  cellText,
  metricLabel,
  roleLabel,
} from '../../bi'
import { describeError } from '../../errors'
import { formatDateTime, formatNumber } from '../../format'
import { BI_AUDIT_QUERY, type BiCatalog } from '../../graphql/bi'
import { OracleEmpty } from '../OracleEmpty'
import { OracleLoader } from '../OracleLoader'

const AUDIT_LIMIT = 50

/**
 * Журнал действий BI (владелец): запросы, вопросы, детализация, SQL, вход и
 * действия с дашбордами. Сырые коды ролей и действий переводятся словарями
 * bi.ts; показатель — подписью из каталога.
 */
export function AuditPanel({ catalog }: { catalog: BiCatalog | null }) {
  const { data, loading, error, refetch } = useQuery(BI_AUDIT_QUERY, {
    variables: { limit: AUDIT_LIMIT },
    fetchPolicy: 'network-only',
  })
  const entries = data?.biAudit ?? []
  const failure = error != null ? describeError(error) : null

  return (
    <section className="bi-block" aria-labelledby="bi-audit-title">
      <div className="bi-block__head">
        <h3 className="panel__title" id="bi-audit-title">
          Журнал действий
        </h3>
        <div className="bi-actions">
          <span className="panel__hint">последние {AUDIT_LIMIT} записей</span>
          <button
            type="button"
            className="btn btn--ghost bi-btn-sm"
            onClick={() => void refetch()}
            disabled={loading}
          >
            {loading ? 'Обновляю…' : 'Обновить'}
          </button>
        </div>
      </div>

      {loading && data == null && <OracleLoader text="Читаю журнал…" />}
      {failure != null && (
        <p className="state state--error" title={failure.detail}>
          {failure.title}
        </p>
      )}

      {data != null && error == null && entries.length === 0 && (
        <OracleEmpty
          title="Журнал пуст"
          hint="Здесь появятся запросы, вопросы, SQL и действия с дашбордами."
        />
      )}

      {entries.length > 0 && (
        <div className="bi-table-wrap">
          <table className="bi-table bi-table--audit">
            <thead>
              <tr>
                <th scope="col">Время</th>
                <th scope="col">Пользователь</th>
                <th scope="col">Роль</th>
                <th scope="col">Действие</th>
                <th scope="col">Показатель</th>
                <th scope="col">Вопрос</th>
                <th scope="col">Статус</th>
                <th scope="col" className="bi-num">
                  мс
                </th>
                <th scope="col">Детали</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => {
                const details = auditDetails(entry)
                return (
                  <tr key={entry.id}>
                    <td className="bi-nowrap">{formatDateTime(entry.createdAt) ?? '—'}</td>
                    <td>
                      {entry.login != null && entry.login.length > 0 ? entry.login : 'локальный'}
                    </td>
                    <td>
                      {entry.role != null && entry.role.length > 0 ? roleLabel(entry.role) : '—'}
                    </td>
                    <td>{auditActionLabel(entry.action)}</td>
                    <td>{entry.metric != null ? metricLabel(catalog, entry.metric) : '—'}</td>
                    <td>{cellText(entry.question)}</td>
                    <td>{entry.status != null ? auditStatusLabel(entry.status) : '—'}</td>
                    <td className="bi-num">{entry.ms != null ? formatNumber(entry.ms) : '—'}</td>
                    <td className="bi-audit__details" title={details}>
                      {details}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
