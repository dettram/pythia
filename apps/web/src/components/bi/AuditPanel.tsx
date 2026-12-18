import { useQuery } from '@apollo/client/react'
import { Fragment, useMemo, useState } from 'react'
import {
  auditActionLabel,
  auditMeta,
  auditStatusLabel,
  auditSummary,
  cellText,
  metricLabel,
  roleLabel,
} from '../../bi'
import { describeError } from '../../errors'
import { formatCount, formatDateTime, formatNumber } from '../../format'
import { BI_AUDIT_QUERY, type BiCatalog } from '../../graphql/bi'
import { OracleEmpty } from '../OracleEmpty'
import { OracleLoader } from '../OracleLoader'
import { useOverflowX } from './useOverflowX'

const AUDIT_LIMIT = 50
const AUDIT_COLUMNS = 7

/**
 * Журнал действий BI (владелец): запросы, вопросы, детализация, SQL, вход и
 * действия с дашбордами. Сырые коды ролей и действий переводятся словарями
 * bi.ts; показатель — подписью из каталога, роль — в колонке пользователя.
 * Над таблицей — сводка по загруженным записям; SQL строки раскрывается
 * кнопкой в её же строке на всю ширину, чтобы таблица оставалась плотной.
 */
export function AuditPanel({ catalog }: { catalog: BiCatalog | null }) {
  const { data, loading, error, refetch } = useQuery(BI_AUDIT_QUERY, {
    variables: { limit: AUDIT_LIMIT },
    fetchPolicy: 'network-only',
  })
  const entries = data?.biAudit ?? []
  const failure = error != null ? describeError(error) : null
  const summary = useMemo(() => auditSummary(entries), [entries])
  const wrap = useOverflowX<HTMLDivElement>(entries.length > 0)
  const [openSql, setOpenSql] = useState<string | null>(null)

  return (
    <section className="bi-block" aria-labelledby="bi-audit-title">
      <div className="bi-block__head">
        <h3 className="panel__title" id="bi-audit-title">
          Журнал действий
        </h3>
        <div className="bi-actions">
          {entries.length > 0 && (
            <span className="panel__hint">
              {formatCount(entries.length, ['запись', 'записи', 'записей'])}
            </span>
          )}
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
        <p className="state state--error" role="alert" title={failure.detail}>
          {failure.title}
        </p>
      )}

      {data != null && error == null && entries.length === 0 && (
        <OracleEmpty title="Журнал пуст" hint="Здесь появятся запросы, вопросы и действия." />
      )}

      {entries.length > 0 && (
        <dl className="bi-summary">
          <div className="bi-summary__item">
            <dt>Запросов</dt>
            <dd>{formatNumber(summary.queries)}</dd>
          </div>
          <div className="bi-summary__item">
            <dt>Вопросов</dt>
            <dd>{formatNumber(summary.questions)}</dd>
          </div>
          <div className="bi-summary__item">
            <dt>Детализаций</dt>
            <dd>{formatNumber(summary.drills)}</dd>
          </div>
          <div
            className={`bi-summary__item${summary.refusals > 0 ? ' bi-summary__item--danger' : ''}`}
          >
            <dt>Отказов</dt>
            <dd>{formatNumber(summary.refusals)}</dd>
          </div>
          <div
            className={`bi-summary__item${summary.errors > 0 ? ' bi-summary__item--danger' : ''}`}
          >
            <dt>Ошибок</dt>
            <dd>{formatNumber(summary.errors)}</dd>
          </div>
          <div
            className={`bi-summary__item${summary.denied > 0 ? ' bi-summary__item--danger' : ''}`}
          >
            <dt>Доступ запрещён</dt>
            <dd>{formatNumber(summary.denied)}</dd>
          </div>
          <div className="bi-summary__item">
            <dt>Макс.</dt>
            <dd>{summary.maxMs != null ? `${formatNumber(summary.maxMs)} мс` : '—'}</dd>
          </div>
          <div className="bi-summary__item">
            <dt>Записей</dt>
            <dd>{formatNumber(summary.total)}</dd>
          </div>
        </dl>
      )}

      {entries.length > 0 && (
        <div
          ref={wrap.ref}
          className="bi-table-wrap"
          tabIndex={wrap.overflows ? 0 : undefined}
          role={wrap.overflows ? 'region' : undefined}
          aria-label={wrap.overflows ? 'Журнал действий, прокручивается по горизонтали' : undefined}
        >
          <table className="bi-table bi-table--audit">
            <caption className="vh">Журнал действий</caption>
            <thead>
              <tr>
                <th scope="col">Время</th>
                <th scope="col">Пользователь</th>
                <th scope="col">Действие</th>
                <th scope="col">Показатель</th>
                <th scope="col">Вопрос</th>
                <th scope="col">Статус</th>
                <th scope="col" className="bi-num">
                  мс
                </th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => {
                const meta = auditMeta(entry)
                const sql = entry.sql != null && entry.sql.trim().length > 0 ? entry.sql.trim() : ''
                const sqlId = `bi-audit-sql-${entry.id}`
                const open = sql.length > 0 && openSql === entry.id
                return (
                  <Fragment key={entry.id}>
                    <tr>
                      <td className="bi-nowrap">{formatDateTime(entry.createdAt) ?? '—'}</td>
                      <td>
                        {entry.login != null && entry.login.length > 0 ? entry.login : 'локальный'}
                        {entry.role != null && entry.role.length > 0
                          ? ` · ${roleLabel(entry.role)}`
                          : ''}
                      </td>
                      <td className="bi-nowrap">
                        {auditActionLabel(entry.action)}
                        {sql.length > 0 && (
                          <button
                            type="button"
                            className="bi-table__rowbtn bi-audit__sqlbtn"
                            aria-expanded={open}
                            aria-controls={sqlId}
                            aria-label={`SQL: ${auditActionLabel(entry.action)}`}
                            onClick={() => setOpenSql(open ? null : entry.id)}
                          >
                            SQL
                          </button>
                        )}
                      </td>
                      <td>{entry.metric != null ? metricLabel(catalog, entry.metric) : '—'}</td>
                      <td>
                        {cellText(entry.question)}
                        {meta.length > 0 && <span className="bi-audit__details">{meta}</span>}
                      </td>
                      <td>{entry.status != null ? auditStatusLabel(entry.status) : '—'}</td>
                      <td className="bi-num">{entry.ms != null ? formatNumber(entry.ms) : '—'}</td>
                    </tr>
                    {open && (
                      <tr id={sqlId} className="bi-audit__sqlrow">
                        <td colSpan={AUDIT_COLUMNS}>
                          <pre className="bi-audit__sqlpre">{sql}</pre>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
