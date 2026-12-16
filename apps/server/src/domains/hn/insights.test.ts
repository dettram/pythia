import { describe, expect, it } from 'vitest'

import {
  mostDiscussedInsight,
  newStoriesChangeInsight,
  weekPointsRecordInsight,
  pluralComments,
  pluralPoints,
  type HnDayCount,
  type HnStoryRef,
} from './insights.js'

function story(patch: Partial<HnStoryRef>): HnStoryRef {
  return {
    id: 1,
    title: 'Story',
    comments: 10,
    points: 100,
    createdAt: '2026-12-07T18:40:00Z',
    ...patch,
  }
}

describe('правила наблюдений ленты Hacker News', () => {
  it('самая обсуждаемая: числа в тексте и ссылка на историю', () => {
    const result = mostDiscussedInsight(
      story({ id: 42, title: 'Графовые базы', comments: 512, points: 346 }),
    )
    expect(result).not.toBeNull()
    expect(result?.kind).toBe('record')
    expect(result?.title).toContain('Графовые базы')
    expect(result?.detail).toContain('512 комментариев')
    expect(result?.detail).toContain('346 очков')
    // Время — «дата, время UTC», без оборота «по UTC».
    expect(result?.detail).toContain('7 декабря, 18:40 UTC')
    expect(result?.detail).not.toContain('по UTC')
    expect(result?.refId).toBe('42')
    expect(result?.significance).toBeCloseTo(Math.min(512 / 300, 1), 5)
  })

  it('склонение очков и комментариев', () => {
    expect(pluralPoints(321)).toBe('очко')
    expect(pluralPoints(346)).toBe('очков')
    expect(pluralPoints(2780)).toBe('очков')
    expect(pluralPoints(123)).toBe('очка')
    expect(pluralComments(526)).toBe('комментариев')
    expect(pluralComments(1)).toBe('комментарий')
  })

  it('самая обсуждаемая: нет данных — нет наблюдения', () => {
    expect(mostDiscussedInsight(null)).toBeNull()
    expect(mostDiscussedInsight(story({ title: '' }))).toBeNull()
  })

  it('изменение новых историй: неполный сегодняшний день исключается', () => {
    const byDay: HnDayCount[] = [
      { day: '2026-12-08', count: 12 },
      { day: '2026-12-07', count: 214 },
      { day: '2026-12-06', count: 189 },
    ]
    const result = newStoriesChangeInsight(byDay, '2026-12-08')
    expect(result?.observedAt).toBe('2026-12-07')
    expect(result?.detail).toContain('214')
    expect(result?.detail).toContain('189')
    expect(result?.detail).toContain('+13,2 %')
    // Один факт один раз: повторного оборота «…чем накануне» в деталях нет.
    expect(result?.detail).not.toContain('накануне')
    expect(result?.detail.match(/214/gu)).toHaveLength(1)
  })

  it('изменение новых историй: падение и нулевой предыдущий день', () => {
    const down = newStoriesChangeInsight(
      [
        { day: '2026-12-07', count: 100 },
        { day: '2026-12-06', count: 200 },
      ],
      '2026-12-08',
    )
    expect(down?.detail).toContain('−50,0 %')
    expect(newStoriesChangeInsight([{ day: '2026-12-07', count: 5 }], '2026-12-08')).toBeNull()
    expect(
      newStoriesChangeInsight(
        [
          { day: '2026-12-07', count: 5 },
          { day: '2026-12-06', count: 0 },
        ],
        '2026-12-08',
      ),
    ).toBeNull()
  })

  it('рекорд недели: очки попадают в заголовок и значимость', () => {
    const result = weekPointsRecordInsight(
      story({ id: 7, title: 'Федерация', points: 643, comments: 88 }),
    )
    expect(result?.title).toContain('Федерация')
    expect(result?.detail).toContain('643')
    // Окно называется по словарю: «за последние 7 дней», без «окно».
    expect(result?.detail).toContain('за последние 7 дней')
    expect(result?.detail).not.toContain('окно')
    expect(result?.refId).toBe('7')
    expect(result?.significance).toBeCloseTo(Math.min(643 / 500, 1), 5)
    expect(weekPointsRecordInsight(story({ points: 0 }))).toBeNull()
  })
})
