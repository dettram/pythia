import { isCollecting } from './collector/run.js'
import { getDb } from './db.js'

/**
 * Общий помощник корректной остановки: по SIGTERM и SIGINT сервис перестаёт
 * принимать запросы (server.stop()), core дожидается текущего сбора коллектора
 * (не дольше лимита), закрывается база, процесс выходит с кодом 0.
 * Повторный сигнал — выход немедленно.
 *
 * Тикер коллектора отдельного «стоп» не имеет: он живёт вместе с процессом,
 * поэтому во время ожидания подстраховываемся двойной проверкой покоя —
 * тик, успевший запустить новый сбор, не даст пройти проверку, и дождёмся уже
 * его (в пределах лимита).
 */

export interface ShutdownOptions {
  /** Имя сервиса для логов остановки. */
  name: string
  /** Прекратить приём запросов: ApolloServer.stop(). */
  stopServer?: () => Promise<void>
  /** Core: дождаться текущего сбора коллектора (лимит по времени). */
  waitForCollector?: boolean
  /** Закрыть SQLite — в процессах, которые открывали базу. */
  closeDb?: boolean
  /** Предел ожидания, мс; по умолчанию PYTHIA_SHUTDOWN_TIMEOUT_MS или 30 с. */
  timeoutMs?: number
  /** Инъекции для тестов: выход вместо process.exit. */
  exit?: (code: number) => void
  /** Инъекции для тестов: доступ к базе вместо getDb(). */
  openDb?: () => { close(): void }
  /** Инъекции для тестов: признак «сбор идёт» вместо isCollecting(). */
  isBusy?: () => boolean
  /** Инъекции для тестов: задержка вместо реального таймера. */
  delay?: (ms: number) => Promise<void>
  /** Окно игнорирования дубликата сигнала, мс; по умолчанию 2000. */
  duplicateSignalWindowMs?: number
}

/** Окно, в котором повторный сигнал считается дубликатом от инфраструктуры. */
export const DUPLICATE_SIGNAL_WINDOW_MS = 2000

/** Предел ожидания server.stop(): приём запросов прекращаем любой ценой за это время. */
export const STOP_SERVER_TIMEOUT_MS = 10_000

/** Лимит ожидания, если PYTHIA_SHUTDOWN_TIMEOUT_MS не задан или испорчен. */
export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 30_000

export function shutdownTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.PYTHIA_SHUTDOWN_TIMEOUT_MS)
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_SHUTDOWN_TIMEOUT_MS
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Дождаться, когда коллектор свободен: сбор не идёт и через короткую паузу
 * всё ещё не идёт (ловим сбор, который тикер запустил прямо во время остановки).
 * Возвращает false, если за отведённое время собрать тишины не удалось.
 */
export async function waitForCollectorIdle(
  timeoutMs: number,
  options: Pick<ShutdownOptions, 'isBusy' | 'delay'> = {},
): Promise<boolean> {
  const isBusy = options.isBusy ?? isCollecting
  const delay = options.delay ?? sleep
  const quietMs = 500
  const stepMs = 200
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (isBusy()) {
      await delay(stepMs)
      continue
    }
    await delay(quietMs)
    if (!isBusy()) {
      return true
    }
  }
  return !isBusy()
}

/**
 * Последовательность остановки без выхода: прекратить приём запросов,
 * дождаться сбора (если ждём), закрыть базу. Ошибка каждого шага не мешает
 * следующим — остановка доводится до конца и логируется.
 */
export async function runShutdownSequence(
  options: ShutdownOptions,
  signal: NodeJS.Signals,
): Promise<void> {
  const timeoutMs = options.timeoutMs ?? shutdownTimeoutMs()
  const deadline = Date.now() + timeoutMs
  const message = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)
  console.log(
    `[${options.name}] ${signal}: останавливаюсь (лимит ${Math.round(timeoutMs / 1000)} с)`,
  )

  if (options.stopServer) {
    // server.stop() — не вечный: встречалось зависание остановки Apollo, а сигнал
    // docker compose присылает парами — лимит возвращает управление последовательности.
    const stopTimeoutMs = Math.min(STOP_SERVER_TIMEOUT_MS, Math.max(timeoutMs, 0))
    try {
      await Promise.race([
        options.stopServer(),
        sleep(stopTimeoutMs).then(() => {
          throw new Error(`не завершился за ${stopTimeoutMs} мс — продолжаю остановку`)
        }),
      ])
      console.log(`[${options.name}] приём запросов прекращён`)
    } catch (error) {
      console.error(`[${options.name}] server.stop() не прошёл: ${message(error)}`)
    }
  }

  if (options.waitForCollector) {
    const idle = await waitForCollectorIdle(Math.max(deadline - Date.now(), 0), options)
    console.log(
      idle ? `[${options.name}] сбор завершён` : `[${options.name}] лимит ожидания сбора истёк`,
    )
  }

  if (options.closeDb) {
    const openDb = options.openDb ?? getDb
    try {
      openDb().close()
      console.log(`[${options.name}] база закрыта`)
    } catch (error) {
      console.error(`[${options.name}] закрытие базы не прошло: ${message(error)}`)
    }
  }
}

/**
 * Вешает обработчики SIGTERM и SIGINT. Первый сигнал запускает
 * последовательность остановки и выходит с кодом 0; повторный сигнал
 * после окна — выход немедленно. Дубликат в первые секунды игнорируется:
 * docker compose при stop присылает второй SIGTERM мгновенно, и без окна
 * остановка срывалась, не успев дождаться сбора и закрыть базу.
 */
export function installShutdown(options: ShutdownOptions): void {
  const exit = options.exit ?? ((code: number) => process.exit(code))
  const duplicateWindowMs = options.duplicateSignalWindowMs ?? DUPLICATE_SIGNAL_WINDOW_MS
  let inProgress = false
  let firstSignalAt = 0
  const handle = (signal: NodeJS.Signals): void => {
    const now = Date.now()
    if (inProgress) {
      if (now - firstSignalAt < duplicateWindowMs) {
        console.log(`[${options.name}] ${signal}: дубликат сигнала — продолжаю остановку`)
        return
      }
      console.log(`[${options.name}] ${signal}: повторный сигнал — выходим сразу`)
      exit(0)
      return
    }
    inProgress = true
    firstSignalAt = now
    void runShutdownSequence(options, signal)
      .catch((error: unknown) => {
        console.error(
          `[${options.name}] остановка не удалась: ${error instanceof Error ? error.message : String(error)}`,
        )
      })
      .finally(() => exit(0))
  }
  process.on('SIGTERM', () => handle('SIGTERM'))
  process.on('SIGINT', () => handle('SIGINT'))
}
