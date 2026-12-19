import type { ReactNode } from 'react'

/**
 * Карточка-«этикетка» — единый компонент показателей: подпись капсом сверху,
 * значение с единицей измерения меньшим кеглем и необязательное примечание мелким
 * приглушённым текстом. Значение стоит первым в разметке — для скринридера;
 * сверху подпись, под значением примечание (стиль .card идёт перевёрнутой колонкой).
 *
 * В узком ряду подпись задают двумя строками с явным разрывом — тогда все подписи
 * ряда занимают одинаковое место и значения стоят на одной линии.
 */
export interface MetricCardProps {
  /** Подпись капсом: «Температура, средняя» — либо две строки: ['Температура,', 'средняя']. */
  label: string | readonly [string, string]
  /** Значение: число, время или прочерк. */
  value: ReactNode
  /** Единица после числа с пробелом: «°C», «мкг/м³», «мс», «UTC». */
  unit?: string
  /** Второстепенная деталь: «прогноз 244», «по рабочим дням». */
  note?: ReactNode
}

export function MetricCard({ label, value, unit, note }: MetricCardProps) {
  return (
    <div className="card">
      <span className="card__label">
        {typeof label === 'string' ? (
          label
        ) : (
          <>
            <span>{label[0]}</span>
            <span>{label[1]}</span>
          </>
        )}
      </span>
      <span className="card__main">
        <span className="card__value">
          {value}
          {unit != null && <span className="card__unit"> {unit}</span>}
        </span>
        {note != null && (
          <span className="card__note" title={typeof note === 'string' ? note : undefined}>
            {note}
          </span>
        )}
      </span>
    </div>
  )
}
