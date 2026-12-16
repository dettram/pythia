/**
 * Одиннадцатый круг — пробелы из тренировочного корпуса и живых проб:
 * вопрос о записи — режим записи, а не рейтинга; бытовые слова объяснены;
 * «да/нет» об изменении отвечает; «чего/сравни» — не неизвестное топливо;
 * кроны и доллары узнаются по полной подписи; перехваты чужих величин
 * закрыты; повседневные слова описаний отвечают.
 */

import { describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const outcomeOf = (question: string): string => passGates(decide(question)).outcome
const frameFull = (question: string): Frame | null => passGates(decide(question)).frame

describe('11.1 запись — режим записи, не рейтинга', () => {
  it('«самая популярная статья английской Википедии сейчас — какая» — запись', () => {
    const frame = frameFull('самая популярная статья английской Википедии сейчас — какая')
    expect(frame?.metric).toBe('wiki.views')
    expect(frame?.aggregate).toBe('top')
    expect(frame?.mode).toBe('value')
    expect(outcomeOf('самая популярная статья английской Википедии сейчас — какая')).toBe('answer')
  })

  it('«какую статью читают больше всего» — запись, не рейтинг проекта', () => {
    const frame = frameFull('какую статью читают больше всего английской Википедии за 90 дней')
    expect(frame?.aggregate).toBe('top')
    expect(frame?.mode).toBe('value')
  })

  it('«какое землетрясение самое мощное» — запись события', () => {
    const frame = frameFull('какое землетрясение самое мощное за тридцать дней')
    expect(frame?.metric).toBe('geo.magnitude')
    expect(frame?.aggregate).toBe('top')
    expect(frame?.mode).toBe('value')
  })

  it('рейтинг сущностей жив: счёт событий по странам — rank', () => {
    expect(frameFull('где за неделю было больше всего землетрясений')?.mode).toBe('rank')
  })
})

describe('11.2 слова обязаны быть объяснёнными', () => {
  it('«уровень», «периодом», «велико» не необъяснённые', () => {
    expect(decide('вырос ли уровень градусов в Варшаве и в Киеве').unexplainedContent).toEqual([])
    expect(
      decide('насколько изменился курс доллара по сравнению с предыдущим периодом')
        .unexplainedContent,
    ).toEqual([])
    expect(decide('насколько велико изменение курса доллара').unexplainedContent).toEqual([])
    expect(decide('как сильно изменился курс доллара').unexplainedContent).toEqual([])
  })

  it('«слушай» и «будь добр» — вежливость, вопрос отвечает', () => {
    expect(outcomeOf('слушай, сколько градусов в Минске')).toBe('answer')
    expect(outcomeOf('будь добр, какой курс доллара')).toBe('answer')
  })

  it('«самая горячая история» — очки ленты записью', () => {
    const frame = frameFull('самая горячая история на хн')
    expect(frame?.metric).toBe('hn.points')
    expect(frame?.aggregate).toBe('top')
  })
})

describe('11.3 «да/нет» об изменении — отвечает', () => {
  it('«подешевела ли исландская крона в 2025 году» — курс, изменение', () => {
    const frame = frameFull('подешевела ли исландская крона в 2025 году')
    expect(frame?.metric).toBe('fx.rate')
    expect(frame?.aggregate).toBe('change')
    expect(outcomeOf('подешевела ли исландская крона в 2025 году')).toBe('answer')
  })

  it('«стало ли велосипедов больше за неделю» — изменение', () => {
    const frame = frameFull('стало ли велосипедов больше за неделю')
    expect(frame?.metric).toBe('oslo.bikes_available')
    expect(frame?.aggregate).toBe('change')
    expect(outcomeOf('стало ли велосипедов больше за неделю')).toBe('answer')
  })

  it('«вырос ли уровень градусов» — температура, изменение', () => {
    const frame = frameFull('вырос ли уровень градусов в Варшаве и в Киеве в ноябре 2026')
    expect(frame?.metric).toBe('weather.temperature')
    expect(frame?.aggregate).toBe('change')
    expect(outcomeOf('вырос ли уровень градусов в Варшаве и в Киеве в ноябре 2026')).toBe('answer')
  })
})

describe('11.4 сравнение — местоимения не неизвестное топливо', () => {
  it('«чего в сети больше — угля или прочего» — сравнение видов', () => {
    const frame = frameFull('чего в сети больше — угля или прочего за неделю')
    expect(frame?.metric).toBe('energy.fuel_share')
    expect(frame?.mode).toBe('compare')
    expect(frame?.entities.fuel).toEqual(['coal', 'other'])
    expect(outcomeOf('чего в сети больше — угля или прочего за неделю')).toBe('answer')
  })

  it('«сравни доли топлива» — сравнение всех значений', () => {
    const frame = frameFull('сравни доли топлива за последние 14 дней')
    expect(frame?.metric).toBe('energy.fuel_share')
    expect(frame?.mode).toBe('compare')
    expect(outcomeOf('сравни доли топлива за последние 14 дней')).toBe('answer')
  })

  it('«что преобладает в генерации: солнца или ветра» — доля топлива', () => {
    const frame = frameFull('что преобладает в генерации: солнца или ветра за последние 30 дней')
    expect(frame?.metric).toBe('energy.fuel_share')
    expect(frame?.entities.fuel).toEqual(['solar', 'wind'])
    expect(outcomeOf('что преобладает в генерации: солнца или ветра за последние 30 дней')).toBe(
      'answer',
    )
  })
})

describe('11.5 многословные названия валют — по полной подписи', () => {
  it('«что дороже — норвежская крона или датская крона» — пара валют', () => {
    const frame = frameFull('что дороже — норвежская крона или датская крона сегодня')
    expect(frame?.metric).toBe('fx.rate')
    expect(frame?.mode).toBe('compare')
    expect(frame?.entities.currency).toEqual(['NOK', 'DKK'])
    expect(outcomeOf('что дороже — норвежская крона или датская крона сегодня')).toBe('answer')
  })

  it('«подешевела ли исландская крона» — курс, не продолжительность жизни', () => {
    expect(frameFull('подешевела ли исландская крона в 2025 году')?.metric).toBe('fx.rate')
  })

  it('слово-омоним без уточнения — уточнение со списком валют', () => {
    const gate = passGates(decide('сколько стоит крона'))
    expect(gate.outcome).toBe('clarify')
    expect(gate.known.length).toBeGreaterThan(1)
  })
})

describe('11.6 перехваты чужих величин закрыты', () => {
  it('«активность солнца» — пятна, не топливо «солнце»', () => {
    const frame = frameFull('вырос ли уровень активности солнца за последние 10 дней')
    expect(frame?.metric).toBe('space.sunspots')
    expect(frame?.aggregate).toBe('change')
    expect(outcomeOf('вырос ли уровень активности солнца за последние 10 дней')).toBe('answer')
  })

  it('«уровень тепла» — температура воздуха, не безработица', () => {
    expect(frameFull('насколько изменился уровень тепла за 7 дней')?.metric).toBe(
      'weather.temperature',
    )
  })

  it('«уровень тепла» в двух городах — сравнение отвечает', () => {
    expect(outcomeOf('вырос ли уровень градусов в Варшаве и в Киеве в ноябре 2026')).toBe('answer')
  })
})

describe('11.7 повседневные слова описаний отвечают', () => {
  it('«сколько велосипедов свободно» и «велики напрокат» — велопрокат', () => {
    expect(frameFull('сколько велосипедов свободно в Осло')?.metric).toBe('oslo.bikes_available')
    expect(frameFull('где пустые места в Осло')?.metric).toBe('oslo.docks_free')
  })

  it('«АЭС во Франции» — доля атомной энергетики страны', () => {
    expect(frameFull('какая доля АЭС во Франции')?.metric).toBe('owid.nuclear_share')
  })

  it('«когда обновлялись данные» — свежесть данных', () => {
    expect(frameFull('когда обновлялись данные')?.metric).toBe('meta.last_run')
  })

  it('«пятна на солнце» — солнечные пятна', () => {
    expect(frameFull('какие пятна на солнце сейчас')?.metric).toBe('space.sunspots')
  })
})
