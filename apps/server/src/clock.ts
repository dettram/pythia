/**
 * Часы процесса. Обычно это системное время; в замерах на замороженном
 * снимке (калибровка, ADR-018) момент фиксируется переменной
 * PYTHIA_FROZEN_NOW_MS — тогда «сейчас/сегодня» и числа сертификата не
 * зависят от дня повтора.
 */

function frozenMs(): number | null {
  const raw = process.env.PYTHIA_FROZEN_NOW_MS
  if (raw == null || raw.length === 0) {
    return null
  }
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : null
}

/** Текущий момент в миллисекундах (или замороженный момент замера). */
export function nowMs(): number {
  return frozenMs() ?? Date.now()
}

/** Текущая дата (или замороженный момент замера) для календарных периодов. */
export function nowDate(): Date {
  return new Date(nowMs())
}
