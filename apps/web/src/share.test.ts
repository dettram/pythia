import { describe, expect, it } from 'vitest'

import { askHash, shareUrl } from './share'

describe('ссылка на ответ', () => {
  it('shareUrl кодирует вопрос и не двоит слэш', () => {
    expect(shareUrl('где теплее — в Минске?', 'https://pythia.example/')).toBe(
      'https://pythia.example/share?q=' + encodeURIComponent('где теплее — в Минске?'),
    )
  })

  it('askHash: пустой вопрос — просто #ask, иначе параметр q', () => {
    expect(askHash('   ')).toBe('#ask')
    expect(askHash('какая погода?')).toBe(
      '#ask?q=' + encodeURIComponent('какая погода?').replaceAll('%20', '+'),
    )
  })
})
