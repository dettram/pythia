import { Component, type ReactNode } from 'react'

interface ScreenBoundaryProps {
  children: ReactNode
}

interface ScreenBoundaryState {
  failed: boolean
}

/**
 * Ловит сбой отрисовки или загрузки ленивого экрана: вместо белого листа —
 * объяснение и «Повторить». Сбрасывается сменой key при переходе по разделам.
 */
export class ScreenBoundary extends Component<ScreenBoundaryProps, ScreenBoundaryState> {
  state: ScreenBoundaryState = { failed: false }

  static getDerivedStateFromError(): ScreenBoundaryState {
    return { failed: true }
  }

  componentDidCatch(error: unknown): void {
    console.error('[screen] сбой экрана', error)
  }

  render(): ReactNode {
    if (!this.state.failed) {
      return this.props.children
    }
    return (
      <section className="screen">
        <div className="empty oracle-empty" role="alert">
          <p className="empty__title">Экран не открылся</p>
          <p className="empty__hint">
            Что-то сломалось при загрузке. Повторите — данные и остальные разделы в порядке.
          </p>
          <button className="btn" type="button" onClick={() => window.location.reload()}>
            Повторить
          </button>
        </div>
      </section>
    )
  }
}
