import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * Знак Pythia — «Тета».
 *
 * Имя по-гречески — Π·Υ·Θ·Ι·Α: пять букв, и в самом центре стоит тета.
 * Латинское PYTHIA повторяет его почти буква в букву, поэтому буквы
 * построены как древнегреческая надпись: тяжёлый монолинейный штрих,
 * плоские завершения, равные пробелы между буквами. Древнейшая тета —
 * точка в круге; в статистике θ — неизвестный параметр, который оценивают
 * по данным. Оракул, находящий θ, — это и есть продукт.
 *
 * Геометрия описана один раз, примитивами. Из неё собираются SVG-файлы
 * знака (brand/logo) и модуль для интерфейса (apps/web/src/brand/theta.ts):
 * шапка и герой раскрашивают знак сами — буквы цветом текста, точку цветом
 * акцента темы.
 */

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const LOGO_DIR = `${ROOT}brand/logo/`
const PUBLIC_DIR = `${ROOT}apps/web/public/brand/`
const DIRS = [LOGO_DIR]
if (process.env.LOCALAPPDATA) {
  DIRS.push(`${process.env.LOCALAPPDATA}/design-tools/glyphfield/public/brands/pythia/logos/`)
}
const WEB_GEOMETRY = `${ROOT}apps/web/src/brand/theta.ts`

/** Палитра знака — та же, что у продукта: «Чернила», «Фарфор», «Касталия» и её светлый вариант для тёмного. */
export const COLORS = {
  ink: '#192029',
  paper: '#F8FAFD',
  blue: '#2C4BB5',
  blueLight: '#9DB5F8',
}

const HEIGHT = 100 // высота прописных
const STROKE = 15 // толщина штриха
const GAP = 34 // пробел между буквами
const BLEED = 12 // поля кадра: диагонали Y и A срезаются по линиям шрифта и выходят за них

/** Символ: кольцо и точка в поле 100 × 100 — [cx, cy, r]. */
const MARK = { ring: [50, 50, 37.5], dot: [50, 50, 12] }

/**
 * Буквы высотой 100: path — линия, circle — контур, dot — точка.
 * Точка во всём леттеринге одна — в тете.
 */
const LETTERS = [
  {
    width: 71,
    shapes: [{ path: 'M7.5 0 V100' }, { path: 'M7.5 7.5 H36 A27.5 27.5 0 0 1 36 62.5 H7.5' }],
  },
  {
    // Υ: концы рукавов срезаны по линии шрифта (кадрирующим прямоугольником)
    width: 72,
    shapes: [{ path: 'M0.99 -10 L36 40 L71.01 -10' }, { path: 'M36 40 V100' }],
  },
  { width: 90, shapes: [{ circle: [45, 50, 37.5] }, { dot: [45, 50, 12] }] }, // Θ
  { width: 15, shapes: [{ path: 'M7.5 0 V100' }] }, // I
  {
    // A с плоской вершиной — лапидарная форма
    width: 76,
    shapes: [{ path: 'M6.1 106 L36.9 -4 M69.4 106 L39.1 -4' }, { path: 'M18 68 H58' }],
  },
]

function layoutLetters() {
  let x = 0
  return LETTERS.map((letter) => {
    const placed = { x, width: letter.width, shapes: letter.shapes }
    x += letter.width + GAP
    return placed
  })
}

const LAYOUT = layoutLetters()
export const WORDMARK_WIDTH = LAYOUT.at(-1).x + LAYOUT.at(-1).width

const GEOMETRY = {
  stroke: STROKE,
  mark: MARK,
  wordmark: { width: WORDMARK_WIDTH, height: HEIGHT, letters: LAYOUT },
}

// ---- SVG ----------------------------------------------------------------

function circle([cx, cy, r], attrs = '') {
  return `<circle cx="${cx}" cy="${cy}" r="${r}"${attrs} />`
}

/** Примитив буквы; точка теты — единственный цветной элемент. */
function shapeSvg(shape, dot) {
  if (shape.path) {
    return `<path d="${shape.path}" />`
  }
  return shape.dot ? circle(shape.dot, ` fill="${dot}" stroke="none"`) : circle(shape.circle)
}

/** Леттеринг «PYΘIA». */
function wordmark({ ink, dot, id }) {
  const letters = LAYOUT.map(
    (letter) =>
      `<g transform="translate(${letter.x} 0)">${letter.shapes.map((shape) => shapeSvg(shape, dot)).join('')}</g>`,
  ).join('')
  return `<clipPath id="${id}"><rect x="${-BLEED}" y="0" width="${WORDMARK_WIDTH + BLEED * 2}" height="${HEIGHT}" /></clipPath><g clip-path="url(#${id})" fill="none" stroke="${ink}" stroke-width="${STROKE}" stroke-linejoin="round">${letters}</g>`
}

