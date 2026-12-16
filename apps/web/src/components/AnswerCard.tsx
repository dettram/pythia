import { useLazyQuery } from '@apollo/client/react'
import { useState } from 'react'
import { describeError } from '../errors'
import {
  ORACLE_ANSWER_QUERY,
  frameToInput,
  knownLine,
  understoodAfterChip,
  understoodLine,
  type OracleAlternative,
  type OracleAnswer,
  type OracleAsking,
} from '../graphql/oracle'
import { OracleLoader } from './OracleLoader'
import './answer.css'

/**
 * Карточка ответа движка вопрос-ответ на «Спросить». Состояния по исходу
 * `oracleAsk`: ответ (значение или список сущностей), уточнение (причина и
 * чипы вариантов), честный отказ («Оракул пока не знает»), тишина без
 * карточки. Клик по чипу считает ответ по готовой рамке (`oracleAnswer`),
 * не трогая решатель; отказ по рамке чипа оставляет варианты — можно
 * выбрать другой. Ответ доступен скринридеру через role="status".
 */
export type AnswerState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error'; error: unknown }
  | { kind: 'asking'; asking: OracleAsking }

export function AnswerCard({ state }: { state: AnswerState }) {
  if (state.kind === 'idle') {
    return null
  }
  if (state.kind === 'loading') {
    return (
      <section className="answer" role="status">
        <OracleLoader />
      </section>
    )
  }
  if (state.kind === 'error') {
    const failure = describeError(state.error)
    return (
      <section className="answer" role="status">
        <p className="answer__label">Ответ</p>
        <p className="answer__value answer__value--empty">{failure.title}</p>
        <p className="answer__detail" title={failure.detail}>
          Оракул не смог собрать ответ — попробуйте ещё раз.
        </p>
      </section>
    )
  }
  return <AskingCard asking={state.asking} />
}

/** Какой вид карточки показывать. */
type AskingView =
  | { kind: 'answer'; answer: OracleAnswer }
  | { kind: 'clarify'; reason: string | null }
  | { kind: 'refuse'; reason: string | null; known: string[] }

/** Карточка по итогу вопроса: чипы уточнения и пересчёт живут внутри неё. */
function AskingCard({ asking }: { asking: OracleAsking }) {
  const [understood, setUnderstood] = useState(asking.understood)
  const [pickAnswer, pickState] = useLazyQuery(ORACLE_ANSWER_QUERY)

  const picked = pickState.data?.oracleAnswer ?? null
  // Ответ по рамке чипа есть — варианты своё дело сделали, ряд убирается.
  // Если рамка кончилась отказом, чипы остаются: можно выбрать другой вариант.
  const chips = asking.alternatives
  const showChips = chips.length > 0 && picked?.status !== 'ANSWER'

  const choose = (alternative: OracleAlternative) => {
    setUnderstood((current) => understoodAfterChip(current, alternative.axis, alternative.label))
    void pickAnswer({ variables: { frame: frameToInput(alternative.frame) } })
  }

  if (pickState.loading && picked == null) {
    return (
      <section className="answer" role="status">
        <OracleLoader />
      </section>
    )
  }
  if (pickState.error != null) {
    const failure = describeError(pickState.error)
    return (
      <section className="answer" role="status">
        <p className="answer__label">Ответ</p>
        <p className="answer__value answer__value--empty">{failure.title}</p>
        <p className="answer__detail" title={failure.detail}>
          Оракул не смог собрать ответ — попробуйте ещё раз.
        </p>
      </section>
    )
  }

  const view: AskingView | null = askView(asking, picked)
  if (view == null) {
    return null
  }

  const understoodText = understood.length > 0 ? `Понято: ${understoodLine(understood)}` : null

  if (view.kind === 'refuse') {
    return (
      <>
        <section className="answer" role="status">
          <p className="answer__value answer__value--empty">Оракул пока не знает</p>
          {view.reason != null && <p className="answer__detail">{view.reason}</p>}
          {view.known.length > 0 && <p className="answer__known">Знает: {knownLine(view.known)}</p>}
        </section>
        {showChips && <ChipsRow chips={chips} onChoose={choose} />}
      </>
    )
  }

  const card =
    view.kind === 'clarify' ? (
      <section className="answer" role="status">
        {understoodText != null && <p className="answer__understood">{understoodText}</p>}
        <p className="answer__label">Уточните</p>
        {view.reason != null && <p className="answer__detail">{view.reason}</p>}
      </section>
    ) : (
      <AnswerSection answer={view.answer} understoodText={understoodText} />
    )

  return (
    <>
      {card}
      {showChips && <ChipsRow chips={chips} onChoose={choose} />}
    </>
  )
}

/** Вид карточки по исходу и, если чип уже выбран, по ответу его рамки. */
function askView(asking: OracleAsking, picked: OracleAnswer | null): AskingView | null {
  if (picked != null) {
    return picked.status === 'ANSWER'
      ? { kind: 'answer', answer: picked }
      : { kind: 'refuse', reason: picked.reason, known: [] }
  }
  if (asking.outcome === 'ANSWER' && asking.answer != null) {
    return { kind: 'answer', answer: asking.answer }
  }
  if (asking.outcome === 'CLARIFY') {
    return { kind: 'clarify', reason: asking.reason }
  }
  if (asking.outcome === 'REFUSE') {
    return { kind: 'refuse', reason: asking.reason, known: asking.known }
  }
  // ANSWER без ответа и NONE — карточки нет.
  return null
}

/** Карточка ответа: этикетка капсом, значение с единицей или список сущностей. */
function AnswerSection({
  answer,
  understoodText,
}: {
  answer: OracleAnswer
  understoodText: string | null
}) {
  const items = answer.items ?? []
  return (
    <section className="answer" role="status">
      {understoodText != null && <p className="answer__understood">{understoodText}</p>}
      <p className="answer__label">{answer.label}</p>
      {items.length > 0 ? (
        <ul className="answer__items">
          {items.map((item, index) => (
            <li key={`${item.label}-${index}`} className="answer__item">
              <span className="answer__item-label">{item.label}</span>
              <span className="answer__item-value">
                {item.value}
                {item.unit != null && <span className="answer__item-unit">{item.unit}</span>}
              </span>
              {item.detail != null && (
                <span className="answer__item-detail" title={item.detail}>
                  {item.detail}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="answer__value">
          {answer.value}
          {answer.unit != null && <span className="answer__unit"> {answer.unit}</span>}
        </p>
      )}
      <p className="answer__detail">{answer.detail}</p>
      <p className="answer__meta">{answer.meta}</p>
      <a className="answer__link" href={answer.href}>
        Показать данные
      </a>
    </section>
  )
}

/** Чипы вариантов уточнения под карточкой. */
function ChipsRow({
  chips,
  onChoose,
}: {
  chips: readonly OracleAlternative[]
  onChoose: (alternative: OracleAlternative) => void
}) {
  return (
    <div className="answer__chips">
      <p className="answer__chips-hint">Варианты:</p>
      <div className="chips">
        {chips.map((alternative, index) => (
          <button
            key={`${alternative.axis}-${index}`}
            type="button"
            className="chip"
            onClick={() => onChoose(alternative)}
          >
            {alternative.label}
          </button>
        ))}
      </div>
    </div>
  )
}
