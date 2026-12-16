import { useId } from 'react'
import { THETA, type ThetaShape } from '../brand/theta'

/**
 * Знак Pythia — «Тета». Геометрия одна на весь проект: её описывает
 * scripts/build-brand.mjs и генерирует ею же модуль brand/theta.ts.
 * Раскраска — здесь: буквы и кольцо цветом текста, точка — цветом акцента темы.
 * Точка во всём знаке одна, и она всегда цвета акцента.
 */

function shapeElement(shape: ThetaShape, index: number) {
  if ('path' in shape) {
    return <path key={index} d={shape.path} />
  }
  if ('circle' in shape) {
    const [cx, cy, r] = shape.circle
    return <circle key={index} cx={cx} cy={cy} r={r} />
  }
  const [cx, cy, r] = shape.dot
  return (
    <circle
      key={index}
      className="theta__dot"
      cx={cx}
      cy={cy}
      r={r}
      fill="var(--acc)"
      stroke="none"
    />
  )
}

/** Символ: кольцо и точка. Декоративный — название рядом называет ссылка. */
export function ThetaMark({ className }: { className?: string }) {
  const [cx, cy, r] = THETA.mark.ring
  const [dx, dy, dr] = THETA.mark.dot
  return (
    <svg className={className} viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="currentColor" strokeWidth={THETA.stroke} />
      <circle className="theta__dot" cx={dx} cy={dy} r={dr} fill="var(--acc)" />
    </svg>
  )
}

/** Словесный знак «PYΘIA» — леттеринг контурами, не зависит от шрифта в системе. */
export function Wordmark({ className }: { className?: string }) {
  const clip = `theta-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const { width, height, letters } = THETA.wordmark
  return (
    <svg
      className={className}
      viewBox={`0 0 ${width} ${height}`}
      style={{ aspectRatio: `${width} / ${height}` }}
      aria-hidden="true"
      focusable="false"
    >
      <clipPath id={clip}>
        <rect x={-12} y="0" width={width + 24} height={height} />
      </clipPath>
      <g
        clipPath={`url(#${clip})`}
        fill="none"
        stroke="currentColor"
        strokeWidth={THETA.stroke}
        strokeLinejoin="round"
      >
        {letters.map((letter) => (
          <g key={letter.x} transform={`translate(${letter.x} 0)`}>
            {letter.shapes.map(shapeElement)}
          </g>
        ))}
      </g>
    </svg>
  )
}
