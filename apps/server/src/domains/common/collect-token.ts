/**
 * Кто запускает сбор (защита E2). Переменная COLLECT_TOKEN: когда задана,
 * мутация collectNow принимается только с заголовком x-collect-token,
 * равным значению переменной. Проверка живёт на шлюзе (gateway/security.ts):
 * до подграфы клиентские заголовки не доходят, поэтому здесь — общие
 * константы и правило «разрешён ли сбор», которыми пользуются оба процесса.
 */

import { createHash, timingSafeEqual } from 'node:crypto'

/** Заголовок запроса с администраторским токеном. */
export const COLLECT_TOKEN_HEADER = 'x-collect-token'

/** Отказ мутации collectNow без верного токена. */
export const COLLECT_FORBIDDEN_MESSAGE = 'Сбор запускается только администратором'

/** Значение токена из окружения; пустая и незаданная переменная означают «токена нет». */
function configuredToken(): string {
  return (process.env.COLLECT_TOKEN ?? '').trim()
}

/** Задан ли администраторский токен: пока токена нет, сбор открыт всем. */
export function collectTokenRequired(): boolean {
  return configuredToken() !== ''
}

/**
 * Сравнение постоянное по времени: обе строки сначала сворачиваются в SHA-256,
 * поэтому по времени ответа не видна ни длина, ни совпавшая часть токена.
 */
function sameToken(provided: string, expected: string): boolean {
  const digest = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest()
  return timingSafeEqual(digest(provided), digest(expected))
}

/**
 * Разрешён ли сбор этому запросу: токен не требуется — разрешён всем;
 * требуется — только запросу, передавшему верное значение заголовком.
 */
export function collectAllowed(providedToken: string | null | undefined): boolean {
  if (!collectTokenRequired()) {
    return true
  }
  return providedToken != null && sameToken(providedToken, configuredToken())
}
