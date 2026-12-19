import { useQuery } from '@apollo/client/react'
import { useMemo } from 'react'
import type { SourceScreenProps } from '../nav'
import { MetricCard } from '../components/MetricCard'
import { OracleEmpty } from '../components/OracleEmpty'
import { OracleLoader } from '../components/OracleLoader'
import { describeError } from '../errors'
import type { OracleAnswer } from '../graphql/oracle'
import {
  ORACLE_METRIC_ANSWER_QUERY,
  ORACLE_SOURCE_INFO_QUERY,
  ORACLE_SOURCE_QUERY,
  cardLabel,
  exampleQuestions,
  metricFrame,
  navIdFromHash,
  serverSourceId,
  sourceFreshness,
  sourceMetrics,
  stashAskQuestion,
  type OracleCatalogEntityValues,
  type OracleCatalogMetric,
} from '../graphql/oracle-source'
import { sourceTitleLabel } from '../labels'
import './oracle-source.css'

/**
 * Общий экран источника по каталогу оракула: показатели источника выбираются
 * из `oracleCatalog`, карточка каждого показателя — ответ `oracleAnswer` с
 * рамкой по умолчанию из каталога. Под заголовком — честная свежесть из
 * запроса источников, ниже — панель «Спросить оракула» с примерами вопросов
 * из подписей показателей.
 */
export function OracleSourceScreen({ sourceId: sourceIdProp }: SourceScreenProps) {
  // Источник приходит пропсом из маршрута (App передаёт id активной вкладки):
  // hash оболочка обновляет после рендера, и чтение его здесь давало прошлый источник.
  const navId = sourceIdProp ?? navIdFromHash(window.location.hash)
  const sourceId = serverSourceId(navId)

  const catalog = useQuery(ORACLE_SOURCE_QUERY)
  const info = useQuery(ORACLE_SOURCE_INFO_QUERY)

  const entities: readonly OracleCatalogEntityValues[] =
    catalog.data?.oracleCatalog.entities ?? EMPTY_ENTITIES
  const metrics = useMemo(
    () => sourceMetrics(catalog.data?.oracleCatalog.metrics ?? [], sourceId),
    [catalog.data, sourceId],
  )
  const questions = useMemo(() => exampleQuestions(metrics, entities), [metrics, entities])

  const source = info.data?.sources.find((entry) => entry.id === sourceId) ?? null
  const freshness = sourceFreshness(source)
  const failure = catalog.error ? describeError(catalog.error) : null
  const infoFailure = info.error ? describeError(info.error) : null

  return (
    <section className="screen oracle-source" aria-labelledby="oracle-source-title">
      <header className="screen__header">
        <h2 className="screen__title" id="oracle-source-title">
          {sourceTitleLabel(navId)}
        </h2>
        <p className="screen__hint">
          {freshness ??
            (info.loading
              ? 'Загружаю свежесть источника…'
              : infoFailure != null
                ? 'Свежесть источника недоступна'
                : 'Сбор ещё не запускался')}
        </p>
      </header>

      {failure && (
        <div className="errorbox">
          <p className="state state--error" role="alert" title={failure.detail}>
            {failure.title}
          </p>
          <button type="button" className="btn btn--ghost" onClick={() => void catalog.refetch()}>
            Повторить
          </button>
        </div>
      )}
      {infoFailure && (
        <div className="errorbox">
          <p className="state state--error" role="alert" title={infoFailure.detail}>
            Свежесть источника не загрузилась: {infoFailure.title}
          </p>
          <button type="button" className="btn btn--ghost" onClick={() => void info.refetch()}>
            Повторить
          </button>
        </div>
      )}
      {catalog.loading && <OracleLoader />}

      {catalog.data != null && metrics.length === 0 && (
        <OracleEmpty
          title="Оракул пока не знает"
          hint="У этого источника пока нет показателей в каталоге."
        />
      )}

      {metrics.length > 0 && (
        <div
          className="cards"
          role="group"
          aria-label={`Показатели источника «${sourceTitleLabel(navId)}»`}
        >
          {metrics.map((metric) => (
            <MetricTile key={metric.id} metric={metric} entities={entities} />
          ))}
        </div>
      )}

      {questions.length > 0 && (
        <section className="panel" aria-labelledby="oracle-source-ask">
          <div className="panel__head">
            <h3 className="panel__title" id="oracle-source-ask">
              Спросить оракула
            </h3>
            <span className="panel__hint">вопрос откроется на экране «Спросить»</span>
          </div>
          <div className="chips">
            {questions.map((question) => (
              <a
                key={question}
                className="chip"
                href={`#ask?q=${encodeURIComponent(question)}`}
                onClick={() => stashAskQuestion(question)}
              >
                {question}
              </a>
            ))}
          </div>
        </section>
      )}
    </section>
  )
}

const EMPTY_ENTITIES: readonly OracleCatalogEntityValues[] = []

/** Карточка-этикетка одного показателя: ответ оракула по рамке каталога. */
function MetricTile({
  metric,
  entities,
}: {
  metric: OracleCatalogMetric
  entities: readonly OracleCatalogEntityValues[]
}) {
  const frame = useMemo(() => metricFrame(metric, entities), [metric, entities])
  const { error, data } = useQuery(ORACLE_METRIC_ANSWER_QUERY, {
    variables: { frame },
  })

  const answer = data?.oracleAnswer ?? null
  const failure = error ? describeError(error) : null

  return (
    <MetricCard
      label={cardLabel(metric.label)}
      value={tileValue(answer)}
      unit={tileUnit(answer)}
      note={tileNote(answer, failure)}
    />
  )
}

function tileValue(answer: OracleAnswer | null): string {
  if (answer != null && answer.status === 'ANSWER') {
    return answer.items?.[0]?.value ?? answer.value
  }
  return '—'
}

function tileUnit(answer: OracleAnswer | null): string | undefined {
  if (answer == null || answer.status !== 'ANSWER') {
    return undefined
  }
  return answer.items?.[0]?.unit ?? answer.unit ?? undefined
}

/** Примечание: вторая сущность, пояснение оракула или причина «не знает». */
function tileNote(
  answer: OracleAnswer | null,
  failure: { title: string } | null,
): string | undefined {
  if (failure != null) {
    return failure.title
  }
  if (answer == null) {
    return undefined
  }
  if (answer.status === 'UNKNOWN') {
    return answer.reason ?? 'данных нет'
  }
  const second = answer.items?.[1]
  if (second != null) {
    const value = [second.value, second.unit].filter((part) => part != null).join(' ')
    return [second.label, value].filter((part) => part.length > 0).join(' · ')
  }
  return briefDetail(answer.detail)
}

/** Короткое пояснение для карточки: часть о времени значения — «последнее наблюдение — 31 дек 2024». */
function briefDetail(detail: string): string | undefined {
  const clauses = detail.split(', ')
  const index = clauses.findIndex((clause) =>
    /^(последнее наблюдение|прогноз на|максимум|минимум|лучшее|среднее)/.test(clause),
  )
  const brief = (index >= 0 ? clauses.slice(index) : clauses.slice(0, 2)).join(', ').trim()
  if (brief.length === 0) {
    return undefined
  }
  // Не режем пояснение: примечание карточки переносится, полный текст виден.
  return brief
}
