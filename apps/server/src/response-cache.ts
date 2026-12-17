import { createHash } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'

import { cacheHitsTotal, cacheStaleTotal } from './gateway/metrics.js'
import { clientBypassAllowed } from './gateway/security.js'
import { recordCacheHitTrace } from './gateway/tracing.js'

interface CacheEntry {
  body: string
  expiresAt: number
}

interface CacheablePayload {
  query?: unknown
  operationName?: unknown
  variables?: unknown
}

const RESPONSE_TTL_MS = Number(process.env.RESPONSE_CACHE_TTL_MS ?? 30_000)
const MAX_ENTRIES = 500
const SWEEP_INTERVAL_MS = 60_000
// Stale-while-revalidate (решение S2.4): на границе срока отдаём просроченный ответ
// сразу и тянем свежий в фоне. Просроченное живёт ещё один TTL (grace), дальше —
// полное остывание, как без SWR: гарантия конечной свежести и предохранитель памяти.
const STALE_GRACE_MS = RESPONSE_TTL_MS

const cache = new Map<string, CacheEntry>()
// Ключи, по которым фоновая перезаливка уже идёт (без дублирующих fetch на каждый опрос).
const revalidating = new Set<string>()
let hits = 0
let staleHits = 0
let revalidations = 0
let revalidationFailures = 0

export function cacheHits(): number {
  return hits
}

export function cacheStaleHits(): number {
  return staleHits
}

export function cacheRevalidations(): { started: number; failed: number } {
  return { started: revalidations, failed: revalidationFailures }
}

/** Размер кэша — для наблюдения и тестов. */
export function cacheSize(): number {
  return cache.size
}

/** Полная очистка кэша (тесты и обслуживание). */
export function clearResponseCache(): void {
  cache.clear()
  revalidating.clear()
  hits = 0
  staleHits = 0
  revalidations = 0
  revalidationFailures = 0
}

function isCacheableQuery(query: unknown): boolean {
  return typeof query === 'string' && !/\b(mutation|subscription)\b/.test(query)
}

/**
 * Запросы BI и любые запросы с токеном (Authorization / X-BI-Token) мимо
 * кэша шлюза: ответ зависит от пользователя, роли и RLS/CLS-политик, а
 * состояние входа меняется после входа/выхода. Свой кэш BI учитывает роль и
 * рабочее пространство; шлюз такие ответы между пользователями не делит.
 */
function bypassCache(req: Request, payload: CacheablePayload): boolean {
  const authorization = req.get('authorization') ?? req.get('x-bi-token')
  if (authorization != null && authorization.trim().length > 0) {
    return true
  }
  return typeof payload.query === 'string' && /\bbi[A-Z]\w*/.test(payload.query)
}

/**
 * Есть ли GraphQL-ошибки в ответе: смотрим верхнеуровневое поле errors, а не подстроку
 * в теле — иначе ключ данных, буквально названный «errors», выглядит ошибкой.
 */
function hasGraphqlErrors(bodyString: string, body: unknown): boolean {
  let parsed: unknown = body
  if (typeof parsed !== 'object' || parsed === null) {
    try {
      parsed = JSON.parse(bodyString)
    } catch {
      // Не-JSON тело — прежняя эвристика по подстроке.
      return /"errors"\s*:/.test(bodyString)
    }
  }
  const errors = (parsed as { errors?: unknown } | null)?.errors
  return Array.isArray(errors) && errors.length > 0
}

/** Ключ кэша: запрос + operationName + переменные (документ с двумя операциями — два ключа). */
export function computeCacheKey(payload: CacheablePayload): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        query: payload.query,
        operationName: payload.operationName ?? '',
        variables: payload.variables ?? {},
      }),
    )
    .digest('hex')
}

/**
 * Куда бить фоновой перезаливкой: в собственный HTTP-вход. Явный RESPONSE_CACHE_ORIGIN
 * имеет приоритет (пустая строка — выключить перезаливку, для тестов), иначе —
 * 127.0.0.1 на своём порту из GATEWAY_PORT. Host клиента сознательно не используется:
 * подделанный Host превратил бы перезаливку в POST на сторонний адрес.
 */
function revalidationOrigin(): string | null {
  const explicit = process.env.RESPONSE_CACHE_ORIGIN
  if (explicit != null) {
    return explicit === '' ? null : explicit
  }
  const port = Number(process.env.GATEWAY_PORT ?? 4000)
  return Number.isFinite(port) ? `http://127.0.0.1:${port}` : null
}

/**
 * Фоновая перезаливка просроченного ключа: POST того же запроса к себе с
 * x-cache-revalidate — кэш пропустит его мимо отдачи из кэша и обновит запись на ответе.
 * Ошибка перезаливки (шлюз занят, подграфы недоступны) не мешает stale-ответу: запись
 * остаётся, следующее обращение попробует снова.
 */
