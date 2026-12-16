import { describe, expect, it } from 'vitest'

import {
  ARCHIVE_DAYS,
  archiveDayChoice,
  changeCaption,
  differenceCaption,
  periodChangePct,
  periodDelta,
  periodPhrase,
  sparkAreaPath,
  sparkGeometry,
  sparkPath,
  SPARK_PAD,
  TREND_WINDOW_DAYS,
  type TrendPoint,
} from './trends'

function series(values: Array<number | null>): TrendPoint[] {
  return values.map((value, index) => ({
    day: `2026-12-${String(index + 1).padStart(2, '0')}`,
    value,
  }))
}

describe('изменение к предыдущему периоду', () => {
  it('растущий ряд даёт плюс против предыдущей недели', () => {
    // 7 дней по 100, предыдущие 7 по 63 → +58,7 %, как в примере ведущего.
    const values = [...Array.from({ length: 7 }, () => 63), ...Array.from({ length: 7 }, () => 100)]
    const points: TrendPoint[] = values.map((value, index) => ({
      day: `2026-11-${String(index + 1).padStart(2, '0')}`,
      value,
    }))
    const pct = periodChangePct(points, TREND_WINDOW_DAYS, '2026-11-15')
    expect(pct).toBeCloseTo(58.7, 0)
  })

  it('равные ряды дают ноль', () => {
    const points = series([5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5])
    expect(periodChangePct(points, TREND_WINDOW_DAYS, '2026-12-15')).toBe(0)
  })

  it('нет предыдущего окна — данных мало', () => {
    expect(periodChangePct(series([100, 120, 140]), TREND_WINDOW_DAYS, '2026-12-04')).toBeNull()
    expect(periodChangePct([], TREND_WINDOW_DAYS, '2026-12-15')).toBeNull()
  })

  it('пустые дни ряда не обнуляют среднее', () => {
    const points = series([10, null, 10, 10, 10, 10, 10, 20, null, 20, 20, 20, 20, 20])
    expect(periodChangePct(points, TREND_WINDOW_DAYS, '2026-12-15')).toBeCloseTo(100, 5)
  })

  it('окна отсчитываются от последнего дня данных, а не от сегодня', () => {
    // Ряд 20 дней заканчивается 20 декабря: последнее окно — 14–20 число.
    const points = series(Array.from({ length: 20 }, (_, index) => index + 1))
    // Средние 17 и 10 → +70 %.
    expect(periodChangePct(points, TREND_WINDOW_DAYS, '2026-12-21')).toBeCloseTo(70, 0)
  })

  it('сегодняшний неполный день не входит в сравнение', () => {
    // 14 ровных дней и сегодня с выбросом: день ещё идёт, цифру он двигать не должен.
    const points = [
      ...series(Array.from({ length: 14 }, () => 5)),
      { day: '2026-12-15', value: 1000 },
    ]
    expect(periodChangePct(points, TREND_WINDOW_DAYS, '2026-12-15')).toBe(0)
    expect(periodDelta(points, TREND_WINDOW_DAYS, '2026-12-15')).toBe(0)
  })

  it('дни после сегодня (прогноз) не влияют', () => {
    const points = [
      ...series(Array.from({ length: 14 }, () => 5)),
      { day: '2026-12-16', value: 900 },
    ]
    expect(periodChangePct(points, TREND_WINDOW_DAYS, '2026-12-15')).toBe(0)
  })

  it('неделя против одного дня — не сравнение: в окне нужно не меньше пяти дней из семи', () => {
    const grow = (length: number) => series(Array.from({ length }, (_, index) => 100 + index))
    // 8 завершённых дней: текущее окно полно, в предыдущем один день.
    expect(periodChangePct(grow(8), TREND_WINDOW_DAYS, '2026-12-09')).toBeNull()
    // 11 дней: в предыдущем окне 4 из 7 — рано.
    expect(periodChangePct(grow(11), TREND_WINDOW_DAYS, '2026-12-12')).toBeNull()
    // 12 дней: в предыдущем окне 5 из 7 — сравнение честное (так идёт ряд курсов: рабочие дни).
    expect(periodChangePct(grow(12), TREND_WINDOW_DAYS, '2026-12-13')).not.toBeNull()
  })

  it('ряд только по рабочим дням (курсы) сравнивается: пять дней из семи — заполненное окно', () => {
    const values = Array.from({ length: 28 }, (_, index) =>
      index % 7 >= 5 ? null : 100 + Math.floor(index / 7),
    )
    const pct = periodChangePct(series(values), TREND_WINDOW_DAYS, '2026-12-29')
    // Последняя неделя по 103 против предыдущей по 102 → +1,0 %.
    expect(pct).toBeCloseTo(0.98, 1)
  })
})

