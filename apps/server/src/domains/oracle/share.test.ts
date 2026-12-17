import { describe, expect, it } from 'vitest'

import type { Asking } from './ask.js'
import {
  escapeHtml,
  renderAnswerSvg,
  renderShareHtml,
  shareCardModel,
  shareQuestion,
  wrapSvgText,
} from './share.js'

const answered: Asking = {
  outcome: 'ANSWER',
  understood: ['Температура воздуха', 'Минск', 'сейчас', 'последнее значение'],
  answer: {
    status: 'ANSWER',
    value: '−2,4',
    unit: '°C',
    label: 'Температура воздуха',
    detail: 'сейчас, Минск: последнее наблюдение — 17 дек, 07:00',
    meta: 'Open-Meteo · архив погоды · данные до 17 дек, 07:00 · получено 07:30',
    href: '#source/weather',
  },
  reason: null,
  known: [],
  alternatives: [],
  frame: null,
  decision: '{}',
}

const refused: Asking = {
  ...answered,
  outcome: 'REFUSE',
  answer: null,
  reason: '«Атлантида» — такого места нет в данных оракула',
  frame: null,
}

describe('ссылка на ответ и OG-карточка', () => {
  it('вопрос из query: обрезка и отказ на пустой', () => {
    expect(shareQuestion('  какая погода?  ')).toBe('какая погода?')
    expect(shareQuestion('')).toBeNull()
    expect(shareQuestion('x'.repeat(500))?.length).toBe(300)
  })

  it('модель ответа: число, единица и пояснение', () => {
    const model = shareCardModel('какая температура в Минске?', answered)
    expect(model.isAnswer).toBe(true)
    expect(model.value).toBe('−2,4 °C')
    expect(model.description).toContain('Температура воздуха: −2,4 °C')
  })

  it('модель отказа: честный отказ, не выдумка', () => {
    const model = shareCardModel('погода в Атлантиде?', refused)
    expect(model.isAnswer).toBe(false)
    expect(model.title).toContain('не знает')
    expect(model.description).toContain('Атлантида')
  })

  it('HTML экранирует вопрос и содержит OG-разметку и редирект', () => {
    const html = renderShareHtml(
      'вопрос <script>alert(1)</script>',
      answered,
      'https://pythia.example',
    )
    expect(html).toContain('og:title')
    expect(html).toContain('https://pythia.example/og/answer.svg?q=')
    expect(html).toContain('location.replace("/#ask?q=')
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  it('SVG карточка: 1200×630, вопрос и ответ внутри, без сырых угловых скобок', () => {
    const svg = renderAnswerSvg('температура <в> Минске', answered)
    expect(svg).toContain('width="1200" height="630"')
    expect(svg).toContain('−2,4 °C')
    expect(svg).toContain('&lt;в&gt;')
    expect(svg).not.toContain('<в>')
    expect(svg.trim().startsWith('<svg')).toBe(true)
  })

  it('перенос текста не превышает лимит строк и длины', () => {
    const lines = wrapSvgText('очень длинный вопрос '.repeat(10), 20, 2)
    expect(lines).toHaveLength(2)
    expect(lines.every((line) => line.length <= 20)).toBe(true)
    expect(escapeHtml('a & b < c')).toBe('a &amp; b &lt; c')
  })
})