function revalidateInBackground(key: string, payload: CacheablePayload): void {
  const origin = revalidationOrigin()
  if (origin == null || revalidating.has(key)) {
    return
  }
  revalidating.add(key)
  revalidations += 1
  void fetch(`${origin}/graphql`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-cache-revalidate': '1' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
  })
    .then((response) => {
      if (!response.ok) {
        revalidationFailures += 1
      }
    })
    .catch(() => {
      revalidationFailures += 1
    })
    .finally(() => {
      revalidating.delete(key)
    })
}

/** Убирает остывшие записи (TTL + grace на stale); Map хранит ключи по давности использования. */
function sweepExpired(): void {
  const now = Date.now()
  for (const [key, entry] of cache) {
    if (entry.expiresAt + STALE_GRACE_MS <= now) {
      cache.delete(key)
    }
  }
}

const sweepTimer = setInterval(sweepExpired, SWEEP_INTERVAL_MS)
// Таймер не должен держать процесс живым (важно для тестов и CLI).
sweepTimer.unref()

/**
 * Простой кэш ответов HTTP-уровня: ключ — (запрос + operationName + переменные),
 * только для query-операций. Заголовок X-Cache: HIT|STALE|MISS|REVALIDATED|NONE|BYPASS
 * виден в браузере и бенчмарках (NONE — не кэширован: ошибки, не-200; REVALIDATED —
 * фоновая перезаливка). Обход — заголовком X-Bypass-Cache (для замеров «холодного»
 * пути, и только вне production — clientBypassAllowed). На границе срока — stale-while-revalidate: просроченный ответ отдаётся сразу
 * с X-Cache: STALE, свежий тянется в фоне. Запросы без JSON-тела (GET /graphql?query=…)
 * проходят мимо кэша, а не падают.
 */
export function graphqlResponseCache(req: Request, res: Response, next: NextFunction): void {
  const startedAt = performance.now()
  if (RESPONSE_TTL_MS <= 0 || (clientBypassAllowed() && req.get('x-bypass-cache'))) {
    res.setHeader('X-Cache', 'BYPASS')
    next()
    return
  }
  const payload = req.body as CacheablePayload | undefined
  if (!payload || !isCacheableQuery(payload.query)) {
    next()
    return
  }
  if (bypassCache(req, payload)) {
    res.setHeader('X-Cache', 'BYPASS')
    next()
    return
  }

  const key = computeCacheKey(payload)
  // x-cache-revalidate — внутренний заголовок фоновой перезаливки: не отдавать из кэша,
  // но обновить запись на ответе. Внешний запрос с ним получит то же, что обычный MISS.
  const forceFresh = req.get('x-cache-revalidate') != null

  if (!forceFresh) {
    const hit = cache.get(key)
    if (hit != null) {
      const now = Date.now()
      if (hit.expiresAt > now) {
        hits += 1
        cacheHitsTotal.inc()
        // LRU: попадание освежает давность использования.
        cache.delete(key)
        cache.set(key, hit)
        res.locals.cacheHit = true
        // Ответ из кэша не доходит до Apollo — трейс кэш-попадания пишем здесь.
        recordCacheHitTrace(
          typeof payload.operationName === 'string' ? payload.operationName : 'anonymous',
          performance.now() - startedAt,
        )
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.setHeader('X-Cache', 'HIT')
        res.send(hit.body)
        return
      }
      // Граница срока: просроченное отдаём сразу, свежее тянем в фоне. Дольше grace
      // не отдаём вовсе — остывшая запись идёт холодным путём (свежесть ограничена
      // удвоенным TTL даже без срабатывания фоновой уборки).
      if (now < hit.expiresAt + STALE_GRACE_MS) {
        staleHits += 1
        cacheStaleTotal.inc()
        cache.delete(key)
        cache.set(key, hit)
        res.locals.cacheHit = true
        recordCacheHitTrace(
          typeof payload.operationName === 'string' ? payload.operationName : 'anonymous',
          performance.now() - startedAt,
        )
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.setHeader('X-Cache', 'STALE')
        revalidateInBackground(key, payload)
        res.send(hit.body)
        return
      }
    }
  }

  const originalSend = res.send.bind(res)
  res.send = (body: unknown) => {
    const bodyString = typeof body === 'string' ? body : JSON.stringify(body)
    if (res.statusCode === 200 && !hasGraphqlErrors(bodyString, body)) {
      // MISS/REVALIDATED — только когда ответ реально заполнил кэш (повтор даст HIT).
      cache.set(key, { body: bodyString, expiresAt: Date.now() + RESPONSE_TTL_MS })
      if (cache.size > MAX_ENTRIES) {
        // Вытеснение по давности использования (LRU), а не по времени вставки.
        const oldest = cache.keys().next().value
        if (oldest != null) {
          cache.delete(oldest)
        }
      }
      res.setHeader('X-Cache', forceFresh ? 'REVALIDATED' : 'MISS')
    } else {
      // Ошибки и не-200 не кэшируются: MISS вводил бы в заблуждение — повтор не станет HIT.
      res.setHeader('X-Cache', 'NONE')
    }
    return originalSend(bodyString)
  }
  next()
}
