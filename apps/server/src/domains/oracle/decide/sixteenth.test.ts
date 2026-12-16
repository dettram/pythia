/**
 * Шестнадцатый круг — карта промахов обучающей части и живые остатки:
 * архив не отвечает о будущем; осадки без слов вероятности — сумма, о
 * прошлом — архив; «сила толчков» — магнитуда, счёт — «сколько»; «пик
 * тепла» — суточный максимум, «ночной холод» — минимум; словари ряда
 * (порывы, восход, закат, УФ, непогода, снег); соглашения корпуса по
 * действиям («в среднем», выходные прогноза, пары без сравнения).
 */

import { describe, expect, it } from 'vitest'
import type { Frame } from '../catalog.js'
import { decide } from './decide.js'
import { passGates } from './gates.js'

const outcomeOf = (question: string): string => passGates(decide(question)).outcome
const frameFull = (question: string): Frame | null => passGates(decide(question)).frame

describe('16.А архив не отвечает о будущем', () => {
  it('«из архива … на завтра» — уточнение с чипом прогноза', () => {
    const gate = passGates(decide('покажи из архива температуру в Вильнюсе на завтра'))
    expect(gate.outcome).toBe('clarify')
    expect(gate.reason ?? '').toContain('в архиве нет будущего')
    expect(gate.frame).toBeNull()
  })

  it('«по архиву на завтра» — то же уточнение', () => {
    expect(outcomeOf('температура на завтра по архиву')).toBe('clarify')
  })

  it('архив о прошлом отвечает как раньше', () => {
    expect(outcomeOf('архивная температура в Вильнюсе за 7 дней')).toBe('answer')
  })
})

describe('16.Б осадки: сумма без слов вероятности', () => {
  it('«осадки на ближайшие семь дней» — сумма прогноза', () => {
    const frame = frameFull('Осадков в Вильнюсе на ближайшие семь дней — каково значение')
    expect(frame?.metric).toBe('forecast.precipitation_sum')
    expect(frame?.aggregate).toBe('sum')
    expect(outcomeOf('осадки в Вильнюсе на ближайшие семь дней')).toBe('answer')
  })

  it('«сумма осадков за последние 10 дней» — архив с суммой', () => {
    const frame = frameFull('сумма осадков в Варшаве за последние 10 дней')
    expect(frame?.metric).toBe('weather.precipitation')
    expect(frame?.aggregate).toBe('sum')
  })

  it('«вероятность / будет ли дождь» — вероятность максимумом', () => {
    expect(frameFull('вероятность осадков на завтра')?.metric).toBe(
      'forecast.precipitation_probability',
    )
    expect(frameFull('будет ли дождь завтра')?.metric).toBe('forecast.precipitation_probability')
    expect(frameFull('вероятность осадков завтра')?.aggregate).toBe('max')
  })

  it('«снег» — осадки: завтра прогноз, вчера архив', () => {
    expect(frameFull('снег в среду')?.metric).toBe('forecast.precipitation_sum')
    expect(frameFull('снег вчера в Риге')?.metric).toBe('weather.precipitation')
  })

  it('«непогода» — осадки архива', () => {
    expect(frameFull('изменение непогоды за 30 дней')?.metric).toBe('weather.precipitation')
  })
})

describe('16.В сила толчков — магнитуда', () => {
  it('«сила толчков в Эквадоре за 14 дней» — магнитуда максимумом', () => {
    const frame = frameFull('сила толчков в Эквадоре за последние 14 дней')
    expect(frame?.metric).toBe('geo.magnitude')
    expect(frame?.aggregate).toBe('max')
    expect(outcomeOf('сила толчков в Эквадоре за последние 14 дней')).toBe('answer')
  })

  it('«у кого сила толчков выше всего» — рейтинг магнитуды', () => {
    const frame = frameFull('у кого сила толчков выше всего за 14 дней')
    expect(frame?.metric).toBe('geo.magnitude')
    expect(frame?.mode).toBe('rank')
    expect(outcomeOf('у кого сила толчков выше всего за 14 дней')).toBe('answer')
  })

  it('счёт — только «сколько толчков»', () => {
    expect(frameFull('сколько было землетрясений в японии за месяц')?.metric).toBe('geo.quakes')
  })
})

