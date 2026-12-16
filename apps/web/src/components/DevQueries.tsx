import { print } from 'graphql'
import { useState } from 'react'
import { ASK_ORACLE_QUERY, DEV_QUERY_EXAMPLES } from '../graphql/queries'

/** Тексты запросов считаются один раз из настоящих констант, не дублируются руками. */
const ASK_TEXT = print(ASK_ORACLE_QUERY)

const EXAMPLES = DEV_QUERY_EXAMPLES.map((example) => ({
  ...example,
  text: print(example.document),
}))

/** Кнопка копирования: после успеха подпись меняется на «Скопировано» на пару секунд. */
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      // Буфер обмена недоступен (нет разрешения или http) — просто ничего не делаем.
    }
  }
  return (
    <button type="button" className="devq__copy" onClick={() => void copy()}>
      {copied ? 'Скопировано' : 'Скопировать'}
    </button>
  )
}

/** Заголовок с кнопкой и сам документ моноширинным блоком. */
function QueryDoc({ name, hint, text }: { name: string; hint?: string; text: string }) {
  return (
    <figure className="devq__doc">
      <figcaption className="devq__bar">
        <span className="devq__name">{name}</span>
        <CopyButton text={text} />
      </figcaption>
      {hint && <p className="devq__hint">{hint}</p>}
      <pre className="devq__code">
        <code>{text}</code>
      </pre>
    </figure>
  )
}

/**
 * «Запрос для разработчика» на экране «Спросить»: настоящий документ, который
 * отправил этот экран, и готовые примеры — источники и свежесть, наблюдения,
 * журнал сборов. Тексты печатаются из констант queries.ts через print().
 */
export function DevQueries() {
  return (
    <details className="devq">
      <summary>Запрос для разработчика</summary>
      <QueryDoc name="Спросить — один документ" text={ASK_TEXT} />
      <p className="devq__examples-hint">Готовые примеры:</p>
      {EXAMPLES.map((example) => (
        <QueryDoc
          key={example.title}
          name={example.title}
          hint={example.hint}
          text={example.text}
        />
      ))}
    </details>
  )
}
