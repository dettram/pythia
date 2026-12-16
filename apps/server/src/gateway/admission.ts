import type { NextFunction, Request, Response } from 'express'
import { gatewayMaxInflight, gatewayOverloadedTotal, graphqlInFlight } from './metrics.js'

/**
 * Допуск запросов к GraphQL (backpressure, решение S2.3). Без предела очередь express
 * растёт бесконечно: rps стоит на месте, а p50/p99 растут линейно с числом клиентов
 * (A2: c50 p50 12,7 мс → c400 p50 112,6 мс). С пределом лишние запросы получают
 * немедленный честный отказ вместо длинного хвоста.
 *
 * GATEWAY_MAX_INFLIGHT — предел одновременных запросов, дошедших до Apollo
 * (после кэша и ограничителя), по умолчанию 256. Значение 0 выключает допуск.
 * Читается на каждый запрос, а не при старте модуля: так тесты и операции могут
 * менять порог без пересоздания процесса; некорректное значение (NaN) откатывается
 * к умолчанию, а не отбивает все запросы.
 */
const DEFAULT_MAX_INFLIGHT = 256

function configuredLimit(): number {
  const raw = process.env.GATEWAY_MAX_INFLIGHT
  if (raw == null || raw === '') {
    return DEFAULT_MAX_INFLIGHT
  }
  const value = Number(raw)
  return Number.isFinite(value) ? value : DEFAULT_MAX_INFLIGHT
}

let inFlight = 0
let overloadedTotal = 0

export interface AdmissionStats {
  max: number
  inFlight: number
  overloadedTotal: number
}

export function admissionStats(): AdmissionStats {
  return { max: configuredLimit(), inFlight, overloadedTotal }
}

export function admissionLimit(): number {
  return configuredLimit()
}

export function admissionInFlight(): number {
  return inFlight
}

/**
 * Пропускает запрос, если одновременных меньше предела; сверх предела — 503 с
 * Retry-After: 1 и GraphQL-ошибкой extensions.code = 'OVERLOADED'.
 */
export function admissionControl(_req: Request, res: Response, next: NextFunction): void {
  const max = configuredLimit()
  gatewayMaxInflight.set(max)
  if (max > 0 && inFlight >= max) {
    overloadedTotal += 1
    gatewayOverloadedTotal.inc()
    res.setHeader('Retry-After', '1')
    res.status(503).json({
      errors: [
        {
          message:
            'Шлюз перегружен: слишком много одновременных запросов. Повторите через секунду.',
          extensions: { code: 'OVERLOADED' },
        },
      ],
    })
    return
  }
  inFlight += 1
  graphqlInFlight.inc()
  let released = false
  const release = (): void => {
    if (released) {
      return
    }
    released = true
    inFlight -= 1
    graphqlInFlight.dec()
  }
  // finish — нормальное завершение ответа, close — в том числе обрыв клиента;
  // событие close приходит и после finish, флаг страхует от двойного списания.
  res.once('finish', release)
  res.once('close', release)
  next()
}
