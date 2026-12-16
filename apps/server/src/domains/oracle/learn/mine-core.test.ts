/**
 * Шахта Femida (ADR-014): журнал неотвеченных вопросов → кандидаты.
 * Пороги честности проверяются на живом каталоге: значения сущностей и слова
 * показателей берутся из реестра, а не из выдуманных словарей.
 */
import { describe, expect, it } from 'vitest'
import { ENTITY_VALUES } from '../catalog.js'
import { EMPTY_LEARNED, type LearnedLayer } from './learned.js'
import {
  carryStatuses,
  extractOre,
  mineCandidates,
  type LearnCandidate,
  type MinerRow,
} from './mine-core.js'

const location = ENTITY_VALUES.location[0]!
/** Опечатка в подписи места: близко к словарю, но не узнаётся решателем. */
const typoForm = `${location.label.toLowerCase()}х`
/** Двойная опечатка в «температура»: основа другая, триграммы близкие. */
const tempTypo = 'тмпература'
/** Экономика с длинной подписью — для падежной формы с запасом близости. */
const longEconomy = ENTITY_VALUES.economy.find((entry) => entry.label.length >= 8)!

const row = (overrides: Partial<MinerRow>): MinerRow => ({
  question: 'вопрос',
  outcome: 'REFUSE',
  metric: null,
  unexplained: null,
  unknownWord: null,
  unknownKind: null,
  ...overrides,
})

describe('шахта: формы сущности', () => {
  it('неизвестное слово, близкое к значению словаря, в двух вопросах — кандидат', () => {
    const rows = [
      row({
        question: `какая погода в ${typoForm}`,
        unknownWord: typoForm,
        unknownKind: 'location',
      }),
      row({
        question: `ветер в ${typoForm} завтра`,
        outcome: 'CLARIFY',
        unknownWord: typoForm,
        unknownKind: 'location',
      }),
    ]
    const result = mineCandidates(rows, EMPTY_LEARNED)
    expect(result.candidates).toHaveLength(1)
    const candidate = result.candidates[0]
    expect(candidate?.kind).toBe('entity_form')
    if (candidate?.kind === 'entity_form') {
      expect(candidate.value).toBe(location.value)
      expect(candidate.forms).toEqual([typoForm])
      expect(candidate.evidence.count).toBe(2)
      expect(candidate.evidence.questions).toHaveLength(2)
      expect(candidate.evidence.similarity).toBeGreaterThanOrEqual(0.45)
      expect(candidate.accepted).toBe(false)
      expect(candidate.applied).toBeNull()
    }
  })

  it('слово из одного вопроса — не кандидат', () => {
    const rows = [row({ unknownWord: typoForm, unknownKind: 'location' })]
    expect(mineCandidates(rows, EMPTY_LEARNED).candidates).toHaveLength(0)
  })

  it('неизвестное слово вдали от словаря — не кандидат', () => {
    const rows = [
      row({ unknownWord: 'турбулентность', unknownKind: 'location' }),
      row({ question: 'ещё раз', unknownWord: 'турбулентность', unknownKind: 'location' }),
    ]
    expect(mineCandidates(rows, EMPTY_LEARNED).candidates).toHaveLength(0)
  })

  it('уже выученная форма помечается дублем', () => {
    const learned: LearnedLayer = {
      version: 1,
      entityForms: [{ forms: [typoForm], kind: 'location', value: location.value }],
      metricWords: [],
    }
    const rows = [
      row({ unknownWord: typoForm, unknownKind: 'location' }),
      row({ question: 'ещё раз', unknownWord: typoForm, unknownKind: 'location' }),
    ]
    const result = mineCandidates(rows, learned)
    expect(result.candidates).toHaveLength(1)
    expect(result.candidates[0]?.applied).toBe('duplicate')
  })
})

