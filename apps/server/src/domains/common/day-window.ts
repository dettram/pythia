/**
 * Окно дневного ряда по UTC — общее для подграф, чтобы все ряды считали его
 * одинаково. Окно начинается с полуночи UTC старшего дня, а не «сейчас минус
 * N суток»: полной меткой старший день резался по часам текущего времени
 * (в 13:25 в него попадали только записи после 13:25) и первый день ряда
 * занижался — дефект от 08.12 в рядах землетрясений и энергии.
 */

export const DAY_MS = 86_400_000

/** Глубина ряда в днях: целое от 1 до maxDays; не задана или не число — fallback. */
export function clampDepth(days: number | null | undefined, fallback = 30, maxDays = 30): number {
  const value = Math.trunc(days ?? NaN)
  return Math.min(Math.max(Number.isFinite(value) ? value : fallback, 1), maxDays)
}

/** Список дней UTC от старшего дня окна до сегодняшнего: 'YYYY-MM-DD'. */
export function dayList(nowMs: number, depth: number): string[] {
  const out: string[] = []
  for (let offset = depth - 1; offset >= 0; offset -= 1) {
    out.push(new Date(nowMs - offset * DAY_MS).toISOString().slice(0, 10))
  }
  return out
}

/** Начало старшего дня окна — полночь UTC меткой ISO: 'YYYY-MM-DDT00:00:00.000Z'. */
export function dayWindowStart(nowMs: number, depth: number): string {
  return `${dayList(nowMs, depth)[0]}T00:00:00.000Z`
}
