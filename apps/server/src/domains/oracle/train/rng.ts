/**
 * Детерминированный генератор случайных чисел (mulberry32): одинаковые
 * зерно и размер корпуса дают одинаковый корпус вопросов ([[04 — Тренировка
 * и постоянная проверка]] хранилища Femida).
 */

export type Rng = () => number

/** Новый поток случайных чисел от зерна; числа в [0, 1). */
export function mulberry32(seed: number): Rng {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Целое в [min, max] включительно. */
export function pickInt(rng: Rng, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1))
}

/** Случайный элемент массива. */
export function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)] as T
}

/** Событие с вероятностью p. */
export function chance(rng: Rng, p: number): boolean {
  return rng() < p
}

/** Перемешивание Фишера—Йетса по зерну (исходный массив не меняется). */
export function shuffle<T>(rng: Rng, items: readonly T[]): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const a = out[i] as T
    const b = out[j] as T
    out[i] = b
    out[j] = a
  }
  return out
}

/** Несколько разных элементов (или сколько есть). */
export function pickMany<T>(rng: Rng, items: readonly T[], count: number): T[] {
  return shuffle(rng, items).slice(0, Math.max(1, count))
}
