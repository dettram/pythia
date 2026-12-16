/**
 * Дозагрузка истории возобновляемыми кусками.
 *
 * Кусок — диапазон дат [start, end): start включительно, end не входит
 * (у USGS дата endtime — начало суток, поэтому end как «начало дня» идеально
 * ложится на его семантику; Frankfurter и Carbon допускают перекрытие границы
 * безвредно — повторные значения заменяются через upsert).
 *
 * Куски идут назад от минимальной даты, уже лежащей в таблице: после каждого
 * зафиксированного куска минимум сдвигается вглубь, поэтому перезапущенный
 * процесс продолжает с того места, где остановился, а не с нуля.
 */

const DAY_MS = 86_400_000

/** Диапазон дат YYYY-MM-DD: start включительно, end не входит. */
export interface HistoryChunk {
  start: string
  end: string
}

function toUtcDateMs(value: string): number {
  return Date.parse(`${value.slice(0, 10)}T00:00:00Z`)
}

function toIsoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/**
 * Какой кусок грузить следующим: назад от минимальной даты таблицы до цели.
 * null — история уже долита до цели, дата битая или таблица пуста (пустую
 * таблицу закрывает полное окно планового сбора, а не дозагрузка).
 */
export function nextHistoryChunk(input: {
  /** Минимальная дата в таблице (день, дата-время — срезается до дня). */
  minDate: string | null
  /** Цель: дата, до которой досыпаем историю (включительно). */
  targetDate: string
  /** Размер куска в сутках. */
  chunkDays: number
}): HistoryChunk | null {
  const endMs = input.minDate == null ? Number.NaN : toUtcDateMs(input.minDate)
  const targetMs = toUtcDateMs(input.targetDate)
  if (!Number.isFinite(endMs) || !Number.isFinite(targetMs) || input.chunkDays <= 0) {
    return null
  }
  if (endMs <= targetMs) {
    return null
  }
  const startMs = Math.max(targetMs, endMs - input.chunkDays * DAY_MS)
  return { start: toIsoDay(startMs), end: toIsoDay(endMs) }
}

/** Пауза вежливости между запросами. */
export function pause(ms: number): Promise<void> {
  return new Promise((resolvePause) => setTimeout(resolvePause, ms))
}

/**
 * Доливает до chunksPerRun кусков истории за прогон. Минимум перечитывается из
 * базы до и после каждого куска: кусок, не сдвинувший минимум (хвостовой, где
 * осталось меньше куска до цели), завершает прогон — плановые прогоны не
 * тратят запросы на уже собранное. Отказ одного куска прекращает прогон:
 * зафиксированное остаётся, продолжение — со следующего запуска источника.
 */
export async function loadHistoryChunks(input: {
  /** Сколько кусков доливать за один прогон источника. */
  chunksPerRun: number
  /** Пауза между запросами, мс. */
  pauseMs: number
  /** Цель и размер куска — те же параметры, что у nextHistoryChunk. */
  targetDate: string
  chunkDays: number
  /** Минимальная дата в таблице — читается у источника. */
  minDate: () => string | null
  /** Загрузка и запись одного куска (с фиксацией). */
  loadChunk: (chunk: HistoryChunk) => Promise<void>
}): Promise<number> {
  let loaded = 0
  while (loaded < input.chunksPerRun) {
    const chunk = nextHistoryChunk({
      minDate: input.minDate(),
      targetDate: input.targetDate,
      chunkDays: input.chunkDays,
    })
    if (chunk === null) {
      break
    }
    const before = input.minDate()
    await input.loadChunk(chunk)
    loaded += 1
    if (loaded < input.chunksPerRun) {
      await pause(input.pauseMs)
    }
    const after = input.minDate()
    if (before !== null && after !== null && after >= before) {
      break
    }
  }
  return loaded
}
