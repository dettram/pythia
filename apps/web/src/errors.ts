/**
 * Человекочитаемое описание ошибки для экранов: интерфейс показывает только title,
 * технические подробности уходят в detail (атрибут title, консоль).
 */
export interface DescribedError {
  title: string
  detail: string
}

/** Запасной заголовок ошибки, когда причина не распознана: его подменяют на контекстный. */
export const GENERIC_ERROR_TITLE = 'Не удалось выполнить запрос. Повторите ещё раз.'

/** Сбой похож на проблему сети или недоступного шлюза. */
const NETWORK_MARKERS = [
  'failed to fetch',
  'fetch failed',
  'load failed',
  'network error',
  'networkerror',
  'econnrefused',
  'enotfound',
  'socket hang up',
  'timed out',
]

/** Сбой похож на ошибку валидации GraphQL: запрос не совпал со схемой. */
const GRAPHQL_MARKERS = [
  'cannot query field',
  'cannot query type',
  'unknown argument',
  'unknown field',
  'unknown type',
  'unknown fragment',
  'must not have a selection',
  'was not provided',
  'syntax error',
]

/**
 * Перегрузка или лимит запросов шлюза: 503 OVERLOADED и 429. Обёртка fetch
 * (graphql/retry.ts) ждёт Retry-After и повторяет запрос один раз; если отказ
 * повторился, до describeError доходит именно это.
 */
const OVERLOAD_MARKERS = [
  'overloaded',
  'перегружен',
  'too many requests',
  'rate limit',
  'service unavailable',
]

function errorMessage(error: unknown): string {
  if (typeof error === 'string') {
    return error
  }
  if (error instanceof Error && error.message) {
    return error.message
  }
  if (typeof error === 'object' && error !== null) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message.length > 0) {
      return message
    }
  }
  return String(error)
}

/** Ошибки GraphQL, которые Apollo кладёт в массив (graphQLErrors в v3, errors в v4). */
function graphqlErrorMessages(error: unknown): string[] | null {
  if (typeof error !== 'object' || error === null) {
    return null
  }
  const candidate = error as { graphQLErrors?: unknown; errors?: unknown }
  const list = Array.isArray(candidate.graphQLErrors)
    ? candidate.graphQLErrors
    : Array.isArray(candidate.errors)
      ? candidate.errors
      : null
  if (!list || list.length === 0) {
    return null
  }
  return list.map((entry) => {
    if (typeof entry === 'string') {
      return entry
    }
    const message = (entry as { message?: unknown } | null)?.message
    return typeof message === 'string' ? message : String(entry)
  })
}

/** Графовые ошибки с extensions.code = 'OVERLOADED' — помета перегрузки шлюза. */
function hasOverloadCode(error: unknown): boolean {
  const list = graphqlErrorMessages(error)
  if (list == null) {
    return false
  }
  const entries =
    (error as { graphQLErrors?: unknown; errors?: unknown }).graphQLErrors ??
    (error as { errors?: unknown }).errors
  if (!Array.isArray(entries)) {
    return false
  }
  return entries.some(
    (entry) =>
      typeof entry === 'object' &&
      entry !== null &&
      (entry as { extensions?: { code?: unknown } }).extensions?.code === 'OVERLOADED',
  )
}

/** HTTP-код отказа шлюза: 429 (лимит) или 503 (перегрузка). */
function isOverloadStatus(status: unknown): boolean {
  return status === 429 || status === 503
}

/** Код статуса на самой ошибке или на networkError: Apollo кладёт ServerError туда. */
function overloadStatusCode(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false
  }
  const candidate = error as { statusCode?: unknown; networkError?: { statusCode?: unknown } }
  return (
    isOverloadStatus(candidate.statusCode) || isOverloadStatus(candidate.networkError?.statusCode)
  )
}

export function describeError(error: unknown): DescribedError {
  const detail = errorMessage(error)
  const haystack = detail.toLowerCase()
  // Тело отказа шлюза доходит строкой в networkError.bodyText — там и помета
  // OVERLOADED, и текст «Шлюз перегружен…», поэтому проверяем его тем же стогом.
  const bodyText =
    typeof error === 'object' && error !== null
      ? ((error as { networkError?: { bodyText?: unknown } }).networkError?.bodyText ?? null)
      : null
  const body = typeof bodyText === 'string' ? bodyText.toLowerCase() : ''
  const isOverload =
    overloadStatusCode(error) ||
    hasOverloadCode(error) ||
    OVERLOAD_MARKERS.some((marker) => haystack.includes(marker) || body.includes(marker))
  if (isOverload) {
    return {
      title: 'Сейчас много запросов. Повторите через несколько секунд.',
      detail,
    }
  }
  const isGraphQL =
    graphqlErrorMessages(error) != null ||
    GRAPHQL_MARKERS.some((marker) => haystack.includes(marker))
  if (isGraphQL) {
    return {
      title: 'Запрос не выполнился. Повторите попытку; если не поможет — обновите страницу.',
      detail,
    }
  }
  const isNetwork =
    error instanceof TypeError ||
    (typeof error === 'object' && error !== null && 'networkError' in error) ||
    NETWORK_MARKERS.some((marker) => haystack.includes(marker))
  if (isNetwork) {
    return {
      title: 'Оракул не отвечает. Проверьте соединение и повторите.',
      detail,
    }
  }
  return { title: GENERIC_ERROR_TITLE, detail }
}
