import { useEffect, useRef, useState } from 'react'
import { ACCENTS, THEMES, useAppearance } from '../theme'

/** Цвет образца для поверхностей и акцентов — тот же, что в токенах. */
const THEME_SWATCH: Record<string, string> = {
  graphite: 'linear-gradient(135deg, #1A1D20 50%, #313539 50%)',
  porcelain: 'linear-gradient(135deg, #F8FAFD 50%, #E9EDF2 50%)',
  paper: 'linear-gradient(135deg, #FCFAF7 50%, #E8E4DF 50%)',
}

function accentSwatch(id: string, dark: boolean): string {
  const light: Record<string, string> = {
    castalia: '#2C4BB5',
    gold: '#6C4C00',
    python: '#006340',
    laurel: '#7C2E75',
    coral: '#902A18',
  }
  const night: Record<string, string> = {
    castalia: '#9DB5F8',
    gold: '#F4CA84',
    python: '#94E6BC',
    laurel: '#F8B9EF',
    coral: '#F0A08F',
  }
  return (dark ? night : light)[id] ?? '#2C4BB5'
}

export function ThemeSwitcher() {
  const { theme, accent, setTheme, setAccent } = useAppearance()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) {
      return
    }
    // Фокус уходит внутрь поповера сразу при открытии.
    popRef.current?.focus()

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
      if (event.key !== 'Tab') {
        return
      }
      // Tab не уводит за пределы поповера: по границе возвращаем фокус на другой край.
      const pop = popRef.current
      if (!pop) {
        return
      }
      const focusables = pop.querySelectorAll<HTMLElement>('button')
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (!first || !last) {
        return
      }
      const active = document.activeElement
      if (event.shiftKey && (active === first || active === pop)) {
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

  const dark = theme === 'graphite'

  return (
    <div className="switcher" ref={rootRef}>
      <button
        ref={buttonRef}
        className="btn btn--ghost"
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Тема оформления"
        title="Тема оформления"
        onClick={() => setOpen((value) => !value)}
      >
        <PaletteIcon />
        <span className="switcher__label">{THEMES.find((entry) => entry.id === theme)?.label}</span>
      </button>

      {open && (
        <div className="pop" role="dialog" aria-label="Тема оформления" tabIndex={-1} ref={popRef}>
          <p className="pop__title">Поверхность</p>
          <div className="pop__row">
            {THEMES.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={`option${entry.id === theme ? ' option--on' : ''}`}
                aria-pressed={entry.id === theme}
                onClick={() => setTheme(entry.id)}
              >
                <span className="swatch" style={{ background: THEME_SWATCH[entry.id] }} />
                <span className="option__text">
                  <span className="option__label">{entry.label}</span>
                  <span className="option__hint">{entry.hint}</span>
                </span>
              </button>
            ))}
          </div>

          <p className="pop__title">Акцент</p>
          <div className="swatches">
            {ACCENTS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={`swatch swatch--round${entry.id === accent ? ' swatch--on' : ''}`}
                style={{ background: accentSwatch(entry.id, dark) }}
                aria-label={entry.label}
                aria-pressed={entry.id === accent}
                title={entry.label}
                onClick={() => setAccent(entry.id)}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function PaletteIcon() {
  return (
    <svg
      className="icon"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 1.75A6.25 6.25 0 1 0 8 14.25c1.1 0 1.6-.7 1.6-1.5 0-.9-.7-1.3-.7-2.1 0-.8.6-1.4 1.5-1.4h1.2c1.5 0 2.65-1.1 2.65-2.6C14.25 3.9 11.5 1.75 8 1.75Z" />
      <circle cx="5" cy="6" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="8" cy="4.6" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="11" cy="6" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  )
}
