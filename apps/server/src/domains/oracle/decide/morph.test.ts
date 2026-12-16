/**
 * Звено 1 ADR-012 — морфология: правила с фейковым анализатором, без сети.
 * Глагол — никогда не сущность и не необъяснённое существительное;
 * существительное на -ть («нефть», «новость») — не глагол; узнавание по
 * лемме; слот по падежу (родительное — значение сущности, именительное
 * после предлога — нет). Без сервиса (кэш пуст) — прежний путь решателя.
 */

import { beforeEach, describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'
import { FEATURES } from './params.js'
import {
  installMorphFake,
  isVerbMorph,
  lemmaOf,
  morphOf,
  nounCaseOf,
  resetMorphology,
  type MorphParse,
} from './morph.js'
import { detectUnknownEntity, ENTITY_WORD_KEYS } from './entities.js'
import { METRIC_WORD_KEYS } from './evidence.js'
import { normalizeQuestion } from './text.js'

const outcomeOf = (question: string): string => passGates(decide(question)).outcome
const frameFull = (question: string): Frame | null => passGates(decide(question)).frame

/** Слово-словари решателя: описания показателей и значения сущностей. */
const KNOWN_WORDS: ReadonlySet<string> = new Set([...METRIC_WORD_KEYS, ...ENTITY_WORD_KEYS])

const parse = (
  token: string,
  lemma: string,
  pos: string,
  tags: MorphParse['tags'] = {},
): MorphParse => ({
  token,
  lemma,
  pos,
  tags,
  score: 0.99,
  alt: [],
})

const blocked = (n: number): boolean[] => new Array<boolean>(n).fill(false)

beforeEach(() => {
  resetMorphology()
})

describe('морфология: глагол — не сущность и не необъяснённое существительное', () => {
  it('«пополз» — глагол по словарю: без морфологии уточнение, с морфологией ответ', () => {
    const question = 'курс франка пополз за неделю'
    expect(outcomeOf(question)).toBe('clarify')
    const gate = passGates(decide(question))
    expect(gate.reason ?? '').toContain('пополз')
    installMorphFake(question, [parse('пополз', 'поползти', 'VERB', { aspect: 'impf' })])
    const withMorph = passGates(decide(question))
    expect(withMorph.outcome).toBe('answer')
    expect(withMorph.frame?.metric).toBe('fx.rate')
    expect(decide(question).unexplainedContent).not.toContain('пополз')
  })

  it('«нефть», «новость», «дров» — существительные, даже на глагольные финали', () => {
    const question = 'какова доля дров в генерации за сегодня'
    installMorphFake(question, [
      parse('дров', 'дрова', 'NOUN', { case: 'gent', gender: 'masc', number: 'plur' }),
    ])
    expect(isVerbMorph(morphOf(question), 'дров')).toBe(false)
    // Слотовое правило ловит родительное: честный отказ с видом топлива.
    const gate = passGates(decide(question))
    expect(gate.outcome).toBe('refuse')
    expect(gate.reason ?? '').toContain('топлив')
  })

  it('«масла» — существительное в родительном, а не прошедшее время', () => {
    const question = 'какова доля масла в генерации за сегодня'
    // Без морфологии нарезка считает «масла» глаголом — топливо не названо.
    const before = passGates(decide(question))
    expect(before.outcome).not.toBe('refuse')
    expect(before.frame?.entities.fuel ?? []).toHaveLength(0)
    installMorphFake(question, [
      parse('масла', 'масло', 'NOUN', { case: 'gent', gender: 'neut', number: 'sing' }),
    ])
    const gate = passGates(decide(question))
    expect(gate.outcome).toBe('refuse')
    expect(gate.reason ?? '').toContain('топлив')
  })
})

describe('морфология: слоты по падежу', () => {
  it('именительное после предлога («цены на тугрики») — не значение сущности', () => {
    const question = 'цены на тугрики в германии'
    // Без морфологии незнакомое именительное ловится слотом валюты — отказ.
    expect(outcomeOf(question)).toBe('refuse')
    installMorphFake(question, [
      parse('тугрики', 'тугрик', 'NOUN', { case: 'nomn', gender: 'masc', number: 'plur' }),
      parse('германии', 'германия', 'NOUN', { case: 'gent', gender: 'femn', number: 'sing' }),
    ])
    expect(nounCaseOf(morphOf(question), 'тугрики')).toBe('nomn')
    const gate = passGates(decide(question))
    // Слот не ловит именительное: вопрос не превращается в отказ
    // «такой валюты нет» — работают обычные ворота (уточнение или ответ).
    expect(gate.outcome).not.toBe('refuse')
    expect(gate.reason ?? '').not.toContain('валют')
  })

  it('предсказанный незнакомец после предлога остаётся отказом', () => {
    const question = 'температура в тулоранске сейчас'
    // Низкий счёт разбора (словарь не знает слово) — честный отказ сохраняется.
    installMorphFake(question, [
      {
        token: 'тулоранске',
        lemma: 'тулоранск',
        pos: 'NOUN',
        tags: { case: 'nomn', gender: 'masc', number: 'sing' },
        score: 0.3,
        alt: [],
      },
    ])
    expect(outcomeOf(question)).toBe('refuse')
  })

  it('родительное после слота («курс франка») — значение сущности, как прежде', () => {
    const question = 'курс франка к евро сегодня'
    installMorphFake(question, [
      parse('франка', 'франк', 'NOUN', { case: 'gent', gender: 'masc', number: 'sing' }),
    ])
    const frame = frameFull(question)
    expect(frame?.metric).toBe('fx.rate')
    expect(frame?.entities.currency).toContain('CHF')
    expect(outcomeOf(question)).toBe('answer')
  })
})

describe('морфология: узнавание сущностей по лемме', () => {
  it('«левами» — лемма «лев» узнаёт болгарский лев, нарезка основ не могла', () => {
    const question = 'курс левами к евро сегодня'
    // Без морфологии слово не узнаётся — уточнение с «не понял».
    expect(outcomeOf(question)).toBe('clarify')
    installMorphFake(question, [parse('левами', 'лев', 'NOUN', { case: 'ablt', number: 'plur' })])
    expect(lemmaOf(morphOf(question), 'левами')).toBe('лев')
    const gate = passGates(decide(question))
    expect(gate.outcome).toBe('answer')
    expect(gate.frame?.metric).toBe('fx.rate')
    expect(gate.frame?.entities.currency).toContain('BGN')
  })

  it('«норвежской кроны» — согласование прилагательного и существительного', () => {
    const question = 'подорожала ли норвежской кроны курс за неделю'
    installMorphFake(question, [
      parse('норвежской', 'норвежский', 'ADJF', { case: 'gent', gender: 'femn', number: 'sing' }),
      parse('кроны', 'крона', 'NOUN', { case: 'gent', gender: 'femn', number: 'sing' }),
    ])
    const gate = passGates(decide(question))
    expect(gate.frame?.metric).toBe('fx.rate')
    expect(gate.frame?.entities.currency).toContain('NOK')
  })
})

describe('морфология: незнакомая сущность', () => {
  it('прилагательное после предлога — не незнакомая сущность', () => {
    const question = 'температура в таежный день в минске'
    const before = detectUnknownEntity(normalizeQuestion(question), blocked(7), KNOWN_WORDS)
    // Без морфологии «таежный» после «в» — кандидат в незнакомцы.
    expect(before).not.toBeNull()
    installMorphFake(question, [
      parse('таежный', 'таежный', 'ADJF', { case: 'nomn', gender: 'masc', number: 'sing' }),
    ])
    const after = detectUnknownEntity(
      normalizeQuestion(question),
      blocked(7),
      KNOWN_WORDS,
      morphOf(question),
    )
    expect(after).toBeNull()
  })
})

describe('морфология: без сервиса — прежний результат', () => {
  it('кэш пуст: разборов нет, решатель идёт прежним путём', () => {
    const questions = [
      'сколько стоит киловатт в польше',
      'грязь в воздухе в минске сегодня',
      'какая температура в варшаве завтра',
      'доля дров в генерации за сегодня',
    ]
    for (const question of questions) {
      expect(morphOf(question)).toBeNull()
      expect(isVerbMorph(morphOf(question), 'что-то')).toBeNull()
      // Флаг включён, но примоха не было — тот же исход, что и без звена.
      const wasMorph = FEATURES.morph
      FEATURES.morph = true
      let withFlag: string
      let withoutFlag: string
      try {
        withFlag = passGates(decide(question)).outcome
        FEATURES.morph = false
        withoutFlag = passGates(decide(question)).outcome
      } finally {
        FEATURES.morph = wasMorph
      }
      expect(withFlag).toBe(withoutFlag)
    }
  })
})
