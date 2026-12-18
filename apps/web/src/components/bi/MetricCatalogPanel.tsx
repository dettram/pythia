import { useMemo, useState } from 'react'
import { goalTargetLabel } from '../../bi'
import type { BiCatalog } from '../../graphql/bi'
import { OracleEmpty } from '../OracleEmpty'

/** Поиск по каталогу показателей: определение, владелец, источник, свежесть и цель. */
export function MetricCatalogPanel({ catalog }: { catalog: BiCatalog | null }) {
  const [query, setQuery] = useState('')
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
    return <OracleEmpty title="Каталог метрик недоступен" hint="Загрузите каталог показателей." />
  }

  return (
    <section className="bi-block" aria-labelledby="bi-metrics-title">
      <div className="bi-block__head">
        <h3 className="panel__title" id="bi-metrics-title">
          Каталог метрик
        </h3>
        <span className="panel__hint">{metrics.length} показателей</span>
      </div>
      <div className="bi-catalog__search">
        <input
          className="bi-input"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Поиск по названию, описанию, владельцу или источнику"
          aria-label="Поиск по каталогу метрик"
        />
      </div>
      {metrics.length === 0 ? (
        <OracleEmpty title="Ничего не найдено" hint="Измените запрос поиска." />
      ) : (
        <div className="bi-catalog">
          {metrics.map((metric) => {
            const source = catalog.sources.find((entry) => entry.id === metric.source)
            const dimensions = metric.dimensions
              .map((id) => catalog.dimensions.find((dimension) => dimension.id === id)?.label ?? id)
              .join(', ')
            return (
              <article key={metric.id} className="bi-metric">
                <div className="bi-metric__head">
                  <h4 className="bi-metric__title">{metric.label}</h4>
                  {metric.goal != null && (
                    <span className="badge badge--info">
                      {goalTargetLabel(metric.goal.target, metric.goal.direction, metric.unit)}
                    </span>
                  )}
                  {metric.certified && <span className="badge badge--ok">Сертифицировано</span>}
                </div>
                <p className="bi-metric__desc">{metric.description}</p>
                <dl className="bi-metric__meta">
                  <div>
                    <dt>Владелец</dt>
                    <dd>{metric.owner}</dd>
                  </div>
                  <div>
                    <dt>Источник</dt>
                    <dd>{source?.label ?? metric.source}</dd>
                  </div>
                  <div>
                    <dt>Единица</dt>
                    <dd>{metric.unit ?? '—'}</dd>
                  </div>
                  <div>
                    <dt>Свежесть</dt>
                    <dd>{metric.freshness ?? '—'}</dd>
                  </div>
                  <div>
                    <dt>Версия</dt>
                    <dd>v{metric.version}</dd>
                  </div>
                  <div>
                    <dt>Измерения</dt>
                    <dd>{dimensions || '—'}</dd>
                  </div>
                </dl>
                {metric.history.length > 0 && (
                  <details className="bi-metric__history">
                    <summary>История версий</summary>
                    <ul>
                      {metric.history.map((entry) => (
                        <li key={`${entry.version}-${entry.date}`}>
                          <strong>v{entry.version}</strong> · {entry.date} — {entry.note}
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
