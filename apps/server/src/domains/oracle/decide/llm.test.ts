/**
 * Звено 3 ADR-012 — модель как второе мнение: рамка модели проходит и не
 * проходит ворота кодом; недоступная модель и metric: unknown оставляют
 * исход правил. Фейковый фетч без сети; проверки рамки — чистые функции.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resolveAsk } from '../ask.js'
import {
  llmSecondOpinion,
  setLlmFetch,
  resetLlm,
  unresolvedEntityWords,
  validateProposal,
  type LlmFrameRaw,
} from './llm.js'
import { FEATURES } from './params.js'
import { installMorphFake, resetMorphology, setMorphFetch } from './morph.js'

const raw = (overrides: Partial<LlmFrameRaw> = {}): LlmFrameRaw => ({
  metric: 'air.pm10',
  aggregate: 'last',
  period: { kind: 'now', days: null, weekday: null, year: null, month: null },
  entities: ['Минск'],
  ...overrides,
})

const chatResponse = (content: object): Response =>
  new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), {
    status: 200,
  })

beforeEach(() => {
  resetLlm()
  resetMorphology()
  // Тесты без сети: морфология и модель недоступны, разборы — фейками.
  setMorphFetch(async () => {
    throw new Error('offline')
  })
})

afterEach(() => {
  setLlmFetch(null)
})

describe('рамка модели проходит ворота кодом', () => {
  it('показатель существует, действие поддерживается, период допустим, сущность разрешается', () => {
    const proposal = validateProposal(raw())
    expect(proposal).not.toBeNull()
    expect(proposal?.kind).toBe('frame')
    if (proposal?.kind === 'frame') {
      expect(proposal.frame.metric).toBe('air.pm10')
      expect(proposal.frame.aggregate).toBe('last')
      expect(proposal.frame.entities.location).toEqual(['minsk'])
      expect(proposal.understood.join(' · ')).toContain('PM10')
    }
  })

  it('metric: unknown — исход правил остаётся', () => {
    expect(validateProposal(raw({ metric: 'unknown' }))).toBeNull()
  })

  it('показателя нет в каталоге — рамка отброшена', () => {
    expect(validateProposal(raw({ metric: 'no.such_metric' }))).toBeNull()
  })

  it('действие не поддерживается показателем — рамка отброшена', () => {
    expect(validateProposal(raw({ aggregate: 'best_time' }))).toBeNull()
  })

  it('период недопустим (lastDays без дней) — рамка отброшена', () => {
    expect(
      validateProposal(
        raw({ period: { kind: 'lastDays', days: null, weekday: null, year: null, month: null } }),
      ),
    ).toBeNull()
  })

  it('неразрешённая сущность — отказ', () => {
    const proposal = validateProposal(raw({ entities: ['Марс'] }))
    expect(proposal?.kind).toBe('refuse')
    if (proposal?.kind === 'refuse') {
      expect(proposal.reason).toContain('Марс')
    }
  })

  it('вид сущности не потребляется показателем — рамка отброшена', () => {
    expect(validateProposal(raw({ metric: 'fx.rate', entities: ['Минск'] }))).toBeNull()
  })

  it('слова сущностей, которых нет в словарях, находятся', () => {
    expect(unresolvedEntityWords(['Минск', ' Варшава '])).toHaveLength(0)
    expect(unresolvedEntityWords(['Атлантида'])).toEqual(['Атлантида'])
    // Наполнители и служебные — не сущности.
    expect(unresolvedEntityWords(['пожалуйста'])).toHaveLength(0)
  })

  it('ограждение: рамка обязана объяснять вопрос', () => {
    // «какая музыка сейчас популярна» — музыка не из описания ленты: рамка чужая.
    expect(
      validateProposal(
        raw({ metric: 'hn.stories', entities: [] }),
        'какая музыка сейчас популярна',
      ),
    ).toBeNull()
    // Слово описания («пыль» у PM10) плюс разрешённая сущность — рамка проходит.
    expect(
      validateProposal(
        raw({ metric: 'air.pm10', entities: ['Минск'] }),
        'сколько пыли в минске сейчас',
      ),
    ).not.toBeNull()
  })

  it('слово сущности с несколькими владельцами модель не угадывает', () => {
    // «крона» — пять владельцев: остаётся уточнение правил, а не чужой выбор.
    expect(
      validateProposal(raw({ metric: 'fx.rate', entities: ['крона'] }), 'курс кроны к евро'),
    ).toBeNull()
    // Полная подпись однозначна — рамка проходит.
    expect(
      validateProposal(
        raw({ metric: 'fx.rate', entities: ['норвежская крона'] }),
        'курс норвежской кроны к евро',
      ),
    ).not.toBeNull()
  })
})

describe('второе мнение: доступность и кэш', () => {
  it('рамка приходит через фейковый сервис и кэшируется по вопросу', async () => {
    const question = 'курс франка сегодня уточни'
    // Морфология объясняет глагол ограждению («уточни» — не содержание).
    installMorphFake(question, [
      { token: 'уточни', lemma: 'уточнить', pos: 'VERB', tags: {}, score: 0.99, alt: [] },
    ])
    let calls = 0
    setLlmFetch(async (input) => {
      const url = String(input)
      if (url.includes('/health')) {
        return new Response('{}', { status: 200 })
      }
      calls += 1
      return chatResponse(raw({ metric: 'fx.rate', entities: ['франк'] }))
    })
    const first = await llmSecondOpinion(question)
    expect(first?.kind).toBe('frame')
    const second = await llmSecondOpinion(question)
    expect(second?.kind).toBe('frame')
    expect(calls).toBe(1)
  })

  it('модель недоступна — null, исход правил остаётся', async () => {
    setLlmFetch(async () => {
      throw new Error('offline')
    })
    expect(await llmSecondOpinion('вопрос')).toBeNull()
  })

  it('сервис отвечает неизвестным JSON — null', async () => {
    setLlmFetch(async (input) => {
      const url = String(input)
      if (url.includes('/health')) {
        return new Response('{}', { status: 200 })
      }
      return new Response('не json', { status: 200 })
    })
    expect(await llmSecondOpinion('вопрос')).toBeNull()
  })
})

describe('resolveAsk: модель отвечает на уточнении и не трогает отказ', () => {
  it('уточнение правил уходит модели — ответ с source: llm', async () => {
    setLlmFetch(async (input) => {
      const url = String(input)
      if (url.includes('/health')) {
        return new Response('{}', { status: 200 })
      }
      return chatResponse(
        raw({
          metric: 'air.pm25',
          aggregate: 'last',
          period: { kind: 'now', days: null, weekday: null, year: null, month: null },
          entities: ['Минск'],
        }),
      )
    })
    const wasLlm = FEATURES.llm
    const wasMorph = FEATURES.morph
    const wasSemantic = FEATURES.semantic
    FEATURES.llm = true
    FEATURES.morph = true
    FEATURES.semantic = false
    try {
      const asking = await resolveAsk('сколько пыли в воздухе сейчас')
      expect(asking.outcome).toBe('ANSWER')
      expect(asking.frame?.metric).toBe('air.pm25')
      expect(asking.decision).toContain('"source":"llm"')
    } finally {
      FEATURES.llm = wasLlm
      FEATURES.morph = wasMorph
      FEATURES.semantic = wasSemantic
    }
  })

  it('отказ правил модель не отменяет — чужая сущность остаётся отказом', async () => {
    let chatCalls = 0
    setLlmFetch(async (input) => {
      const url = String(input)
      if (url.includes('/health')) {
        return new Response('{}', { status: 200 })
      }
      chatCalls += 1
      return chatResponse(raw({ metric: 'weather.temperature', entities: ['Лиссабон'] }))
    })
    const wasLlm = FEATURES.llm
    FEATURES.llm = true
    try {
      const asking = await resolveAsk('какая температура в Лиссабоне сейчас')
      expect(asking.outcome).toBe('REFUSE')
      expect(chatCalls).toBe(0)
    } finally {
      FEATURES.llm = wasLlm
    }
  })
})
