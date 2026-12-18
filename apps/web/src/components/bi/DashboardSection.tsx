import { useApolloClient, useMutation, useQuery } from '@apollo/client/react'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  ACTION_OPTIONS,
  PERIOD_OPTIONS,
  WIDGET_KIND_OPTIONS,
  WIDGET_SIZE_OPTIONS,
  biErrorMessage,
  buildDrillInput,
  dashboardToInput,
  draftFromDashboard,
  emptyDraft,
  filterChipLabel,
  filterKey,
  findDimension,
  findMetric,
  isDraftDirty,
  makeWidget,
  mergeQuery,
  metricOptionLabel,
  periodForOption,
  removeFilter,
  upsertFilter,
  type DashboardDraft,
  type PeriodOption,
} from '../../bi'
import { describeError } from '../../errors'
import { csvBlob, exportFileName, saveBlob } from '../../export'
import {
  BI_CREATE_DASHBOARD_MUTATION,
  BI_DASHBOARDS_QUERY,
  BI_DELETE_DASHBOARD_MUTATION,
  BI_QUERY_QUERY,
  BI_UPDATE_DASHBOARD_MUTATION,
  type BiAction,
  type BiCatalog,
  type BiDashboard,
  type BiDimensionInfo,
  type BiWidget,
  type BiWidgetKind,
  type BiWidgetSize,
} from '../../graphql/bi'
import { OracleEmpty } from '../OracleEmpty'
import { OracleLoader } from '../OracleLoader'
import { DrillDialog, type DrillRequest } from './DrillDialog'
import { PulsePanel } from './PulsePanel'
import { WidgetCard } from './WidgetCard'

export interface DashboardSectionProps {
  catalog: BiCatalog | null
  catalogLoading: boolean
  catalogError: unknown
  onRetryCatalog: () => void
  canEdit: boolean
}

/**
 * Раздел «Дашборд»: список дашбордов и черновик, пульс показателей,
 * глобальные период и фильтры, сетка виджетов и конструктор «Добавить
 * виджет». Дашборд хранит только ссылки на семантические запросы и
 * раскладку — формулы живут в реестре показателей.
 */