describe('шахта: слова показателя', () => {
  it('консенсус вида: разные победители, один вид — падежная форма значения', () => {
    const form = `${longEconomy.label.toLowerCase()}ии`
    const rows = [
      row({
        question: `вопрос про ${form} первый`,
        outcome: 'CLARIFY',
        metric: 'owid.renewables_share',
        unexplained: [form],
      }),
      row({
        question: `вопрос про ${form} второй`,
        outcome: 'CLARIFY',
        metric: 'eurostat.electricity_price',
        unexplained: [form],
      }),
    ]
    const result = mineCandidates(rows, EMPTY_LEARNED)
    expect(result.candidates).toHaveLength(1)
    const candidate = result.candidates[0]
    expect(candidate?.kind).toBe('entity_form')
    if (candidate?.kind === 'entity_form') {
      expect(candidate.value).toBe(longEconomy.value)
      expect(candidate.forms).toEqual([form])
      expect(candidate.evidence.count).toBe(2)
      expect(candidate.evidence.similarity).toBeGreaterThanOrEqual(0.5)
    }
  })

  it('неразобранное слово с победителем в двух вопросах — кандидат', () => {
    const rows = [
      row({
        question: `какая ${tempTypo} в минске`,
        outcome: 'CLARIFY',
        metric: 'weather.temperature',
        unexplained: [tempTypo],
      }),
      row({
        question: `${tempTypo} за окном`,
        outcome: 'CLARIFY',
        metric: 'weather.temperature',
        unexplained: [tempTypo],
      }),
    ]
    const result = mineCandidates(rows, EMPTY_LEARNED)
    expect(result.candidates).toHaveLength(1)
    const candidate = result.candidates[0]
    expect(candidate?.kind).toBe('metric_word')
    if (candidate?.kind === 'metric_word') {
      expect(candidate.word).toBe(tempTypo)
      expect(candidate.metricId).toBe('weather.temperature')
      expect(candidate.evidence.count).toBe(2)
      expect(candidate.evidence.similarity).toBeGreaterThanOrEqual(0.45)
      expect(candidate.evidence.matchedWord).not.toBeNull()
    }
  })

  it('без победителя в журнале слово никому не приписывается', () => {
    const rows = [
      row({ question: `какая ${tempTypo}`, outcome: 'CLARIFY', unexplained: [tempTypo] }),
      row({ question: `${tempTypo} опять`, outcome: 'CLARIFY', unexplained: [tempTypo] }),
    ]
    expect(mineCandidates(rows, EMPTY_LEARNED).candidates).toHaveLength(0)
  })

  it('служебные, короткие и приветственные слова не копаются', () => {
    const rows = [
      row({ outcome: 'CLARIFY', unexplained: ['как', 'аэс', 'привет'] }),
      row({ question: 'ещё раз', outcome: 'CLARIFY', unexplained: ['как', 'аэс', 'привет'] }),
    ]
    expect(mineCandidates(rows, EMPTY_LEARNED).candidates).toHaveLength(0)
  })

  it('слово, уже узнанное основой показателя, — не кандидат', () => {
    const rows = [
      row({ outcome: 'CLARIFY', metric: 'weather.wind', unexplained: ['ветер'] }),
      row({
        question: 'ещё раз',
        outcome: 'CLARIFY',
        metric: 'weather.wind',
        unexplained: ['ветер'],
      }),
    ]
    expect(mineCandidates(rows, EMPTY_LEARNED).candidates).toHaveLength(0)
  })
})

describe('шахта: руда из причин старых строк', () => {
  it('«Не понял, как …» — слово читается из причины, колонок нет', () => {
    const ore = extractOre(
      row({
        question: 'безработица в литве за последний месяц',
        outcome: 'CLARIFY',
        metric: 'eurostat.unemployment',
        reason:
          'Не понял, как «месяц» относится к безработица по евростату. Спросите, например: «безработица по евростату сейчас»',
      }),
    )
    expect(ore.unexplained).toEqual(['месяц'])
    expect(ore.unknown).toEqual([])
  })

  it('«такого места нет в данных» — слово и вид читаются из причины', () => {
    const ore = extractOre(
      row({
        question: 'какая температура в париже сейчас',
        outcome: 'REFUSE',
        metric: null,
        reason: '«париже» — такого места нет в данных оракула',
      }),
    )
    expect(ore.unexplained).toEqual([])
    expect(ore.unknown).toEqual([{ word: 'париже', kind: 'location' }])
  })

  it('«такой страны нет» — вид неоднозначен: страна и экономика', () => {
    const ore = extractOre(
      row({
        question: 'ввп сан-марино',
        outcome: 'REFUSE',
        metric: null,
        reason: '«сан-марино» — такой страны нет в данных оракула',
      }),
    )
    expect(ore.unknown.map((item) => item.kind).sort()).toEqual(['country', 'economy'])
  })
})

describe('шахта: один вопрос — один голос', () => {
  it('повтор одного вопроса не создаёт частоту', () => {
    const rows = [
      row({
        question: 'какая погода в турбулентности',
        unknownWord: 'турбулентност',
        unknownKind: 'location',
      }),
      row({
        question: 'какая погода в турбулентности',
        unknownWord: 'турбулентност',
        unknownKind: 'location',
      }),
      row({
        question: 'какая погода в турбулентности',
        unknownWord: 'турбулентност',
        unknownKind: 'location',
      }),
    ]
    const result = mineCandidates(rows, EMPTY_LEARNED)
    expect(result.rows).toBe(1)
    expect(result.candidates).toHaveLength(0)
  })
})

describe('шахта: перенос пометок человека', () => {
  it('accepted и applied не стираются новым прогоном', () => {
    const rows = [
      row({ unknownWord: typoForm, unknownKind: 'location' }),
      row({ question: 'ещё раз', unknownWord: typoForm, unknownKind: 'location' }),
    ]
    const fresh = mineCandidates(rows, EMPTY_LEARNED).candidates
    const previous: LearnCandidate[] = fresh.map((candidate) => ({
      ...candidate,
      accepted: true,
      applied: 'applied',
    }))
    const carried = carryStatuses(previous, fresh)
    expect(carried[0]?.accepted).toBe(true)
    expect(carried[0]?.applied).toBe('applied')
  })
})
