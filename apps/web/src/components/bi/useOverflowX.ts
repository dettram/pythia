import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

/**
 * Переполняет ли элемент свою ширину по горизонтали. Такому контейнеру дают
 * tabIndex и роль region — иначе прокрутить его с клавиатуры нельзя, а
 * скринридер не узнаёт, что область прокручивается.
 *
 * `active` — содержимое уже отрисовано (таблица появляется после загрузки).
 */
export function useOverflowX<T extends HTMLElement>(
  active = true,
): {
  ref: RefObject<T | null>
  overflows: boolean
} {
  const ref = useRef<T>(null)
  const [overflows, setOverflows] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!active || el == null) {
      setOverflows(false)
      return
    }
    const update = () => setOverflows(el.scrollWidth > el.clientWidth + 1)
    update()
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [active])
  return { ref, overflows }
}