describe('16.Г пик тепла и ночной холод', () => {
  it('«пик тепла на три дня» — суточный максимум максимумом', () => {
    const frame = frameFull('Пик тепла на три дня — каково значение')
    expect(frame?.metric).toBe('forecast.temperature_max')
    expect(frame?.aggregate).toBe('max')
    expect(frame?.period).toEqual({ kind: 'nextDays', days: 3 })
    expect(outcomeOf('Пик тепла на три дня — каково значение')).toBe('answer')
  })

  it('«ночной холод на завтра» — суточный минимум минимумом', () => {
    const frame = frameFull('ночной холод на завтра')
    expect(frame?.metric).toBe('forecast.temperature_min')
    expect(frame?.aggregate).toBe('min')
  })

  it('«на три дня» — будущий период, не архив', () => {
    expect(frameFull('погода на три дня')?.period).toEqual({ kind: 'nextDays', days: 3 })
  })
})

describe('16.Д словари рядов и соглашения корпуса', () => {
  it('порывы, восход, закат, УФ — свои ряды прогноза', () => {
    expect(frameFull('порывы в Вильнюсе на ближайшие 5 дней')?.metric).toBe('forecast.wind_gusts')
    expect(frameFull('рассвет в Будапеште в ближайшие выходные')?.metric).toBe('forecast.sunrise')
    expect(frameFull('закат в Праге на ближайшие 7 дней')?.aggregate).toBe('last')
    expect(frameFull('ультрафиолет в Вене на выходных')?.metric).toBe('forecast.uv_index')
    expect(frameFull('какой уровень порывов в Вене на завтра')?.metric).toBe('forecast.wind_gusts')
  })

  it('«в среднем» — среднее даже у канона-суммы', () => {
    expect(frameFull('популярность русской Википедии за десять дней в среднем')?.aggregate).toBe(
      'avg',
    )
    expect(frameFull('просмотры википедии за 10 дней')?.aggregate).toBe('sum')
  })

  it('пара городов без слов сравнения — одна рамка, не сравнение', () => {
    const frame = frameFull('температура в Риге и в Варшаве за 7 дней')
    expect(frame?.mode).not.toBe('compare')
    expect(frame?.entities.location).toEqual(['riga', 'warsaw'])
    expect(frameFull('что дороже — доллар или евро')?.mode).toBe('compare')
  })

  it('«люди в сети» — пользователи интернета', () => {
    expect(frameFull('минимум людей в сети в 2024 году')?.metric).toBe('owid.internet_users')
  })

  it('«зелёность» и «чистая энергия»: факт, доля и прогноз', () => {
    expect(frameFull('чистая энергия сейчас')?.metric).toBe('energy.intensity')
    expect(frameFull('изменение чистой энергии в 2024 году')?.metric).toBe('owid.renewables_share')
    expect(frameFull('зелёное окно на завтра в среднем')?.metric).toBe('energy.intensity_forecast')
    expect(frameFull('лучшее время по углеродоёмкости за 90 дней')?.aggregate).toBe('best_time')
    expect(frameFull('когда пришёлся пик чистоты энергии сегодня')?.aggregate).toBe('max')
  })

  it('«история стала топом» — канон ленты (запись); «обсуждали по теме история» — комментарии с темой', () => {
    expect(frameFull('какая история стала топом за три дня')?.metric).toBe('hn.stories')
    const frame = frameFull('что активнее всего обсуждали по теме история за 90 дней')
    expect(frame?.metric).toBe('hn.comments')
    expect(frame?.entities.topic).toEqual(['история'])
    expect(frameFull('топ новые истории сегодня')?.metric).toBe('hn.stories')
  })

  it('«грязи» и «пыльца» — PM10, «пыль» — PM2,5', () => {
    expect(frameFull('максимум грязи в воздухе в Хельсинки сегодня')?.metric).toBe('air.pm10')
    expect(frameFull('пыльца в воздухе в Минске')?.metric).toBe('air.pm10')
    expect(frameFull('пыль в воздухе в Варшаве')?.metric).toBe('air.pm25')
  })

  it('«изменение численности населения» — динамика, голая пара стран без сравнения', () => {
    const frame = frameFull(
      'изменение численности населения по стране Болгария и Эстония в июне 2025',
    )
    expect(frame?.metric).toBe('macro.population')
    expect(frame?.aggregate).toBe('change')
    expect(frame?.mode).not.toBe('compare')
  })

  it('«пик генерации угля и импорта» — максимум по двум топливам, не сравнение', () => {
    const frame = frameFull('какой пик генерации угля и импорта за последние 14 дней')
    expect(frame?.metric).toBe('energy.fuel_share')
    expect(frame?.aggregate).toBe('max')
    expect(frame?.mode).not.toBe('compare')
  })
})
