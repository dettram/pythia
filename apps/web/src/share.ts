/**
 * Публичная ссылка на ответ: `/share?q=…` отдаёт OG-разметку и редиректит
 * человека в приложение. Функция чистая — origin передаётся явно (в UI —
 * window.location.origin), поэтому проверяется тестом без DOM.
 */
export function shareUrl(question: string, origin: string): string {
  const base = origin.replace(/\/+$/, '')
  return `${base}/share?q=${encodeURIComponent(question.trim())}`
}

/** Адрес приложения для того же вопроса (редирект со страницы /share). */
export function askHash(question: string): string {
  const trimmed = question.trim()
  return trimmed.length === 0 ? '#ask' : `#ask?${new URLSearchParams({ q: trimmed }).toString()}`
}
