import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from 'react'

import { formatDate, formatFraction } from '../format'
import {
  changeCaption,
  differenceCaption,
  periodChangePct,
  periodDelta,
  periodPhrase,
  sparkAreaPath,
  sparkGeometry,
  sparkPath,
  TREND_WINDOW_DAYS,
  utcToday,
  type TrendPoint,
} from '../graphql/trends'
import './trends.css'

export interface TrendStripProps {
  /** Что меряем: «Температура за день». */
  label: string
  /** Ряд по возрастанию дня; null — в этот день значений нет. */
  points: TrendPoint[]
  /** Единица в подсказке точки: «°C», «гСО₂/кВт·ч». */
  unit?: string
  /** Знаков после запятой в подсказке. */
  digits?: number
  /** Чем сравнивать окна: доля процента (по умолчанию) или разница в единице ряда. */
  compare?: 'percent' | 'difference'
  /** Ряд ещё считается. */
  loading?: boolean
}

/** Высота графика до первого замера (узкий экран задаёт её же в стилях). */
const SPARK_HEIGHT = 44

/** Настоящий размер элемента: график рисуется в пикселях, без растяжения. */
function useElementSize(): [RefObject<HTMLDivElement | null>, { width: number; height: number }] {
  const ref = useRef<HTMLDivElement | null>(null)
  const [size, setSize] = useState({ width: 0, height: SPARK_HEIGHT })
  useLayoutEffect(() => {
    const element = ref.current
    if (element == null) {
      return
    }
    const measure = () => {
      const rect = element.getBoundingClientRect()
      setSize((prev) =>
        prev.width === rect.width && prev.height === rect.height
          ? prev
          : { width: rect.width, height: rect.height },
      )
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, size]
}

/**
 * Строка тренда: что меряем · график за период · изменение к предыдущему
 * периоду. График — маленький SVG в пикселях своей ширины по токенам, без
 * новых цветов: плавная линия без выбросов, мягкая область под ней, точка
 * на последнем завершённом дне; текущий, ещё не закончившийся день —
 * пунктиром к полому кольцу, в тренд он не входит. Наведение и стрелки
 * с клавиатуры показывают значение и дату точки.
 */
export function TrendStrip({
  label,
  points,
  unit,
  digits = 0,
  compare = 'percent',
  loading = false,
}: TrendStripProps) {
  const [active, setActive] = useState<number | null>(null)
  const [chartRef, size] = useElementSize()
  const today = useMemo(() => utcToday(), [])

  const width = Math.round(size.width)
  const height = Math.round(size.height) || SPARK_HEIGHT
  const geometry = useMemo(
    () => sparkGeometry(points, width, height, today),
    [height, points, today, width],
  )
  // Температура пересекает ноль: процент там выдумка, честнее разница в °C.
  const caption = useMemo(() => {
    const phrase = periodPhrase(TREND_WINDOW_DAYS)
    if (compare === 'difference') {
      return differenceCaption(periodDelta(points, TREND_WINDOW_DAYS), unit ?? '', phrase)
    }
    return changeCaption(periodChangePct(points, TREND_WINDOW_DAYS), phrase)
  }, [compare, points, unit])

  const last = points.length - 1
  const activePoint = active != null ? points[active] : undefined
  const hint = activePoint
    ? activePoint.value == null
      ? `${formatDate(activePoint.day) ?? activePoint.day} · данных нет`
      : `${formatFraction(activePoint.value, digits)}${unit ? ` ${unit}` : ''} · ${formatDate(activePoint.day) ?? activePoint.day}`
    : loading && points.length === 0
      ? 'считаю…'
      : caption

  const activeCoord = active != null ? (geometry.coords[active] ?? null) : null
  const liveCoord =
    geometry.liveIndex != null ? (geometry.coords[geometry.liveIndex] ?? null) : null
  const liveFrom =
    geometry.liveIndex != null && geometry.liveIndex > 0
      ? (geometry.coords[geometry.liveIndex - 1] ?? null)
      : null

  const pickFromMouse = (event: MouseEvent<SVGSVGElement>) => {
    if (last < 0) {
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = rect.width === 0 ? 0 : (event.clientX - rect.left) / rect.width
    setActive(Math.min(Math.max(Math.round(ratio * last), 0), last))
  }

  const pickFromKey = (event: KeyboardEvent<SVGSVGElement>) => {
    if (last < 0) {
      return
    }
    if (event.key === 'ArrowLeft') {
      setActive((prev) => (prev == null ? last : Math.max(prev - 1, 0)))
      event.preventDefault()
    } else if (event.key === 'ArrowRight') {
      setActive((prev) => (prev == null ? 0 : Math.min(prev + 1, last)))
      event.preventDefault()
    } else if (event.key === 'Escape') {
      setActive(null)
    }
  }

  return (
    <div className="trend">
      <span className="trend__label">{label}</span>
      <div className="trend__chart" ref={chartRef}>
        <svg
          className="trend__spark"
          viewBox={`0 0 ${width} ${height}`}
          width={width}
          height={height}
          role="img"
          aria-label={`${label}: ${caption}`}
          tabIndex={points.length > 0 ? 0 : -1}
          onMouseMove={pickFromMouse}
          onMouseLeave={() => setActive(null)}
          onFocus={() => setActive((prev) => prev ?? last)}
          onBlur={() => setActive(null)}
          onKeyDown={pickFromKey}
        >
          {geometry.runs.map((run) => {
            const line = sparkPath(run)
            const end = run[run.length - 1]
            return (
              <g key={line}>
                {run.length > 1 && (
                  <path className="trend__area" d={sparkAreaPath(line, run, geometry.baseline)} />
                )}
                <path className="trend__line" d={line} />
                {end != null && <circle className="trend__end" cx={end.x} cy={end.y} r={2.75} />}
              </g>
            )
          })}
          {liveCoord != null && liveFrom != null && (
            <path
              className="trend__lead"
              d={`M ${liveFrom.x} ${liveFrom.y} L ${liveCoord.x} ${liveCoord.y}`}
            />
          )}
          {liveCoord != null && (
            <circle className="trend__live" cx={liveCoord.x} cy={liveCoord.y} r={3} />
          )}
          {activeCoord != null && (
            <>
              <line
                className="trend__guide"
                x1={activeCoord.x}
                x2={activeCoord.x}
                y1={2}
                y2={height - 1}
              />
              <circle className="trend__dot" cx={activeCoord.x} cy={activeCoord.y} r={3.75} />
            </>
          )}
        </svg>
      </div>
      <span className="trend__caption" aria-live="polite">
        {hint}
      </span>
    </div>
  )
}
