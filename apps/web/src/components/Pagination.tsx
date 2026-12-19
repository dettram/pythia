import { formatCount } from '../format'

interface PaginationProps {
  page: number
  total: number
  limit: number
  onChange: (page: number) => void
}

export function Pagination({ page, total, limit, onChange }: PaginationProps) {
  const totalPages = Math.max(Math.ceil(total / limit), 1)
  return (
    <nav className="pager" aria-label="Страницы">
      <button
        className="pager__button"
        type="button"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        ← Назад
      </button>
      <span className="pager__info">
        Страница {page} из {totalPages} · {formatCount(total, ['запись', 'записи', 'записей'])}
      </span>
      <button
        className="pager__button"
        type="button"
        disabled={page >= totalPages}
        onClick={() => onChange(page + 1)}
      >
        Вперёд →
      </button>
    </nav>
  )
}
