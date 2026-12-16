import { dueSourceIds, isCollecting, startCollectionInBackground } from './run.js'

/** Тикер раз в минуту решает, какие источники созрели. */
const TICK_MS = 60_000

let timer: ReturnType<typeof setInterval> | null = null

/** Один тик: сбор занят — пропуск; есть созревшие — плановый сбор в фоне. */
export function tick(): void {
  if (isCollecting()) {
    console.log('[collector] тик пропущен: сбор уже идёт')
    return
  }
  const due = dueSourceIds()
  if (due.length === 0) {
    return
  }
  console.log(`[collector] тик: созрели ${due.join(', ')}`)
  startCollectionInBackground({ dueOnly: true })
}

/**
 * Запускает тикер планового сбора. Вызывается при старте сервера.
 * Время последнего запуска берётся из source_runs, поэтому после рестарта
 * процесса свежие источники не пересобираются зря.
 */
export function startCollectorCron(): void {
  if (timer != null) {
    return
  }
  timer = setInterval(() => {
    // Не пойманное исключение в тике убивает интервал навсегда (инцидент
    // 14.12.2026: сборы остановились на сутки, тикер молча умер). Любая
    // ошибка тика — в журнал, интервал живёт.
    try {
      tick()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.log(`[collector] тик упал, интервал жив: ${message}`)
    }
  }, TICK_MS)
  console.log('[collector] тикер запущен: раз в минуту, только созревшие источники')
}