describe('геометрия графика', () => {
  // Поля: по бокам 2, сверху 8, снизу 6 — при высоте 30 шкала занимает 16 пикселей.
  const top = SPARK_PAD.top
  const bottom = 30 - SPARK_PAD.bottom

  it('раскладывает завершённые значения между минимумом и максимумом', () => {
    const { coords, runs, liveIndex } = sparkGeometry(series([0, 50, 100]), 102, 30)
    expect(coords[0]).toEqual({ x: 2, y: bottom })
    expect(coords[1]).toEqual({ x: 51, y: (top + bottom) / 2 })
    expect(coords[2]).toEqual({ x: 100, y: top })
    expect(runs).toHaveLength(1)
    expect(liveIndex).toBeNull()
  })

  it('текущий день не входит в тренд: шкала — по завершённым дням, сам он отдельной точкой', () => {
    const points = series([100, 110, 5])
    const { coords, runs, liveIndex } = sparkGeometry(points, 102, 30, '2026-12-03')
    expect(liveIndex).toBe(2)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toHaveLength(2)
    expect(coords[0]?.y).toBe(bottom)
    expect(coords[1]?.y).toBe(top)
    // неполное значение ниже любого завершённого дня — у основания, не за полями
    expect(coords[2]?.y).toBe(bottom)
  })

  it('пустой день рвёт линию на участки, а не прижимает к полу', () => {
    const { coords, runs } = sparkGeometry(series([10, null, 30]), 102, 30)
    expect(coords[0]).not.toBeNull()
    expect(coords[1]).toBeNull()
    expect(coords[2]).not.toBeNull()
    expect(runs).toHaveLength(2)
  })

  it('одинаковые значения идут по середине', () => {
    for (const coord of sparkGeometry(series([7, 7, 7]), 102, 30).coords) {
      expect(coord?.y).toBe((top + bottom) / 2)
    }
  })

  it('стабильная величина не растягивается в драму: размах меньше 6 % остаётся у середины', () => {
    for (const coord of sparkGeometry(series([100, 100.5, 100.2]), 102, 30).coords) {
      expect(Math.abs((coord?.y ?? 0) - (top + bottom) / 2)).toBeLessThan(1.5)
    }
  })

  it('пустой ряд не даёт координат', () => {
    expect(sparkGeometry([], 102, 30).coords).toEqual([])
    expect(sparkGeometry(series([null, null]), 102, 30).coords).toEqual([null, null])
    expect(sparkGeometry(series([null, null]), 102, 30).runs).toEqual([])
  })

  it('линия плавная и не выходит за пределы данных: на вершине касательная горизонтальна', () => {
    const run = [
      { x: 0, y: 20 },
      { x: 50, y: 0 },
      { x: 100, y: 20 },
    ]
    expect(sparkPath(run)).toBe('M 0 20 C 16.67 13.33 33.33 0 50 0 C 66.67 0 83.33 13.33 100 20')
    expect(sparkPath([{ x: 4, y: 9 }])).toBe('M 4 9')
    expect(sparkPath([])).toBe('')
  })

  it('область — линия, вниз до основания, назад и замкнуть', () => {
    const run = [
      { x: 2, y: 8 },
      { x: 50, y: 16 },
    ]
    expect(sparkAreaPath(sparkPath(run), run, 24)).toBe(
      'M 2 8 C 18 10.67 34 13.33 50 16 L 50 24 L 2 24 Z',
    )
    expect(sparkAreaPath('', run, 24)).toBe('')
  })
})

describe('подписи периода', () => {
  it('неделя и две недели — словами, остальное — числом дней', () => {
    expect(periodPhrase(7)).toBe('к предыдущей неделе')
    expect(periodPhrase(14)).toBe('к предыдущим двум неделям')
    expect(periodPhrase(30)).toBe('к предыдущим 30 дням')
    expect(periodPhrase(3)).toBe('к предыдущим 3 дням')
  })

  it('изменение со знаком и подписью периода', () => {
    expect(changeCaption(58.72)).toBe('+58,7 % к предыдущей неделе')
    expect(changeCaption(-4.21)).toBe('−4,2 % к предыдущей неделе')
  })

  it('ноль — без изменений, нет данных — данных мало', () => {
    expect(changeCaption(0)).toBe('без изменений')
    expect(changeCaption(0.04)).toBe('без изменений')
    expect(changeCaption(null)).toBe('данных мало')
  })
})

describe('разница к предыдущему периоду', () => {
  it('считается в абсолютных единицах, а не в процентах', () => {
    const points = series([2, 2, 2, 2, 2, 2, 2, 5, 5, 5, 5, 5, 5, 5])
    expect(periodDelta(points, TREND_WINDOW_DAYS, '2026-12-15')).toBeCloseTo(3, 5)
  })

  it('мало данных или нулевой ряд — null', () => {
    expect(periodDelta(series([1, 2, 3]), TREND_WINDOW_DAYS, '2026-12-04')).toBeNull()
    expect(periodDelta([], TREND_WINDOW_DAYS, '2026-12-15')).toBeNull()
  })

  it('подпись со знаком и единицей ряда', () => {
    expect(differenceCaption(3.12, '°C')).toBe('+3,1 °C к предыдущей неделе')
    expect(differenceCaption(-2.46, '°C')).toBe('−2,5 °C к предыдущей неделе')
    expect(differenceCaption(0, '°C')).toBe('без изменений')
    expect(differenceCaption(null, '°C')).toBe('данных мало')
  })
})

describe('выбор дня архива', () => {
  it('переключатель — сегодня, вчера, семь и четырнадцать дней назад', () => {
    expect(ARCHIVE_DAYS.map((option) => option.daysAgo)).toEqual([0, 1, 7, 14])
    expect(ARCHIVE_DAYS.map((option) => option.label)).toEqual([
      'Сегодня',
      'Вчера',
      '7 дней назад',
      '14 дней назад',
    ])
  })

  it('неизвестный день откатывается к сегодня', () => {
    expect(archiveDayChoice(7).label).toBe('7 дней назад')
    expect(archiveDayChoice(99)).toEqual({ daysAgo: 0, label: 'Сегодня' })
  })
})
