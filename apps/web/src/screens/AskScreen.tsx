import { useQuery } from '@apollo/client/react'
import { useCallback, useEffect, useRef, useState } from 'react'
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
import {
  ORACLE_ASK_QUERY,
  ORACLE_EXAMPLES_QUERY,
  frameToInput,
  type OracleAsking,
  type OracleFrame,
  type OracleFrameInput,
} from '../graphql/oracle'
import { takeAskQuestion } from '../graphql/oracle-source'
import { parseHash } from '../nav'
import { askHash, decodeAskFrame } from '../share'
import { SOURCE_COUNT_FORMS } from '../labels'
import { formatCount, numberFormat } from '../format'

const FOLLOW_UPS = ['а за месяц?', 'а вчера?', 'а в среднем?']

/** Пустая основа карточки, когда ответ считается сразу по рамке из адреса. */
const FRAMED_ASKING: OracleAsking = {
  outcome: 'NONE',
  understood: [],
  answer: null,
  reason: null,
  known: [],
  alternatives: [],
  frame: null,
}

/** Один вопрос — один ответ оракула и поиск по подстроке во всех источниках. */
export function AskScreen() {
  // Вопрос из адреса (#ask?q=…) подставляется один раз, при первом открытии.
  // Ленивый экран может смонтироваться после того, как оболочка перепишет
  // адрес в канонический «#ask», — тогда вопрос подсказывает хранилище сессии.
  const [input, setInput] = useState(() => {
    const fromHash = parseHash(window.location.hash).params.get('q')
    // Отложенный вопрос из экрана источника забираем всегда — иначе он
    // всплывёт позже в пустом поле «Спросить» вместо ссылки с q.
    const stashed = takeAskQuestion()
    return fromHash ?? stashed
  })
  const [question, setQuestion] = useState('')
  // Выбранный чип уточнения: его рамка едет в адресе (#ask?q=…&frame=…) и
  // переживает перезагрузку — ответ считается сразу, без повтора уточнения.
  const [urlFrame] = useState<OracleFrameInput | null>(() =>
    decodeAskFrame(parseHash(window.location.hash).params.get('frame')),
  )
  const [pickedFrame, setPickedFrameState] = useState<OracleFrameInput | null>(urlFrame)
  // Ref повторяет состояние для эффектов, которые не должны перезапускаться
  // при смене выбранной рамки (уточнение исходного вопроса её не затирает).
  const pickedFrameRef = useRef<OracleFrameInput | null>(pickedFrame)
  const setPickedFrame = useCallback((frame: OracleFrameInput | null) => {
    pickedFrameRef.current = frame
    setPickedFrameState(frame)
  }, [])
  const [pickedReady, setPickedReady] = useState(false)
  const answerFocusRef = useRef(false)
  // Последняя понятая рамка и та, что была прошлой на момент отправки вопроса.
  // Ref не вызывает повторный запрос, когда ответ пришёл.
  const lastFrameRef = useRef<OracleFrame | null>(null)
  const askedPreviousRef = useRef<OracleFrame | null>(null)

  // Вопрос уходит через паузу после ввода и только от двух символов.
  useEffect(() => {
    const timer = setTimeout(() => {
      const trimmed = input.trim()
      if (trimmed.length >= MIN_QUESTION_LENGTH) {
        askedPreviousRef.current = lastFrameRef.current
        if (pickedFrameRef.current == null) {
          setPickedReady(false)
        }
        setQuestion(trimmed)
      } else {
        lastFrameRef.current = null
        askedPreviousRef.current = null
        setPickedReady(false)
        setQuestion('')
      }
    }, ASK_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [input])

  // Адрес можно переслать: #ask?q=…&frame=… открывает тот же вопрос, карточку
  // и выбранный вариант уточнения.
  useEffect(() => {
    const target = askHash(input, pickedFrame)
    if (window.location.hash !== target) {
      window.history.replaceState(null, '', target)
    }
  }, [input, pickedFrame])

  const ready = question.length >= MIN_QUESTION_LENGTH
  const { loading, error, data, refetch } = useQuery(ASK_ORACLE_QUERY, {
    variables: buildAskVariables(askSections, question),
    skip: !ready,
  })

  const previousFrame = askedPreviousRef.current
  // Рамка из адреса: ответ oracleAnswer(frame) идёт сразу, без oracleAsk —
  // медленный или упавший решатель не должен блокировать готовый ответ.
  const framedFromUrl = urlFrame != null && pickedFrame === urlFrame
  const awaitingNewQuestion = urlFrame != null && input.trim() !== question
  // Пока после рамки из адреса ждём новый вопрос (пауза ввода), старую
  // карточку не прячем — она сменится загрузкой, когда вопрос обновится.
  const framedState = framedFromUrl || (urlFrame != null && awaitingNewQuestion)
  // Вопрос живой речи уходит решателю на сервере: исход, «Понято», ответ и
  // варианты уточнения приходят одним запросом, карточка стоит над секциями
  // поиска и не мешает им. Прошлая рамка позволяет чистые follow-up вопросы.
  const asking = useQuery(ORACLE_ASK_QUERY, {
    variables: {
      question,
      previousFrame: previousFrame == null ? null : frameToInput(previousFrame),
    },
    skip: !ready || framedFromUrl || awaitingNewQuestion,
  })

  const examples = useQuery(ORACLE_EXAMPLES_QUERY)
  const exampleGroups = examples.data?.oracleCatalog.examples ?? []

  // Ответ стал рамкой для следующего follow-up; отказ/уточнение её сбрасывают.
  // Выбранная рамка (чип или адрес) важнее уточнения исходного вопроса.
  useEffect(() => {
    if (asking.loading || asking.data == null || pickedFrameRef.current != null) {
      return
    }
    const result = asking.data.oracleAsk
    lastFrameRef.current = result.outcome === 'ANSWER' && result.frame != null ? result.frame : null
  }, [asking.loading, asking.data])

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
    if (framedState) {
      answerState = { kind: 'asking', asking: FRAMED_ASKING }
    } else if (asking.error != null) {
      answerState = { kind: 'error', error: asking.error }
    } else if (asking.loading && asking.data == null) {
      answerState = { kind: 'loading' }
    } else if (asking.data != null) {
      answerState = { kind: 'asking', asking: asking.data.oracleAsk }
    }
  }

  const answerReady =
    asking.data?.oracleAsk.outcome === 'ANSWER' && asking.data.oracleAsk.frame != null
  // После клика по чипу follow-up нажатая кнопка исчезает — фокус на карточку ответа.
  useEffect(() => {
    if (answerReady && answerFocusRef.current) {
      answerFocusRef.current = false
      document.getElementById('ask-answer')?.focus()
    }
  }, [answerReady, question])
  // Пустое состояние поиска — когда карточки нет и секции пусты.
  const asked = asking.data?.oracleAsk ?? null
  // Карточка есть только у ответа с числом, уточнения и отказа; NONE и ANSWER
  // без значения карточки не дают — тогда пустой поиск не должен оставлять экран пустым.
  const hasAnswerCard =
    framedState ||
    (asked != null &&
      ((asked.outcome === 'ANSWER' && asked.answer != null) ||
        asked.outcome === 'CLARIFY' ||
        asked.outcome === 'REFUSE'))
  const nothingFound =
    ready && data != null && sections.length === 0 && !hasAnswerCard && !asking.loading

  const pickExample = (text: string): void => {
    setPickedFrame(null)
    setInput(text)
  }

  return (
    <section className="screen ask" aria-labelledby="ask-title">
      <header className="ask__header">
        <h1 className="screen__title" id="ask-title">
          Спросить оракула
        </h1>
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
          maxLength={1000}
          value={input}
          onChange={(event) => {
            setPickedFrame(null)
            setInput(event.target.value)
          }}
        />
      </label>

      <p className="ask__facts">
        {ready && data != null && elapsedMs != null
          ? `Один запрос · ${formatCount(askedSources, SOURCE_COUNT_FORMS)} · ответ за ${numberFormat.format(elapsedMs)} мс`
          : `Один запрос · ${formatCount(askedSources, SOURCE_COUNT_FORMS)} · один ответ`}
      </p>

      {!ready && exampleGroups.length > 0 && (
        <section className="panel ask__abilities" aria-labelledby="ask-abilities-title">
          <div className="panel__head">
            <h3 className="panel__title" id="ask-abilities-title">
              Что я умею
            </h3>
            <span className="panel__hint">число · период · источник — или честное «не знаю»</span>
          </div>
          <div className="ask__ability-groups">
            {exampleGroups.map((group) => (
              <div key={group.title} className="ask__ability-group">
                <p className="ask__ability-title">{group.title}</p>
                <div className="chips">
                  {group.questions.map((example) => (
                    <button
                      key={example}
                      type="button"
                      className="chip"
                      onClick={() => pickExample(example)}
                    >
                      {example}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {failure && (
        <div className="errorbox">
          <p className="state state--error" role="alert" title={failure.detail}>
            {failure.title}
          </p>
          <button type="button" className="btn btn--ghost" onClick={() => void refetch()}>
            Повторить
          </button>
        </div>
      )}
      {ready && loading && !data && <OracleLoader />}

      <AnswerCard
        key={question}
        state={answerState}
        question={question}
        initialFrame={pickedFrame}
        onRetry={() => void asking.refetch()}
        onFramePicked={(frame) => {
          lastFrameRef.current = frame
          setPickedFrame(frame)
        }}
        onPickedAnswer={() => setPickedReady(true)}
      />

      {ready && !asking.loading && (answerReady || pickedReady) && (
        <div className="ask__followups">
          <p className="ask__followups-hint">Можно уточнить:</p>
          <div className="chips">
            {FOLLOW_UPS.map((text) => (
              <button
                key={text}
                type="button"
                className="chip"
                onClick={() => {
                  answerFocusRef.current = true
                  setPickedFrame(null)
                  setInput(text)
                }}
              >
                {text}
              </button>
            ))}
          </div>
        </div>
      )}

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
