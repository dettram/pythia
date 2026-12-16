import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  installShutdown,
  runShutdownSequence,
  shutdownTimeoutMs,
  waitForCollectorIdle,
  type ShutdownOptions,
} from './shutdown.js'

/** Мгновенная «задержка» для тестов — без реальных таймеров. */
const nowait = (): Promise<void> => Promise.resolve()

function baseOptions(overrides: Partial<ShutdownOptions> = {}): ShutdownOptions {
  return { name: 'test', delay: nowait, ...overrides }
}

describe('shutdownTimeoutMs', () => {
  it('по умолчанию — 30 секунд', () => {
    expect(shutdownTimeoutMs({})).toBe(DEFAULT_SHUTDOWN_TIMEOUT_MS)
  })

  it('читает PYTHIA_SHUTDOWN_TIMEOUT_MS, испорченное значение — к умолчанию', () => {
    expect(shutdownTimeoutMs({ PYTHIA_SHUTDOWN_TIMEOUT_MS: '5000' })).toBe(5000)
    expect(shutdownTimeoutMs({ PYTHIA_SHUTDOWN_TIMEOUT_MS: 'abc' })).toBe(
      DEFAULT_SHUTDOWN_TIMEOUT_MS,
    )
    expect(shutdownTimeoutMs({ PYTHIA_SHUTDOWN_TIMEOUT_MS: '-1' })).toBe(
      DEFAULT_SHUTDOWN_TIMEOUT_MS,
    )
  })
})

describe('waitForCollectorIdle', () => {
  it('свободный коллектор — сразу истина (двойная проверка покоя)', async () => {
    const busy = false
    const result = await waitForCollectorIdle(1000, { isBusy: () => busy, delay: nowait })
    expect(result).toBe(true)
  })

  it('дождавшись конца сбора, возвращает истину', async () => {
    let busy = true
    const result = await waitForCollectorIdle(1000, {
      isBusy: () => busy,
      delay: async () => {
        busy = false
      },
    })
    expect(result).toBe(true)
  })

  it('тик, запустивший сбор в паузу проверки, продлевает ожидание', async () => {
    // Первая проверка — покой; тик запускает сбор; вторая — занятость; затем сбор кончился.
    const states = [false, true, false, false]
    const result = await waitForCollectorIdle(1000, {
      isBusy: () => states.shift() ?? false,
      delay: nowait,
    })
    expect(result).toBe(true)
  })

  it('вечно занятый коллектор — ложь по истечении лимита', async () => {
    const result = await waitForCollectorIdle(0, { isBusy: () => true, delay: nowait })
    expect(result).toBe(false)
  })
})

describe('runShutdownSequence', () => {
  it('шаги по порядку: stopServer → сбор → база', async () => {
    const order: string[] = []
    let busy = true
    const options = baseOptions({
      stopServer: async () => {
        order.push('stopServer')
      },
      waitForCollector: true,
      closeDb: true,
      openDb: () => ({
        close: () => {
          order.push('closeDb')
        },
      }),
      isBusy: () => {
        order.push('isBusy')
        return busy
      },
    })
    // Первая проверка занятости — busy, «задержка» снимает сбор, вторая — покой.
    const firstDelay = vi.fn(async () => {
      busy = false
    })
    await runShutdownSequence({ ...options, delay: firstDelay }, 'SIGTERM')
    expect(order[0]).toBe('stopServer')
    expect(order).toContain('closeDb')
    expect(order.indexOf('stopServer')).toBeLessThan(order.indexOf('closeDb'))
  })

  it('без waitForCollector и closeDb шагов нет', async () => {
    const openDb = vi.fn(() => ({ close: () => undefined }))
    const stopServer = vi.fn(async () => undefined)
    await runShutdownSequence(baseOptions({ stopServer, openDb, delay: nowait }), 'SIGINT')
    expect(stopServer).toHaveBeenCalledTimes(1)
    expect(openDb).not.toHaveBeenCalled()
  })

  it('лимит ожидания сбора не мешает закрыть базу и не бросает', async () => {
    const closed: string[] = []
    await expect(
      runShutdownSequence(
        baseOptions({
          waitForCollector: true,
          closeDb: true,
          timeoutMs: 0,
          isBusy: () => true,
          openDb: () => ({
            close: () => {
              closed.push('db')
            },
          }),
        }),
        'SIGTERM',
      ),
    ).resolves.toBeUndefined()
    expect(closed).toEqual(['db'])
  })

  it('ошибка server.stop() не останавливает последовательность', async () => {
    const openDb = vi.fn(() => ({ close: () => undefined }))
    await expect(
      runShutdownSequence(
        baseOptions({
          stopServer: async () => {
            throw new Error('уже остановлен')
          },
          closeDb: true,
          openDb,
          delay: nowait,
        }),
        'SIGTERM',
      ),
    ).resolves.toBeUndefined()
    expect(openDb).toHaveBeenCalledTimes(1)
  })

  it('зависший server.stop() отпускается лимитом шага, база закрывается', async () => {
    const openDb = vi.fn(() => ({ close: () => undefined }))
    const pending = new Promise<void>(() => undefined)
    await expect(
      runShutdownSequence(
        baseOptions({
          stopServer: () => pending,
          closeDb: true,
          openDb,
          timeoutMs: 30, // лимит шага stopServer = min(10s, 30 мс)
          delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        }),
        'SIGTERM',
      ),
    ).resolves.toBeUndefined()
    expect(openDb).toHaveBeenCalledTimes(1)
  })
})

describe('installShutdown', () => {
  /** Свежий шпион process.on в каждом тесте: обработчики пишутся в карту, не в процесс. */
  function captureSignals() {
    const registered = new Map<string, () => void>()
    const spy = vi.spyOn(process, 'on').mockImplementation(((
      event: string,
      handler: () => void,
    ) => {
      registered.set(event, handler)
      return process
    }) as typeof process.on)
    return { registered, spy }
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('первый сигнал ведёт последовательность до выхода с кодом 0', async () => {
    const { registered } = captureSignals()
    const exit = vi.fn()
    const openDb = vi.fn(() => ({ close: () => undefined }))
    installShutdown(baseOptions({ closeDb: true, openDb, exit, delay: nowait }))
    expect(registered.has('SIGTERM')).toBe(true)
    expect(registered.has('SIGINT')).toBe(true)

    registered.get('SIGTERM')?.()
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0))
    expect(openDb).toHaveBeenCalledTimes(1)
  })

  it('дубликат сигнала в первые секунды игнорируется — остановка продолжается', () => {
    const { registered } = captureSignals()
    const exit = vi.fn()
    // Медленный server.stop(): docker-дубликат SIGTERM не должен сорвать остановку.
    const slow = new Promise<void>((resolve) => setTimeout(resolve, 200))
    installShutdown(baseOptions({ stopServer: () => slow, exit, duplicateSignalWindowMs: 10_000 }))
    registered.get('SIGTERM')?.()
    registered.get('SIGTERM')?.()
    expect(exit).not.toHaveBeenCalled()
  })

  it('повторный сигнал после окна — немедленный выход', () => {
    const { registered } = captureSignals()
    const exit = vi.fn()
    // Остановка зависает на медленном server.stop() — второй сигнал не должен её ждать.
    const slow = new Promise<void>((resolve) => setTimeout(resolve, 200))
    installShutdown(baseOptions({ stopServer: () => slow, exit, duplicateSignalWindowMs: 0 }))
    registered.get('SIGTERM')?.()
    registered.get('SIGINT')?.()
    expect(exit).toHaveBeenCalledTimes(1)
  })
})
