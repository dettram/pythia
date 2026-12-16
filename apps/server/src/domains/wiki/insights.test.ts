import { describe, expect, it } from 'vitest'

import {
  mostReadInsight,
  strongestGrowthInsight,
  trackedDaysInsight,
  articleLabel,
  projectLabel,
  pluralDays,
} from './insights.js'

describe('правила наблюдений вики-просмотров', () => {
  it('самая читаемая статья дня: просмотры и переход на статью', () => {
    const result = mostReadInsight({
      project: 'en.wikipedia',
      article: 'Main_Page',
      views: 3708599,
      date: '2026-12-07',
    })
    expect(result?.title).toContain('7 декабря')
    // Подчёркиваний в тексте нет, Main Page — по-русски.
    expect(result?.title).toContain('Главная страница')
    expect(result?.title).not.toContain('_')
    expect(result?.refLabel).toBe('Главная страница')
    expect(result?.detail).toContain('3 708 599')
    // Проект — по словарю, не «en.wikipedia».
    expect(result?.detail).toContain('английский раздел Википедии')
    expect(result?.detail).not.toContain('en.wikipedia')
    // Идентификатор остаётся сырым — по нему строится переход.
    expect(result?.refId).toBe('en.wikipedia::Main_Page')
    expect(mostReadInsight(null)).toBeNull()
  })

  it('словари: подчёркивания и неизвестный проект — как в данных', () => {
    expect(articleLabel('Jontay_Porter')).toBe('Jontay Porter')
    expect(articleLabel('Zenit_(basketball)')).toBe('Zenit (basketball)')
    expect(articleLabel('Main_Page')).toBe('Главная страница')
    expect(projectLabel('ru.wikipedia')).toBe('русский раздел Википедии')
    expect(projectLabel('de.wikipedia')).toBe('de.wikipedia')
  })

  it('сильнейший рост: процент и оба дня в деталях', () => {
    const result = strongestGrowthInsight({
      project: 'ru.wikipedia',
      article: 'Землетрясение',
      prev: 6600,
      curr: 12300,
      date: '2026-12-07',
      prevDate: '2026-12-06',
    })
    expect(result?.title).toContain('+86,4 %')
    expect(result?.detail).toContain('12 300')
    expect(result?.detail).toContain('6 600')
    // Проект в деталях — по словарю.
    expect(result?.detail).toContain('русский раздел Википедии')
    expect(result?.detail).not.toContain('ru.wikipedia')
    expect(result?.significance).toBeCloseTo(0.864, 3)
  })

  it('сильнейший рост: падение и нулевая база наблюдения не дают', () => {
    expect(
      strongestGrowthInsight({
        project: 'en.wikipedia',
        article: 'A',
        prev: 1000,
        curr: 900,
        date: '2026-12-07',
        prevDate: '2026-12-06',
      }),
    ).toBeNull()
    expect(
      strongestGrowthInsight({
        project: 'en.wikipedia',
        article: 'A',
        prev: 0,
        curr: 100,
        date: '2026-12-07',
        prevDate: '2026-12-06',
      }),
    ).toBeNull()
  })

  it('сколько дней отслеживается и склонение', () => {
    const result = trackedDaysInsight({ days: 6, firstDate: '2026-12-02', lastDate: '2026-12-07' })
    expect(result?.title).toBe('Просмотры отслеживаются 6 дней')
    expect(result?.detail).toBe('Сбор просмотров ведётся с 2 декабря по 7 декабря')
    expect(result?.detail).not.toContain('Окно коллекции')
    expect(trackedDaysInsight({ days: 0, firstDate: null, lastDate: null })).toBeNull()
    expect(pluralDays(1)).toBe('день')
    expect(pluralDays(3)).toBe('дня')
    expect(pluralDays(11)).toBe('дней')
    expect(pluralDays(21)).toBe('день')
  })
})
