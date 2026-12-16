import { useSyncExternalStore } from 'react'

export type ThemeName = 'graphite' | 'porcelain' | 'paper'
export type AccentName = 'castalia' | 'gold' | 'python' | 'laurel' | 'coral'

export const THEMES: Array<{ id: ThemeName; label: string; hint: string }> = [
  { id: 'graphite', label: 'Графит', hint: 'для вечера' },
  { id: 'porcelain', label: 'Фарфор', hint: 'для утра' },
  { id: 'paper', label: 'Бумага', hint: 'для долгого чтения' },
]

export const ACCENTS: Array<{ id: AccentName; label: string }> = [
  { id: 'castalia', label: 'Касталия' },
  { id: 'gold', label: 'Золото' },
  { id: 'python', label: 'Пифон' },
  { id: 'laurel', label: 'Лавр' },
  { id: 'coral', label: 'Коралл' },
]

const THEME_KEY = 'pythia.theme'
const ACCENT_KEY = 'pythia.accent'

function readTheme(): ThemeName {
  const value = document.documentElement.dataset.theme
  return value === 'graphite' || value === 'paper' ? value : 'porcelain'
}

function readAccent(): AccentName {
  const value = document.documentElement.dataset.accent
  return ACCENTS.find((accent) => accent.id === value)?.id ?? 'castalia'
}

const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // приватный режим — живём без памяти
  }
}

export function setTheme(theme: ThemeName): void {
  document.documentElement.dataset.theme = theme
  store(THEME_KEY, theme)
  emit()
}

export function setAccent(accent: AccentName): void {
  document.documentElement.dataset.accent = accent
  store(ACCENT_KEY, accent)
  emit()
}

/** Тема и акцент страницы: хранятся в data-атрибутах <html> и localStorage. */
export function useAppearance(): {
  theme: ThemeName
  accent: AccentName
  setTheme: (theme: ThemeName) => void
  setAccent: (accent: AccentName) => void
} {
  const theme: ThemeName = useSyncExternalStore(
    (callback) => {
      listeners.add(callback)
      return () => listeners.delete(callback)
    },
    readTheme,
    () => 'porcelain',
  )
  const accent: AccentName = useSyncExternalStore(
    (callback) => {
      listeners.add(callback)
      return () => listeners.delete(callback)
    },
    readAccent,
    () => 'castalia',
  )
  return { theme, accent, setTheme, setAccent }
}
