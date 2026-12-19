import { useQuery } from '@apollo/client/react'
import { useLayoutEffect, useState, type CSSProperties } from 'react'
import { COLLECTOR_STATE_QUERY } from '../graphql/queries'

const RINGS = 3
const BASE = 100 // базовый радиус кольца, px; масштаб доводит его до дальнего угла экрана

/**
 * «Импульс от точки»: пока идёт сбор, от точки теты расходятся и тают кольца —
 * по всему экрану, за текстом и блоками. В покое слой не монтируется: экран полностью чист.
 * Точка — тета в заголовке героя; если героя на экране нет (другой экран) — тета знака в шапке.
 * Состояние сбора берём из кэша: его обновляет опрос кнопки «Собрать данные».
 */
export function ThetaPulse() {
  const { data } = useQuery(COLLECTOR_STATE_QUERY, { fetchPolicy: 'cache-only' })
  const running = data?.collectorState.running ?? false
  const [geometry, setGeometry] = useState({ width: 0, height: 0, x: 0, y: 0, reach: 0 })

  useLayoutEffect(() => {
    if (!running) {
      return
    }
    const measure = () => {
      // Герой учитывается, только пока его точка реально на экране; прокрутили
      // «Обзор» — кольца идут от знака в шапке, а не от off-screen заголовка.
      const heroDot = document.querySelector('.hero .theta__dot')
      const heroBox = heroDot?.getBoundingClientRect()
      const heroVisible =
        heroBox != null &&
        heroBox.width > 0 &&
        heroBox.bottom > 0 &&
        heroBox.top < window.innerHeight &&
        heroBox.right > 0 &&
        heroBox.left < window.innerWidth
      const dot =
        (heroVisible ? heroDot : null) ?? document.querySelector('.brand__mark .theta__dot')
      if (!dot) {
        return
      }
      const box = dot.getBoundingClientRect()
      const x = box.left + box.width / 2
      const y = box.top + box.height / 2
      const width = window.innerWidth
      const height = window.innerHeight
      // Кольцо должно дойти до самого дальнего от точки угла экрана.
      const reach = Math.max(
        Math.hypot(x, y),
        Math.hypot(width - x, y),
        Math.hypot(x, height - y),
        Math.hypot(width - x, height - y),
      )
      setGeometry((previous) =>
        previous.width === width &&
        previous.height === height &&
        previous.x === x &&
        previous.y === y
          ? previous
          : { width, height, x, y, reach },
      )
    }
    let frame = 0
    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    }
    measure()
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, { passive: true })
    // Точка может смениться и без событий — например, переключили экран: сверяемся периодически.
    const timer = window.setInterval(schedule, 600)
    return () => {
      cancelAnimationFrame(frame)
      window.clearInterval(timer)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule)
    }
  }, [running])

  if (!running || geometry.width === 0) {
    return null
  }

  return (
    <div
      className="theta-pulse"
      style={{ '--halo-scale': geometry.reach / BASE } as CSSProperties}
      aria-hidden="true"
    >
      <svg
        width={geometry.width}
        height={geometry.height}
        viewBox={`0 0 ${geometry.width} ${geometry.height}`}
        focusable="false"
      >
        {Array.from({ length: RINGS }, (_, index) => (
          <circle
            key={index}
            className="theta-pulse__ring"
            cx={geometry.x}
            cy={geometry.y}
            r={BASE}
            style={{ '--phase': index / RINGS } as CSSProperties}
          />
        ))}
      </svg>
    </div>
  )
}
