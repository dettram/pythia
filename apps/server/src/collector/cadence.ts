/**
 * Частота сборов: чистая логика «кто созрел» и «какое окно собирать».
 * Без базы и сети — тикер (cron.ts) и оркестратор (run.ts) её применяют.
 */

/** Частота одного источника: интервал между запусками в миллисекундах. */
export interface SourceCadence {
  sourceId: string
  intervalMs: number
}

/**
 * Необязательное окно сбора для модуля источника: плановый прогон сужает
 * диапазон, чтобы частые запуски не перекачивали годы. Полное окно —
 * когда параметров нет (кнопка «Собрать данные», пустая таблица, давний запуск).
 */
export interface CollectOptions {
  /** Собирать с даты включительно — для источников с историей от startDate. */
  startDate?: string
  /** Скользящее окно в сутках назад от сегодня — для ленты, землетрясений, углеродоёмкости. */
  days?: number
}

/** Решение одного тика: сбор занят, делать нечего или собирать перечисленных. */
export type TickPlan =
  | { action: 'skip'; reason: 'collecting' }
  | { action: 'idle' }
  | { action: 'collect'; due: SourceCadence[] }

/**
 * Созрел ли источник: с окончания его последнего запуска (любого статуса)
 * прошло не меньше интервала; запусков не было — созрел сразу.
 */
export function isDue(lastRunEndMs: number | null, intervalMs: number, nowMs: number): boolean {
  if (lastRunEndMs == null) {
    return true
  }
  return nowMs - lastRunEndMs >= intervalMs
}

/** Созревшие источники в порядке списка — порядок сборов остаётся постоянным. */
export function selectDue(
  cadences: readonly SourceCadence[],
  lastRunEndMs: Record<string, number | null>,
  nowMs: number,
): SourceCadence[] {
  return cadences.filter((cadence) =>
    isDue(lastRunEndMs[cadence.sourceId] ?? null, cadence.intervalMs, nowMs),
  )
}

/** Один тик: пока какой-нибудь сбор идёт — пропуск; иначе — список созревших. */
export function planTick(input: {
  collecting: boolean
  cadences: readonly SourceCadence[]
  lastRunEndMs: Record<string, number | null>
  nowMs: number
}): TickPlan {
  if (input.collecting) {
    return { action: 'skip', reason: 'collecting' }
  }
  const due = selectDue(input.cadences, input.lastRunEndMs, input.nowMs)
  return due.length === 0 ? { action: 'idle' } : { action: 'collect', due }
}

/** Полное окно вместо свежего: последний запуск старше недели. */
export const FULL_WINDOW_AFTER_MS = 7 * 86_400_000

export type WindowMode = 'full' | 'fresh'

/**
 * Окно планового сбора: пустая таблица или давний запуск — вся история,
 * иначе — свежий хвост, чтобы частые прогоны не перекачивали годы.
 */
export function pickWindowMode(input: {
  tableEmpty: boolean
  lastRunEndMs: number | null
  nowMs: number
  fullWindowAfterMs?: number
}): WindowMode {
  if (input.tableEmpty || input.lastRunEndMs == null) {
    return 'full'
  }
  const ageMs = input.nowMs - input.lastRunEndMs
  return ageMs > (input.fullWindowAfterMs ?? FULL_WINDOW_AFTER_MS) ? 'full' : 'fresh'
}

/** Флаг командной строки «только созревшие»: --due. */
export function parseDueFlag(argv: readonly string[]): boolean {
  return argv.includes('--due')
}
