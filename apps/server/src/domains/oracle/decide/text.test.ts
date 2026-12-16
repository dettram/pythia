import { describe, expect, it } from 'vitest'

import { normalizeQuestion } from './text.js'
import { isOneTypo, keysMatch, trigramRatio, wordKey, wordMatches } from './stem.js'

describe('нормализация вопроса', () => {
  it('нижний регистр, «ё» в «е», пунктуация в промежутки', () => {
    const q = normalizeQuestion('Какая Ёлка, температура? — в Минске!')
    expect(q.text).toBe('какая елка температура в минске')
    expect(q.tokens.map((token) => token.word)).toEqual([
      'какая',
      'елка',
      'температура',
      'в',
      'минске',
    ])
  })

  it('сохраняется заглавная буква слова и соседи', () => {
    const q = normalizeQuestion('Погода в Лиссабоне сегодня')
    const лиссабон = q.tokens[2]
    expect(лиссабон?.capital).toBe(true)
    expect(лиссабон?.raw).toBe('Лиссабоне')
    expect(лиссабон?.prev).toBe('в')
    expect(лиссабон?.next).toBe('сегодня')
    expect(q.tokens[0]?.capital).toBe(true)
    expect(q.tokens[3]?.capital).toBe(false)
  })
})

describe('ключ слова', () => {
  it('«загрязнение» и «грязный» дают один ключ', () => {
    expect(wordKey('загрязнение')).toBe(wordKey('грязный'))
    expect(wordKey('загрязнение')).toBe('гряз')
  })

  it('приставки снимаются, короткие корни не калечатся', () => {
    expect(wordKey('градусы')).toBe(wordKey('градус'))
    expect(wordKey('заморозки')).toBe('мороз')
    expect(wordKey('снег')).toBe('снег')
    expect(wordKey('воздуха')).toBe(wordKey('воздухе'))
    expect(wordKey('температуре')).toBe('температур')
  })

  it('суффиксы снимаются за несколько проходов', () => {
    expect(wordKey('наблюдениями')).toBe(wordKey('наблюдение'))
    expect(wordKey('землетрясений')).toBe('землетряс')
  })

  it('основы совпадают при разнице в одну букву и не совпадают при большей', () => {
    expect(keysMatch('гряз', 'грязн')).toBe(true)
    expect(keysMatch('ветр', 'ветер')).toBe(false)
    expect(keysMatch('магнитуд', 'магнит')).toBe(false)
    expect(keysMatch('минск', 'минск')).toBe(true)
  })

  it('слово совпадает со словарным точно, по началу и по основе', () => {
    expect(wordMatches('сейчас', 'сейчас')).toBe(true)
    expect(wordMatches('среднем', 'средний')).toBe(true)
    expect(wordMatches('иене', 'иен')).toBe(true)
    expect(wordMatches('газета', 'газ')).toBe(false)
    expect(wordMatches('заморозков', 'заморозки')).toBe(true)
  })
})

describe('нечёткие совпадения', () => {
  it('одна опечатка в слове от шести букв — да, две — нет', () => {
    expect(isOneTypo('атмосфера', 'атмосферн')).toBe(true)
    expect(isOneTypo('температура', 'температкра')).toBe(true)
    expect(isOneTypo('температура', 'температкраа')).toBe(false)
    expect(isOneTypo('ветер', 'ветра')).toBe(false)
  })

  it('схожесть по трёхбуквенным сочетаниям', () => {
    expect(trigramRatio('британия', 'британии')).toBeGreaterThan(0.5)
    expect(trigramRatio('ветер', 'курс')).toBeLessThan(0.3)
  })
})