/** Символ: тета. `nodes` — кольцо из 12 узлов (источники) вокруг точки (ответ). */
function mark({ ink, dot, nodes = false }) {
  const ring = nodes
    ? Array.from({ length: 12 }, (_, index) => {
        const angle = ((index / 12) * 360 - 90) * (Math.PI / 180)
        const node = [
          MARK.ring[0] + MARK.ring[2] * Math.cos(angle),
          MARK.ring[1] + MARK.ring[2] * Math.sin(angle),
          6.3,
        ].map((value) => value.toFixed(2))
        return circle(node, ` fill="${ink}"`)
      }).join('')
    : circle(MARK.ring, ` fill="none" stroke="${ink}" stroke-width="${STROKE}"`)
  return `${ring}${circle(MARK.dot, ` fill="${dot}"`)}`
}

/** Композиция: знак высотой в полторы прописных, словесный знак — по середине высоты. */
function logo({ ink, dot, id }) {
  const size = 150
  const gap = 44
  const width = size + gap + WORDMARK_WIDTH
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${size}" width="${width}" height="${size}">
  <g transform="scale(${size / HEIGHT})">${mark({ ink, dot })}</g>
  <g transform="translate(${size + gap} ${(size - HEIGHT) / 2})">${wordmark({ ink, dot, id })}</g>
</svg>
`
}

/** Иконка приложения: «сквиркл» цвета «Чернил», кольцо «Фарфора», точка «Касталии». */
function appIcon(size) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">
  <rect width="${size}" height="${size}" rx="${(size * 0.23).toFixed(1)}" fill="${COLORS.ink}" />
  <g transform="scale(${size / 100})">${mark({ ink: COLORS.paper, dot: COLORS.blueLight })}</g>
</svg>
`
}

function svg(body, width = WORDMARK_WIDTH, height = HEIGHT) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
${body}
</svg>
`
}

const { ink, paper, blue, blueLight } = COLORS

const files = {
  'pythia-mark.svg': svg(mark({ ink, dot: ink }), 100),
  'pythia-mark-accent.svg': svg(mark({ ink, dot: blue }), 100),
  'pythia-mark-light.svg': svg(mark({ ink: paper, dot: blueLight }), 100),
  'pythia-mark-inverse.svg': svg(mark({ ink: paper, dot: paper }), 100),
  'pythia-mark-nodes.svg': svg(mark({ ink, dot: blue, nodes: true }), 100),
  'pythia-mark-nodes-light.svg': svg(mark({ ink: paper, dot: blueLight, nodes: true }), 100),
  'pythia-wordmark.svg': svg(wordmark({ ink, dot: blue, id: 'wm' })),
  'pythia-wordmark-light.svg': svg(wordmark({ ink: paper, dot: blueLight, id: 'wm-light' })),
  'pythia-wordmark-inverse.svg': svg(wordmark({ ink: paper, dot: paper, id: 'wm-inverse' })),
  'pythia-wordmark-mono.svg': svg(wordmark({ ink, dot: ink, id: 'wm-mono' })),
  'pythia-logo.svg': logo({ ink, dot: blue, id: 'logo' }),
  'pythia-logo-light.svg': logo({ ink: paper, dot: blueLight, id: 'logo-light' }),
  'pythia-app-icon.svg': appIcon(512),
}

for (const dir of DIRS) {
  mkdirSync(dir, { recursive: true })
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(`${dir}${name}`, content)
  }
}

// Приложению из векторов нужна только иконка; знак и леттеринг оно рисует само.
mkdirSync(PUBLIC_DIR, { recursive: true })
writeFileSync(`${PUBLIC_DIR}pythia-app-icon.svg`, files['pythia-app-icon.svg'])

mkdirSync(`${ROOT}apps/web/src/brand/`, { recursive: true })
writeFileSync(
  WEB_GEOMETRY,
  `// Сгенерировано scripts/build-brand.mjs — не править руками.
export type ThetaShape =
  | { path: string }
  | { circle: [number, number, number] }
  | { dot: [number, number, number] }

export interface ThetaGeometry {
  /** Толщина штриха при высоте прописных \`wordmark.height\`. */
  stroke: number
  /** Символ в поле 100 × 100: кольцо и точка. */
  mark: { ring: [number, number, number]; dot: [number, number, number] }
  wordmark: {
    width: number
    height: number
    letters: Array<{ x: number; width: number; shapes: Array<ThetaShape> }>
  }
}

export const THETA: ThetaGeometry = ${JSON.stringify(GEOMETRY, null, 2)}
`,
)

console.log(
  `brand assets: ${Object.keys(files).length} files → ${DIRS.length} dirs; wordmark ${WORDMARK_WIDTH}×${HEIGHT}; geometry → ${WEB_GEOMETRY}`,
)
