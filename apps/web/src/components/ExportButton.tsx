import { useEffect, useRef, useState } from 'react'
import { describeError } from '../errors'
import {
  collectExportRows,
  csvBlob,
  exportedRowsText,
  exportFileName,
  jsonBlob,
  saveBlob,
  type ExportPage,
} from '../export'

/** Колонка выгрузки: заголовок по-русски и значение так, как оно на экране. */
export interface ExportColumn<TRow> {
  header: string
  text: (row: TRow, index: number, rows: readonly TRow[]) => string
}

interface ExportButtonProps<TRow> {
  /** Короткая метка источника для имени файла: hn, weather, air… */
  source: string
  /** Страница списка тем же запросом, что у экрана: limit EXPORT_PAGE_LIMIT. */
  fetchPage: (offset: number) => Promise<ExportPage<TRow>>
  /** Фильтры для JSON — имена полей как в схеме. */
  filter: Record<string, unknown>
  /** Сортировка — значение перечисления схемы. */
  order?: string
  columns: readonly ExportColumn<TRow>[]
}

type ExportState =
  | { phase: 'idle' }
  | { phase: 'working' }
  | { phase: 'done'; note: string }
  | { phase: 'error'; message: string; detail: string }

/**
 * Кнопка «Экспорт» в ряду фильтров: меню из двух форматов, выгрузка текущего
 * списка со всеми строками выборки (предел 5 000). Клавиатура как у поповера
 * темы: открытие кликом и Enter, Escape закрывает и возвращает фокус.
 */
export function ExportButton<TRow>({
  source,
  fetchPage,
  filter,
  order,
  columns,
}: ExportButtonProps<TRow>) {
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<ExportState>({ phase: 'idle' })
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const noteTimer = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (noteTimer.current != null) {
        window.clearTimeout(noteTimer.current)
      }
    }
  }, [])

  useEffect(() => {
    if (!open) {
      return
    }
    // Фокус уходит внутрь меню сразу при открытии.
    menuRef.current?.focus()

    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
        return
      }
      const menu = menuRef.current
      if (!menu) {
        return
      }
      const items = Array.from(menu.querySelectorAll<HTMLElement>('button'))
      if (items.length === 0) {
        return
      }
      if (
        event.key === 'ArrowDown' ||
        event.key === 'ArrowUp' ||
        event.key === 'Home' ||
        event.key === 'End'
      ) {
        event.preventDefault()
        const current = items.indexOf(document.activeElement as HTMLElement)
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : event.key === 'ArrowDown'
                ? (current + 1 + items.length) % items.length
                : (current - 1 + items.length) % items.length
        items[next]?.focus()
        return
      }
      if (event.key !== 'Tab') {
        return
      }
      // Tab не уводит за пределы меню: по границе возвращаем фокус на другой край.
      const first = items[0]
      const last = items[items.length - 1]
      if (!first || !last) {
        return
      }
      const active = document.activeElement
      if (event.shiftKey && (active === first || active === menu)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && active === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const showNote = (note: string) => {
    if (noteTimer.current != null) {
      window.clearTimeout(noteTimer.current)
    }
    noteTimer.current = window.setTimeout(() => {
      setState({ phase: 'idle' })
      noteTimer.current = null
    }, 6000)
    setState({ phase: 'done', note })
  }

  const runExport = async (extension: 'csv' | 'json') => {
    setOpen(false)
    // Меню размонтировано — возвращаем фокус на кнопку, иначе он теряется на body.
    buttonRef.current?.focus()
    setState({ phase: 'working' })
    try {
      const { rows, total, truncated } = await collectExportRows(fetchPage)
      if (extension === 'csv') {
        const headers = columns.map((column) => column.header)
        const cells = rows.map((row, index) =>
          columns.map((column) => column.text(row, index, rows)),
        )
        saveBlob(csvBlob(headers, cells), exportFileName(source, 'csv'))
      } else {
        saveBlob(
          jsonBlob({
            source,
            exportedAt: new Date().toISOString(),
            filter,
            order,
            total,
            count: rows.length,
            truncated,
            items: rows,
          }),
          exportFileName(source, 'json'),
        )
      }
      showNote(exportedRowsText(rows.length, total))
    } catch (cause) {
      const failure = describeError(cause)
      setState({ phase: 'error', message: failure.title, detail: failure.detail })
    }
  }

  const busy = state.phase === 'working'

  return (
    <div className="export" ref={rootRef}>
      <button
        ref={buttonRef}
        className="btn btn--ghost"
        type="button"
        aria-disabled={busy}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          // Не disabled: после выбора формата фокус возвращается на кнопку и не теряется.
          if (!busy) {
            setOpen((value) => !value)
          }
        }}
      >
        {busy ? 'Готовлю…' : 'Выгрузить'}
      </button>
      {open && (
        <div
          className="export__menu"
          role="menu"
          aria-label="Формат файла"
          tabIndex={-1}
          ref={menuRef}
        >
          <button type="button" role="menuitem" onClick={() => void runExport('csv')}>
            Выгрузить CSV (для таблиц)
          </button>
          <button type="button" role="menuitem" onClick={() => void runExport('json')}>
            Выгрузить JSON (для программ)
          </button>
        </div>
      )}
      {state.phase === 'done' && (
        <span className="export__note" role="status">
          {state.note}
        </span>
      )}
      {state.phase === 'error' && (
        <span className="export__note export__note--error" role="alert" title={state.detail}>
          {state.message}
        </span>
      )}
    </div>
  )
}