export function DashboardSection({
  catalog,
  catalogLoading,
  catalogError,
  onRetryCatalog,
  canEdit,
}: DashboardSectionProps) {
  const dashboardsQuery = useQuery(BI_DASHBOARDS_QUERY)
  const client = useApolloClient()
  const [createDashboard] = useMutation(BI_CREATE_DASHBOARD_MUTATION)
  const [updateDashboard] = useMutation(BI_UPDATE_DASHBOARD_MUTATION)
  const [deleteDashboard] = useMutation(BI_DELETE_DASHBOARD_MUTATION)

  const dashboards = dashboardsQuery.data?.biDashboards ?? []
  const [draft, setDraft] = useState<DashboardDraft | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null)
  const [periodOption, setPeriodOption] = useState<PeriodOption>('default')
  const [compare, setCompare] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [filterDimId, setFilterDimId] = useState('')
  const [filterValue, setFilterValue] = useState('')
  const [metricId, setMetricId] = useState('')
  const [dimensionId, setDimensionId] = useState('')
  const [action, setAction] = useState<BiAction>('VALUE')
  const [kind, setKind] = useState<BiWidgetKind>('KPI')
  const [size, setSize] = useState<BiWidgetSize>('HALF')
  const [drill, setDrill] = useState<DrillRequest | null>(null)
  const localSeq = useRef(0)

  const periodOverride = useMemo(() => periodForOption(periodOption), [periodOption])
  const saved =
    draft != null && draft.id != null ? (dashboards.find((d) => d.id === draft.id) ?? null) : null
  const dirty = draft != null && isDraftDirty(draft, saved)

  // Первый загруженный дашборд становится активным; черновик не перетирается.
  useEffect(() => {
    if (draft != null || dashboardsQuery.data == null) {
      return
    }
    const first = dashboardsQuery.data.biDashboards[0]
    if (first != null) {
      setDraft(draftFromDashboard(first))
    }
  }, [dashboardsQuery.data, draft])

  const updateDraft = (patch: Partial<DashboardDraft>) => {
    setDraft((current) => (current == null ? current : { ...current, ...patch }))
  }

  const startNew = () => {
    if (
      draft != null &&
      dirty &&
      !window.confirm('Несохранённые изменения будут потеряны. Создать новый дашборд?')
    ) {
      return
    }
    setSaveError(null)
    setDraft(emptyDraft())
  }

  const selectDashboard = (id: string) => {
    if (draft == null || id === (draft.id ?? '')) {
      return
    }
    const target = dashboards.find((entry) => entry.id === id)
    if (target == null) {
      return
    }
    if (
      dirty &&
      !window.confirm('Несохранённые изменения будут потеряны. Перейти к другому дашборду?')
    ) {
      return
    }
    setSaveError(null)
    setDraft(draftFromDashboard(target))
  }

  const saveDraft = async () => {
    if (draft == null) {
      return
    }
    if (draft.title.trim().length === 0) {
      setSaveError('Укажите название дашборда.')
      return
    }
    setSaveError(null)
    setBusy('save')
    try {
      const input = dashboardToInput(draft)
      let result: BiDashboard | null
      if (draft.id == null) {
        const response = await createDashboard({ variables: { input } })
        result = response.data?.biCreateDashboard ?? null
      } else {
        const response = await updateDashboard({ variables: { id: draft.id, input } })
        result = response.data?.biUpdateDashboard ?? null
      }
      if (result == null) {
        setSaveError('Не удалось сохранить дашборд. Попробуйте ещё раз.')
        return
      }
      await dashboardsQuery.refetch().catch(() => undefined)
      setDraft(draftFromDashboard(result))
    } catch (err) {
      setSaveError(biErrorMessage(err, 'Не удалось сохранить дашборд. Попробуйте ещё раз.'))
    } finally {
      setBusy(null)
    }
  }

  const deleteDraft = async () => {
    if (draft == null || draft.id == null) {
      return
    }
    const title = saved?.title ?? draft.title
    if (!window.confirm(`Удалить дашборд «${title}»? Это действие нельзя отменить.`)) {
      return
    }
    setSaveError(null)
    setBusy('delete')
    try {
      await deleteDashboard({ variables: { id: draft.id } })
      const refetched = await dashboardsQuery.refetch()
      const remaining = refetched.data?.biDashboards ?? []
      const next = remaining[0]
      setDraft(next != null ? draftFromDashboard(next) : null)
    } catch (err) {
      setSaveError(biErrorMessage(err, 'Не удалось удалить дашборд. Попробуйте ещё раз.'))
    } finally {
      setBusy(null)
    }
  }

  const exportCsv = async () => {
    if (draft == null || catalog == null) {
      return
    }
    setExporting(true)
    try {
      const rows: string[][] = []
      for (const widget of draft.widgets) {
        const metric = findMetric(catalog, widget.query.metric)
        const input = mergeQuery(widget.query, {
          period: periodOverride,
          globalFilters: draft.filters,
          metric,
        })
        const { data } = await client.query({ query: BI_QUERY_QUERY, variables: { input } })
        const answer = data?.biQuery
        if (answer == null || answer.status === 'UNKNOWN') {
          rows.push([widget.title, '', '', '', answer?.reason ?? 'нет данных'])
          continue
        }
        if (widget.kind === 'KPI') {
          rows.push([widget.title, '', answer.value ?? '', answer.unit ?? '', answer.detail])
          continue
        }
        for (const item of answer.items) {
          rows.push([widget.title, item.label, item.value, '', ''])
        }
      }
      saveBlob(
        csvBlob(['Виджет', 'Разрез', 'Значение', 'Единица', 'Комментарий'], rows),
        exportFileName('bi-dashboard', 'csv'),
      )
    } catch (err) {
      setSaveError(biErrorMessage(err, 'Не удалось выгрузить дашборд.'))
    } finally {
      setExporting(false)
    }
  }

  // ---------- Глобальные фильтры дашборда ----------

  const activeDim =
    catalog?.dimensions.find((dimension) => dimension.id === filterDimId) ??
    catalog?.dimensions[0] ??
    null
  const activeDimId = activeDim?.id ?? ''
  const activeValue =
    activeDim?.values.find((entry) => entry.value === filterValue)?.value ??
    activeDim?.values[0]?.value ??
    ''

  const addFilter = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (draft == null || activeDim == null || activeValue.length === 0) {
      return
    }
    updateDraft({
      filters: upsertFilter(draft.filters, {
        dimension: activeDim.id,
        values: [activeValue],
      }),
    })
  }

  const removeDraftFilter = (dimension: string) => {
    if (draft == null) {
      return
    }
    updateDraft({ filters: removeFilter(draft.filters, dimension) })
  }

  // ---------- Конструктор виджета ----------

  const activeMetric =
    catalog?.metrics.find((metric) => metric.id === metricId) ?? catalog?.metrics[0] ?? null
  const selectedDimId =
    activeMetric != null && activeMetric.dimensions.includes(dimensionId) ? dimensionId : ''
  const dimensionInfo = selectedDimId.length > 0 ? findDimension(catalog, selectedDimId) : null
  const metricDimensions: BiDimensionInfo[] =
    activeMetric == null
      ? []
      : activeMetric.dimensions
          .map((id) => findDimension(catalog, id))
          .filter((entry): entry is BiDimensionInfo => entry != null)

  const addWidget = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (draft == null || activeMetric == null) {
      return
    }
    localSeq.current += 1
    const widget = makeWidget(
      activeMetric,
      dimensionInfo,
      action,
      kind,
      size,
      `local-${localSeq.current}`,
    )
    setDraft({ ...draft, widgets: [...draft.widgets, widget] })
  }

  const removeWidget = (id: string) => {
    if (draft == null) {
      return
    }
    setDraft({ ...draft, widgets: draft.widgets.filter((widget) => widget.id !== id) })
  }

  // ---------- Drill-down ----------

  const openDrill = (widget: BiWidget, clickedLabel: string | null) => {
    if (draft == null) {
      return
    }
    const metric = findMetric(catalog, widget.query.metric)
    const dimension = findDimension(catalog, widget.query.groupBy)
    const plan = buildDrillInput(widget.query, {
      period: periodOverride,
      globalFilters: draft.filters,
      metric,
      dimension,
      clickedLabel,
    })
    setDrill({
      title: widget.title,
      metric: widget.query.metric,
      input: plan.input,
      narrowed: plan.narrowed,
      clickedLabel,
    })
  }

  const closeDrill = useCallback(() => setDrill(null), [])

  const catalogFailure =
    catalogError != null && catalog == null ? describeError(catalogError) : null
  const draftIdMissing =
    draft != null && draft.id != null && !dashboards.some((entry) => entry.id === draft.id)

  return (
    <section className="bi-block" aria-labelledby="bi-dash-title">
      <div className="bi-block__head">
        <h3 className="panel__title" id="bi-dash-title">
          Дашборд
        </h3>
        {dirty && <span className="bi-dirty">Есть несохранённые изменения</span>}
      </div>

      {dashboardsQuery.loading && dashboardsQuery.data == null && (
        <OracleLoader text="Загружаю дашборды…" />
      )}
      {dashboardsQuery.error != null && dashboardsQuery.data == null && (
        <div className="bi-errorbox">
          <p className="state state--error" title={describeError(dashboardsQuery.error).detail}>
            {describeError(dashboardsQuery.error).title}
          </p>
          <button
            type="button"
            className="btn btn--ghost bi-btn-sm"
            onClick={() => void dashboardsQuery.refetch()}
          >
            Повторить
          </button>
        </div>
      )}

      {!canEdit && draft != null && (
        <p className="bi-note">Роль «Наблюдатель»: дашборды доступны только для просмотра.</p>
      )}

      {dashboardsQuery.data != null && draft == null && (
        <>
          <OracleEmpty
            title="Дашбордов пока нет"
            hint={
              canEdit
                ? 'Создайте первый дашборд и добавьте виджеты из показателей реестра.'
                : 'Дашборды ещё не собраны — их создаёт владелец или аналитик.'
            }
          />
          {canEdit && (
            <div className="bi-actions bi-actions--center">
              <button type="button" className="btn" onClick={startNew}>
                Создать дашборд
              </button>
            </div>
          )}
        </>
      )}

      {draft != null && (
        <>
          <div className="bi-dashbar">
            <label className="bi-control">
              <span>Дашборд</span>
              <select
                className="bi-input"
                value={draft.id ?? ''}
                onChange={(event) => selectDashboard(event.target.value)}
                disabled={busy != null}
              >
                {draft.id == null && <option value="">Новый дашборд (не сохранён)</option>}
                {draftIdMissing && draft.id != null && (
                  <option value={draft.id}>{draft.title || 'Без названия'}</option>
                )}
                {dashboards.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.title}
                  </option>
                ))}
              </select>
            </label>

            {canEdit ? (
              <>
                <label className="bi-control bi-control--grow">
                  <span>Название</span>
                  <input
                    className="bi-input"
                    type="text"
                    value={draft.title}
                    placeholder="Название дашборда"
                    onChange={(event) => updateDraft({ title: event.target.value })}
                  />
                </label>
                <label className="bi-control bi-control--grow">
                  <span>Описание</span>
                  <input
                    className="bi-input"
                    type="text"
                    value={draft.description}
                    placeholder="Необязательно"
                    onChange={(event) => updateDraft({ description: event.target.value })}
                  />
                </label>
              </>
            ) : (
              draft.description.trim().length > 0 && (
                <p className="bi-note bi-note--inline">{draft.description}</p>
              )
            )}

            {canEdit && (
              <div className="bi-actions bi-dashbar__actions">
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={startNew}
                  disabled={busy != null}
                >
                  Новый дашборд
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void saveDraft()}
                  disabled={busy != null || !dirty || draft.title.trim().length === 0}
                >
                  {busy === 'save' ? 'Сохраняю…' : 'Сохранить'}
                </button>
                {draft.id != null && (
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => void deleteDraft()}
                    disabled={busy != null}
                  >
                    {busy === 'delete' ? 'Удаляю…' : 'Удалить'}
                  </button>
                )}
              </div>
            )}
          </div>

          {saveError != null && (
            <p className="bi-error" role="alert">
              {saveError}
            </p>
          )}
        </>
      )}

      <div className="bi-toolbar">
        <label className="bi-control">
          <span>Период</span>
          <select
            className="bi-input"
            value={periodOption}
            onChange={(event) => setPeriodOption(event.target.value as PeriodOption)}
          >
            {PERIOD_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="bi-control bi-control--check">
          <input
            type="checkbox"
            checked={compare}
            onChange={(event) => setCompare(event.target.checked)}
          />
          <span>Сравнить с прошлым периодом</span>
        </label>
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => void exportCsv()}
          disabled={exporting || draft == null || draft.widgets.length === 0}
        >
          {exporting ? 'Готовлю…' : 'Экспорт CSV'}
        </button>
      </div>

      {catalogLoading && catalog == null && <OracleLoader text="Загружаю каталог…" />}
      {catalogFailure != null && (
        <div className="bi-errorbox">
          <p className="state state--error" title={catalogFailure.detail}>
            {catalogFailure.title}
          </p>
          <button type="button" className="btn btn--ghost bi-btn-sm" onClick={onRetryCatalog}>
            Повторить
          </button>
        </div>
      )}

      {draft != null && (
        <>
          <div className="bi-filters">
            <div className="bi-filters__head">
              <span className="panel__hint">Фильтры дашборда</span>
              <span className="bi-hint">
                применяются к виджетам; пульс показывает общую картину за период
              </span>
            </div>
            <div className="bi-filterchips">
              {draft.filters.length === 0 ? (
                <span className="bi-hint">Фильтров нет — данные по всем значениям измерений.</span>
              ) : (
                draft.filters.map((filter) => {
                  const label = filterChipLabel(filter, catalog)
                  return canEdit ? (
                    <span key={filterKey(filter)} className="bi-filterchip">
                      {label}
                      <button
                        type="button"
                        className="bi-filterchip__x"
                        aria-label={`Убрать фильтр «${label}»`}
                        onClick={() => removeDraftFilter(filter.dimension)}
                      >
                        ×
                      </button>
                    </span>
                  ) : (
                    <span key={filterKey(filter)} className="bi-filterchip">
                      {label}
                    </span>
                  )
                })
              )}
            </div>

            {canEdit && catalog != null && catalog.dimensions.length > 0 && (
              <form className="bi-filterform" onSubmit={addFilter}>
                <label className="bi-control">
                  <span>Измерение</span>
                  <select
                    className="bi-input"
                    value={activeDimId}
                    onChange={(event) => {
                      setFilterDimId(event.target.value)
                      setFilterValue('')
                    }}
                  >
                    {catalog.dimensions.map((dimension) => (
                      <option key={dimension.id} value={dimension.id}>
                        {dimension.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="bi-control">
                  <span>Значение</span>
                  <select
                    className="bi-input"
                    value={activeValue}
                    onChange={(event) => setFilterValue(event.target.value)}
                    disabled={activeDim == null || activeDim.values.length === 0}
                  >
                    {(activeDim?.values ?? []).map((entry) => (
                      <option key={entry.value} value={entry.value}>
                        {entry.label}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="submit"
                  className="btn btn--ghost"
                  disabled={activeDim == null || activeValue.length === 0}
                >
                  Добавить
                </button>
              </form>
            )}
          </div>

          <PulsePanel period={periodOverride} />

          {draft.widgets.length === 0 ? (
            <p className="panel__note bi-empty-note">
              Виджетов пока нет
              {canEdit ? ' — добавьте первый из показателей реестра ниже.' : '.'}
            </p>
          ) : (
            <div className="bi-grid">
              {draft.widgets.map((widget) => (
                <WidgetCard
                  key={widget.id}
                  widget={widget}
                  metric={findMetric(catalog, widget.query.metric)}
                  catalog={catalog}
                  periodOverride={periodOverride}
                  globalFilters={draft.filters}
                  canEdit={canEdit}
                  compare={compare}
                  onRemove={() => removeWidget(widget.id)}
                  onDrill={(clickedLabel) => openDrill(widget, clickedLabel)}
                />
              ))}
            </div>
          )}

          {canEdit && catalog != null && catalog.metrics.length > 0 && (
            <form className="bi-builder" onSubmit={addWidget} aria-labelledby="bi-builder-title">
              <h4 className="panel__title" id="bi-builder-title">
                Добавить виджет
              </h4>
              <div className="bi-builder__grid">
                <label className="bi-control">
                  <span>Показатель</span>
                  <select
                    className="bi-input"
                    value={activeMetric?.id ?? ''}
                    onChange={(event) => {
                      setMetricId(event.target.value)
                      setDimensionId('')
                    }}
                  >
                    {catalog.metrics.map((metric) => (
                      <option key={metric.id} value={metric.id}>
                        {metricOptionLabel(metric)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="bi-control">
                  <span>Разрез</span>
                  <select
                    className="bi-input"
                    value={selectedDimId}
                    onChange={(event) => setDimensionId(event.target.value)}
                  >
                    <option value="">Без разреза</option>
                    {metricDimensions.map((dimension) => (
                      <option key={dimension.id} value={dimension.id}>
                        {dimension.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="bi-control">
                  <span>Действие</span>
                  <select
                    className="bi-input"
                    value={action}
                    onChange={(event) => setAction(event.target.value as BiAction)}
                  >
                    {ACTION_OPTIONS.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="bi-control">
                  <span>Вид</span>
                  <select
                    className="bi-input"
                    value={kind}
                    onChange={(event) => setKind(event.target.value as BiWidgetKind)}
                  >
                    {WIDGET_KIND_OPTIONS.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="bi-control">
                  <span>Размер</span>
                  <select
                    className="bi-input"
                    value={size}
                    onChange={(event) => setSize(event.target.value as BiWidgetSize)}
                  >
                    {WIDGET_SIZE_OPTIONS.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="submit" className="btn" disabled={activeMetric == null}>
                  Добавить
                </button>
              </div>
            </form>
          )}
        </>
      )}

      {drill != null && <DrillDialog request={drill} onClose={closeDrill} />}
    </section>
  )
}
