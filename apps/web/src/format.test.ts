import { describe, expect, it } from 'vitest'
import {
  formatDataUntil,
  formatDate,
  formatCount,
  formatDuration,
  formatFraction,
  formatLocationTime,
  formatRelativeTime,
  formatTimeAgo,
} from './format'

const POINTS: [string, string, string] = ['очко', 'очка', 'очков']

describe('formatCount', () => {
  it('выбирает форму «один»', () => {
    expect(formatCount(1, POINTS)).toBe('1 очко')
    expect(formatCount(21, POINTS)).toBe('21 очко')
  })

  it('выбирает форму «мало»', () => {
    expect(formatCount(2, POINTS)).toBe('2 очка')
    expect(formatCount(22, POINTS)).toBe('22 очка')
  })

  it('выбирает форму «много»', () => {
    expect(formatCount(5, POINTS)).toBe('5 очков')
    expect(formatCount(11, POINTS)).toBe('11 очков')
    expect(formatCount(25, POINTS)).toBe('25 очков')
  })
})

describe('formatFraction', () => {
  it('форматирует дробное число с запятой и фиксированной точностью', () => {
    expect(formatFraction(12.34)).toBe('12,3')
    // Отрицательные — с типографским минусом, а не дефисом.
    expect(formatFraction(-2.1)).toBe('−2,1')
    expect(formatFraction(5.7, 0)).toBe('6')
  })

  it('пустое значение заменяет прочерком', () => {
    expect(formatFraction(null)).toBe('—')
  })
})

describe('formatLocationTime', () => {
  it('форматирует локальное время локации без сдвига пояса', () => {
    expect(formatLocationTime('2026-12-07T13:00')).toBe('7 дек, 13:00')
    expect(formatLocationTime('2024-01-01T09:05')).toBe('1 янв, 09:05')
  })

  it('переваривает секунды и пустые значения', () => {
    expect(formatLocationTime('2025-03-08T22:30:00')).toBe('8 мар, 22:30')
    expect(formatLocationTime(null)).toBe(null)
    expect(formatLocationTime('мусор')).toBe(null)
  })
})

describe('formatDate', () => {
  it('дату без времени из БД показывает как есть, без сдвига пояса', () => {
    expect(formatDate('2026-11-30')).toBe('30 ноя')
    expect(formatDate('2024-01-01')).toBe('1 янв')
  })

  it('переваривает время в хвосте и пустые значения', () => {
    expect(formatDate('2025-03-08T00:00:00Z')).toBe('8 мар')
    expect(formatDate(null)).toBe(null)
    expect(formatDate('мусор')).toBe(null)
  })
})

describe('formatRelativeTime', () => {
  const now = new Date('2026-12-08T12:00:00')

  it('только что и минуты с правильным склонением', () => {
    expect(formatRelativeTime('2026-12-08T11:59:30', now)).toBe('только что')
    expect(formatRelativeTime('2026-12-08T11:55:00', now)).toBe('5 минут назад')
    expect(formatRelativeTime('2026-12-08T11:59:00', now)).toBe('1 минуту назад')
    expect(formatRelativeTime('2026-12-08T11:02:00', now)).toBe('58 минут назад')
  })

  it('часы с правильным склонением', () => {
    expect(formatRelativeTime('2026-12-08T10:00:00', now)).toBe('2 часа назад')
    expect(formatRelativeTime('2026-12-08T11:00:00', now)).toBe('1 час назад')
    expect(formatRelativeTime('2026-12-08T05:00:00', now)).toBe('7 часов назад')
  })

  it('вчера — по календарным суткам, даже когда прошло больше 24 часов', () => {
    // Больше суток назад, но календарно — вчера: «вчера», а не «30 часов назад».
    expect(formatRelativeTime('2026-12-07T06:00:00', now)).toBe('вчера')
    expect(formatRelativeTime('2026-12-07T00:30:00', now)).toBe('вчера')
    // А вчера вечером (меньше суток) — честные часы.
    expect(formatRelativeTime('2026-12-07T18:00:00', now)).toBe('18 часов назад')
  })

  it('дни назад до недели', () => {
    expect(formatRelativeTime('2026-12-06T12:00:00', now)).toBe('2 дня назад')
    expect(formatRelativeTime('2026-12-02T15:00:00', now)).toBe('6 дней назад')
  })

  it('будущее, старше недели и мусор — null (вызывающий покажет абсолютное время)', () => {
    expect(formatRelativeTime('2026-12-08T12:30:00', now)).toBe(null)
    expect(formatRelativeTime('2026-11-30T12:00:00', now)).toBe(null)
    expect(formatRelativeTime('мусор', now)).toBe(null)
    expect(formatRelativeTime(null, now)).toBe(null)
  })
})

describe('formatTimeAgo', () => {
  const now = new Date('2026-12-08T12:00:00')

  it('свежее время — относительно, старое и будущее — абсолютно', () => {
    expect(formatTimeAgo('2026-12-08T11:55:00', now)).toBe('5 минут назад')
    // Формат formatDateTime («дд.мм, чч:мм») независимо от пояса машины.
    expect(formatTimeAgo('2026-11-30T12:00:00', now)).toMatch(/^\d{2}\.\d{2}, \d{2}:\d{2}$/)
    expect(formatTimeAgo(null, now)).toBe(null)
  })
})

describe('formatDuration', () => {
  it('миллисекунды, секунды и минуты', () => {
    expect(formatDuration(null)).toBe('—')
    expect(formatDuration(0)).toBe('0 мс')
    expect(formatDuration(840)).toBe('840 мс')
    expect(formatDuration(2400)).toBe('2,4 с')
    expect(formatDuration(60000)).toBe('1 мин')
    expect(formatDuration(65000)).toBe('1 мин 5 с')
  })

  it('часы', () => {
    expect(formatDuration(3_600_000)).toBe('1 ч')
    expect(formatDuration(4_320_000)).toBe('1 ч 12 мин')
  })
})

describe('formatDataUntil', () => {
  it('дневные источники — дата, почасовые — «день, время» без сдвига пояса', () => {
    expect(formatDataUntil('2026-12-07')).toBe('7 дек')
    expect(formatDataUntil('2026-12-07T23:00')).toBe('7 дек, 23:00')
    expect(formatDataUntil('2026-12-08T09:05')).toBe('8 дек, 09:05')
  })

  it('значение с поясом — абсолютный момент в местном времени, пустое — null', () => {
    // Формат formatDateTime («дд.мм, чч:мм») независимо от пояса машины.
    expect(formatDataUntil('2026-12-10T06:30Z')).toMatch(/^\d{2}\.\d{2}, \d{2}:\d{2}$/)
    expect(formatDataUntil(null)).toBe(null)
    expect(formatDataUntil('мусор')).toBe('мусор')
  })
})
