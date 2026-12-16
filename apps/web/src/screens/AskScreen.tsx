import { useQuery } from '@apollo/client/react'
import { useEffect, useRef, useState } from 'react'
import {
  ASK_DEBOUNCE_MS,
  MIN_QUESTION_LENGTH,
  askSections,
  buildAskVariables,
  collectAskSections,
} from '../ask'
import { AnswerCard, type AnswerState } from '../components/AnswerCard'
import { OracleEmpty } from '../components/OracleEmpty'
import { OracleLoader } from '../components/OracleLoader'
import { DevQueries } from '../components/DevQueries'
import { SearchIcon } from '../components/Icons'
import { describeError } from '../errors'
import { ASK_ORACLE_QUERY } from '../graphql/queries'
import { ORACLE_ASK_QUERY } from '../graphql/oracle'
import { takeAskQuestion } from '../graphql/oracle-source'
import { parseHash } from '../nav'
import { SOURCE_COUNT_FORMS } from '../labels'
import { formatCount, numberFormat } from '../format'

const EXAMPLES = ['AI', 'Python', 'Минск', 'крипта']

/** Один вопрос — один ответ оракула и поиск по подстроке во всех источниках. */
export function AskScreen() {
  // Вопрос из адреса (#ask?q=…) подставляется один раз, при первом открытии.
  // Ленивый экран может смонтироваться после того, как оболочка перепишет
  // адрес в канонический «#ask», — тогда вопрос подсказывает хранилище сессии.
  const [input, setInput] = useState(
    () => parseHash(window.location.hash).params.get('q') ?? takeAskQuestion(),
  )
  const [question, setQuestion] = useState('')

  // Вопрос уходит через паузу после ввода и только от двух символов.
  useEffect(() => {
    const timer = setTimeout(() => {
      const trimmed = input.trim()
      setQuestion(trimmed.length >= MIN_QUESTION_LENGTH ? trimmed : '')
    }, ASK_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [input])

  const ready = question.length >= MIN_QUESTION_LENGTH
  const { loading, error, data } = useQuery(ASK_ORACLE_QUERY, {
    variables: buildAskVariables(askSections, question),
    skip: !ready,
  })

  // Вопрос живой речи уходит решателю на сервере: исход, «Понято», ответ и
  // варианты уточнения приходят одним запросом, карточка стоит над секциями
  // поиска и не мешает им.
  const asking = useQuery(ORACLE_ASK_QUERY, {
    variables: { question },
    skip: !ready,
  })

  // Время ответа, как его видит интерфейс: от отправки вопроса до прихода данных.
  const startedAt = useRef(0)
  const [elapsedMs, setElapsedMs] = useState<number | null>(null)
  useEffect(() => {
    startedAt.current = performance.now()
    setElapsedMs(null)
  }, [question])
  useEffect(() => {
    if (ready && !loading && data != null && elapsedMs == null) {
      setElapsedMs(Math.max(1, Math.round(performance.now() - startedAt.current)))
    }
  }, [ready, loading, data, elapsedMs])

  const failure = error ? describeError(error) : null
  const collected = data ? collectAskSections(askSections, data, question) : []
  const sections = collected.filter((entry) => entry.result.total > 0)
  // Сколько источников касается вопрос: секция реестра — один источник.
  const askedSources = askSections.length

  // Состояние карточки ответа отдельно от секций поиска; пустой вопрос —
  // карточки нет.
  let answerState: AnswerState = { kind: 'idle' }
  if (ready) {
    if (asking.error != null) {
      answerState = { kind: 'error', error: asking.error }
    } else if (asking.loading && asking.data == null) {
      answerState = { kind: 'loading' }
    } else if (asking.data != null) {
      answerState = { kind: 'asking', asking: asking.data.oracleAsk }
    }
  }

  // Пустое состояние поиска — когда карточки нет и секции пусты.
  const nothingFound = ready && data != null && sections.length === 0 && answerState.kind === 'idle'

  return (
    <section className="screen ask" aria-labelledby="ask-title">
      <header className="ask__header">
        <h2 className="screen__title" id="ask-title">
          Спросить оракула
        </h2>
        <p className="screen__hint">
          Много источников — один ответ: вопрос уходит во все источники одним GraphQL-запросом
        </p>
      </header>

      <label className="ask__field">
        <SearchIcon />
        <input
          className="ask__input"
          type="search"
          aria-label="Вопрос оракулу"
          placeholder="Спросите оракула…"
          value={input}
          onChange={(event) => setInput(event.target.value)}
        />
      </label>

      <p className="ask__facts">
        {ready && data != null && elapsedMs != null
          ? `Один запрос · ${formatCount(askedSources, SOURCE_COUNT_FORMS)} · ответ за ${numberFormat.format(elapsedMs)} мс`
          : `Один запрос · ${formatCount(askedSources, SOURCE_COUNT_FORMS)} · один ответ`}
      </p>

      {!ready && (
        <div className="ask__examples">
          <p className="ask__examples-hint">Например:</p>
          <div className="chips">
            {EXAMPLES.map((example) => (
              <button
                key={example}
                type="button"
                className="chip"
                onClick={() => setInput(example)}
              >
                {example}
              </button>
            ))}
          </div>
        </div>
      )}

      {failure && (
        <p className="state state--error" title={failure.detail}>
          {failure.title}
        </p>
      )}
      {ready && loading && !data && <OracleLoader />}

      <AnswerCard key={question} state={answerState} />

      {nothingFound && (
        <OracleEmpty
          title="Ничего не нашлось"
          hint="Сформулируйте вопрос иначе — оракул ищет по заголовкам, статьям, локациям, местам, энергии и валютам."
        />
      )}

      {sections.length > 0 && (
        <div className="ask__results">
          {sections.map(({ section, result }) => (
            <section key={section.id} className="panel panel--flush ask__panel">
              <div className="panel__head">
                <h3 className="panel__title" id={`ask-${section.id}`}>
                  {section.title}
                </h3>
                <span className="badge badge--accent">
                  {formatCount(result.total, ['совпадение', 'совпадения', 'совпадений'])}
                </span>
              </div>
              <ul className="rows" aria-labelledby={`ask-${section.id}`}>
                {result.rows.map((row) => (
                  <li key={row.key} className="row">
                    <a className="row__main" href={row.href}>
                      <span className="row__title">{row.title}</span>
                      <span className="row__meta">{row.meta}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <DevQueries />
    </section>
  )
}
