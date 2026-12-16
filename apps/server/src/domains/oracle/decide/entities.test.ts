import { describe, expect, it } from 'vitest'

import { detectUnknownEntity, ENTITY_WORD_KEYS, extractTopic, findEntities } from './entities.js'
import { METRIC_WORD_KEYS } from './evidence.js'
import { normalizeQuestion } from './text.js'

function blocked(length: number): boolean[] {
  return new Array<boolean>(length).fill(false)
}

describe('узнавание сущностей', () => {
  it('локации узнаются в падежах и обязаны стоять в вопросе', () => {
    const q = normalizeQuestion('температура воздуха в Минске и Варшаве')
    const { found } = findEntities(q, blocked(q.tokens.length))
    expect(found.map((entity) => `${entity.kind}:${entity.value}`)).toEqual([
      'location:minsk',
      'location:warsaw',
    ])
  })

  it('валюты: одна — к евро, две — пара в порядке упоминания', () => {
    const one = findEntities(normalizeQuestion('курс доллара к евро'), blocked(6))
    expect(one.found.filter((entity) => entity.kind === 'currency').map((e) => e.value)).toEqual([
      'USD',
      'EUR',
    ])
    const pair = findEntities(normalizeQuestion('курс иены к доллару США'), blocked(7))
    expect(pair.found.filter((entity) => entity.kind === 'currency').map((e) => e.value)).toEqual([
      'JPY',
      'USD',
    ])
  })

  it('слово «доллар» — это доллар США, а не все доллары сразу', () => {
    const q = normalizeQuestion('курс доллара за неделю')
    const { found } = findEntities(q, blocked(q.tokens.length))
    expect(found.filter((entity) => entity.kind === 'currency').map((e) => e.value)).toEqual([
      'USD',
    ])
  })

  it('многословная подпись узнаёт значение целиком', () => {
    const q = normalizeQuestion('просмотры английской википедии')
    const { found } = findEntities(q, blocked(q.tokens.length))
    expect(found.filter((entity) => entity.kind === 'project').map((e) => e.value)).toEqual([
      'en.wikipedia',
    ])
  })

  it('страна, вид топлива и экономика по подписи и псевдониму', () => {
    const q = normalizeQuestion('землетрясения в Японии и ветер в генерации Беларуси')
    const { found } = findEntities(q, blocked(q.tokens.length))
    const kinds = Object.fromEntries(found.map((entity) => [entity.kind, entity.value]))
    expect(kinds.country).toBe('japan')
    expect(kinds.fuel).toBe('wind')
    expect(kinds.economy).toBe('BLR')
  })
})

describe('неизвестные сущности и слова-области', () => {
  it('заглавное слово вне словарей — неизвестная сущность', () => {
    const q = normalizeQuestion('какая погода в Лиссабоне сегодня')
    const hit = detectUnknownEntity(q, blocked(q.tokens.length), METRIC_WORD_KEYS)
    expect(hit?.words).toEqual(['Лиссабоне'])
    expect(hit?.p).toBe(0.9)
    expect(hit?.kind).toBe('location')
  })

  it('предлог места + незнакомое слово — кандидат даже без заглавной', () => {
    const q = normalizeQuestion('температура в шахте глубокой')
    const hit = detectUnknownEntity(q, blocked(q.tokens.length), METRIC_WORD_KEYS)
    expect(hit?.words).toEqual(['шахте'])
    expect(hit?.p).toBe(0.6)
  })

  it('слова-области сущностями не считаются', () => {
    for (const phrase of ['сколько сейчас в комнате', 'что в розетке', 'как там в энергосети']) {
      const q = normalizeQuestion(phrase)
      const hit = detectUnknownEntity(q, blocked(q.tokens.length), METRIC_WORD_KEYS)
      expect(hit, phrase).toBeNull()
      const { found } = findEntities(q, blocked(q.tokens.length))
      expect(found, phrase).toEqual([])
    }
  })

  it('первое слово вопроса и словарные слова — не сущности', () => {
    const q = normalizeQuestion('Лиссабон — сколько записей')
    const hit = detectUnknownEntity(q, blocked(q.tokens.length), METRIC_WORD_KEYS)
    // «Лиссабон» в начале вопроса заглавной буквой не ловится, «записей» — слово описания
    expect(hit).toBeNull()
  })
})

describe('тема', () => {
  it('тема: свободный текст после «про», «о», «на тему», «тег»', () => {
    const q = normalizeQuestion('сколько историй про rust появилось')
    const topic = extractTopic(q, blocked(q.tokens.length), METRIC_WORD_KEYS)
    expect(topic.text).toBe('rust')
    const themed = extractTopic(
      normalizeQuestion('что на тему искусственный интеллект'),
      blocked(8),
      METRIC_WORD_KEYS,
    )
    expect(themed.text).toBe('искусственный интеллект')
  })

  it('знакомая сущность темой не становится', () => {
    const known = new Set([...METRIC_WORD_KEYS, ...ENTITY_WORD_KEYS])
    const q = normalizeQuestion('новости про Минск за неделю')
    const topic = extractTopic(q, blocked(q.tokens.length), known)
    expect(topic.text).toBeNull()
  })
})
