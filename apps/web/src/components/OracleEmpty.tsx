import { ThetaMark } from './Brand'

/**
 * Пустое состояние: знак над заголовком и подсказкой — тихое эхо героя,
 * где всё строится от точки. Кольцо знака цвета глубокой поверхности,
 * точка остаётся цветом акцента, как и во всём знаке.
 */
export function OracleEmpty({
  title,
  hint,
  detail,
}: {
  title: string
  hint: string
  /** Подсказка для атрибута title (например, детали ошибки). */
  detail?: string
}) {
  return (
    <div className="empty oracle-empty" role="status">
      <ThetaMark className="oracle-empty__mark" />
      <p className="empty__title">{title}</p>
      <p className="empty__hint" title={detail}>
        {hint}
      </p>
    </div>
  )
}
