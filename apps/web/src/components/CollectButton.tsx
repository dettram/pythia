import { useApolloClient, useMutation, useQuery } from '@apollo/client/react'
import { useEffect, useRef, useState } from 'react'
import { describeError, type DescribedError } from '../errors'
import { isOverloadWaiting } from '../graphql/retry'
import { COLLECT_NOW_MUTATION, COLLECTOR_STATE_QUERY, LIVE_CONTEXT } from '../graphql/queries'

type Phase = 'idle' | 'starting' | 'collecting' | 'done'

/** «Собрано» не показываем раньше этого срока после запуска: ответ опроса, ушедший на сервер ещё до запуска, может вернуться с прежним «не идёт». */
const START_GRACE_MS = 1500

/**
 * Кнопка «Собрать данные» в шапке. Без всплывающих окон: состояние показывает
 * сама кнопка («Запускаю…» → «Собираю…» → «Собрано»), статусы источников в это
 * время оживают на главном экране. Уведомление — только если запустить не удалось.
 * При заданном COLLECT_TOKEN мутация требует администраторский токен: пока
 * canCollect ложно, кнопка недоступна с подписью «Сбор запускает администратор».
 */
export function CollectButton() {
  const client = useApolloClient()
  const [collectNow] = useMutation(COLLECT_NOW_MUTATION)
  const [phase, setPhase] = useState<Phase>('idle')
  const [seenRunning, setSeenRunning] = useState(false)
  const [failure, setFailure] = useState<DescribedError | null>(null)
  const trustStopAt = useRef(0)

  // Опрос один на всё приложение: результат пишется в кэш, его читает герой главного экрана.
  // Интервал подбираем по последнему состоянию из кэша: идёт сбор — раз в секунду, иначе раз в 10.
  const cachedState = client.readQuery({ query: COLLECTOR_STATE_QUERY })?.collectorState
  const cachedRunning = cachedState?.running ?? false
  const { data, refetch } = useQuery(COLLECTOR_STATE_QUERY, {
    fetchPolicy: 'cache-and-network',
    pollInterval: cachedRunning ? 1000 : 10000,
    context: LIVE_CONTEXT,
    // Скрытая вкладка и ожидание Retry-After после перегрузки шлюза — опрос молчит.
    skipPollAttempt: () => document.hidden || isOverloadWaiting(),
  })
  const running = data?.collectorState.running ?? false
  // Право на сбор приходит из состояния коллектора (E2.2): при заданном
  // COLLECT_TOKEN кнопка недоступна — интерфейс токен нигде не хранит.
  // Пока ответа нет, считаем сбор доступным: так жила флот-сборка без токена.
  const canCollect = data?.collectorState.canCollect ?? cachedState?.canCollect ?? true

  // Пока вкладка скрыта опрос не ходит (skipPollAttempt); при возврате — обновляем сразу.
  useEffect(() => {
    const onVisibilityChange = () => {
      if (!document.hidden) {
        void refetch()
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [refetch])

  useEffect(() => {
    if (running) {
      setSeenRunning(true)
      setPhase('collecting')
      return
    }
    if (!seenRunning) {
      return
    }
    // Ответ опроса мог прийти до конца grace-срока (он ушёл на сервер ещё до
    // запуска): ждём trustStopAt таймером, иначе кнопка навсегда залипала бы в «Собираю…».
    let timer: ReturnType<typeof setTimeout> | null = null
    const settle = () => {
      if (Date.now() >= trustStopAt.current) {
        setSeenRunning(false)
        setPhase('done')
        return
      }
      timer = setTimeout(settle, Math.max(50, trustStopAt.current - Date.now() + 10))
    }
    settle()
    return () => {
      if (timer != null) {
        clearTimeout(timer)
      }
    }
  }, [running, seenRunning])

  // Если сбор не успел попасть в опрос — не виснем в «Запускаю…».
  useEffect(() => {
    if (phase !== 'starting') {
      return
    }
    const timer = setTimeout(
      () => setPhase((value) => (value === 'starting' ? 'done' : value)),
      8000,
    )
    return () => clearTimeout(timer)
  }, [phase])

  useEffect(() => {
    if (phase !== 'done') {
      return
    }
    void client.refetchQueries({ include: 'active' })
    const timer = setTimeout(() => setPhase('idle'), 2500)
    return () => clearTimeout(timer)
  }, [phase, client])

  useEffect(() => {
    if (!failure) {
      return
    }
    const timer = setTimeout(() => setFailure(null), 6000)
    return () => clearTimeout(timer)
  }, [failure])

  const busy = phase === 'starting' || phase === 'collecting'

  const handleClick = async () => {
    if (!canCollect) {
      return
    }
    setFailure(null)
    setPhase('starting')
    trustStopAt.current = Date.now() + START_GRACE_MS
    try {
      const result = await collectNow()
      const payload = result.data?.collectNow
      if (payload?.started === false && payload.message === 'Сбор уже идёт') {
        // Сбор уже шёл — считаем запуск состоявшимся и дадим опросу показать статус.
        setPhase('done')
        return
      }
      if (payload?.started !== true) {
        // Сервер отказал (например, включён токен или сбор недоступен): не пишем
        // в кэш ложное «running», а показываем причину и возвращаем кнопку.
        const state = await refetch()
        if (state.data?.collectorState.running === true) {
          return
        }
        trustStopAt.current = 0
        setPhase('idle')
        setFailure({
          title: payload?.message ?? 'Сбор не запущен',
          detail: payload?.message ?? 'Сервер не запустил сбор.',
        })
        return
      }
      // Мутация вернулась — сбор уже идёт. Записываем это в кэш сами, не дожидаясь
      // опроса: кнопка и точка теты в герое переключаются в один миг.
      client.writeQuery({
        query: COLLECTOR_STATE_QUERY,
        data: { collectorState: { running: true, canCollect } },
      })
    } catch (error) {
      trustStopAt.current = 0
      setPhase('idle')
      setFailure(describeError(error))
    }
  }

  return (
    <>
      <button
        className="btn btn--primary"
        type="button"
        onClick={handleClick}
        disabled={busy || !canCollect}
        title={canCollect ? undefined : 'Сбор запускает администратор'}
        aria-live="polite"
        aria-busy={busy}
      >
        {phase === 'done' ? <CheckIcon /> : busy ? <Spinner /> : <SparkIcon />}
        {!canCollect
          ? 'Сбор запускает администратор'
          : phase === 'done'
            ? 'Собрано'
            : phase === 'starting'
              ? 'Запускаю…'
              : phase === 'collecting'
                ? 'Собираю…'
                : 'Собрать данные'}
      </button>
      {failure && (
        <div className="toast toast--error" role="alert" title={failure.detail}>
          Не удалось запустить сбор: {failure.title}
        </div>
      )}
    </>
  )
}

function Spinner() {
  return <span className="spinner" aria-hidden="true" />
}

function CheckIcon() {
  return (
    <svg
      className="icon"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 8.5l3.2 3.2L13 5" />
    </svg>
  )
}

function SparkIcon() {
  return (
    <svg
      className="icon"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
      <path d="M13.7 1.8v2.6h-2.6" />
    </svg>
  )
}
