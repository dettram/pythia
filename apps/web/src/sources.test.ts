import { describe, expect, it } from 'vitest'
import { formatPercent, genitiveForm } from './format'
import {
  airAqiClass,
  carbonIndexClass,
  carbonIndexLabel,
  cleanSlotText,
  dayChangePct,
  fuelLabel,
  fuelShare,
  mixBarClass,
  pickCleanInterval,
  quakeDepthText,
  quakeMagText,
  quakeMetaText,
  ratioText,
  sortFuelMix,
  sourceHost,
  fxDayText,
} from './sources'

describe('formatPercent', () => {
  it('процент изменения со знаком, запятой и типографским минусом', () => {
    expect(formatPercent(2.34)).toBe('+2,3 %')
    expect(formatPercent(-2.9304029304029253)).toBe('−2,9 %')
    expect(formatPercent(0)).toBe('0,0 %')
    // Доля процента, округлившаяся до нуля, знак не несёт.
    expect(formatPercent(-0.001, 2)).toBe('0,00 %')
  })

  it('пустое значение заменяет прочерком', () => {
    expect(formatPercent(null)).toBe('—')
  })
})

describe('genitiveForm', () => {
  it('родительный падеж при числительном', () => {
    expect(genitiveForm(1, 'источника', 'источников')).toBe('источника')
    expect(genitiveForm(21, 'источника', 'источников')).toBe('источника')
    expect(genitiveForm(3, 'источника', 'источников')).toBe('источников')
    expect(genitiveForm(7, 'источника', 'источников')).toBe('источников')
    expect(genitiveForm(11, 'источника', 'источников')).toBe('источников')
  })
})

describe('sourceHost', () => {
  it('хост из адреса источника', () => {
    expect(sourceHost('https://earthquake.usgs.gov/fdsnws/event/1/')).toBe('earthquake.usgs.gov')
    expect(sourceHost('http://frankfurter.dev:8080/api')).toBe('frankfurter.dev:8080')
  })

  it('без адреса или с мусором — null', () => {
    expect(sourceHost(null)).toBe(null)
    expect(sourceHost('')).toBe(null)
    expect(sourceHost('не адрес')).toBe(null)
  })
})

describe('airAqiClass', () => {
  it('полосы европейской шкалы тонами токенов', () => {
    expect(airAqiClass(null)).toBe('aqi')
    expect(airAqiClass(20)).toBe('aqi')
    expect(airAqiClass(46)).toBe('aqi aqi--moderate')
    expect(airAqiClass(76)).toBe('aqi aqi--poor')
  })
})

describe('quakeMagText и quakeMetaText', () => {
  it('магнитуда с запятой, время как есть, цунами — отдельной частью', () => {
    expect(quakeMagText(4.7)).toBe('М 4,7')
    expect(quakeMagText(null)).toBe('М —')
    expect(quakeMetaText({ mag: 4.7, time: '2026-12-07T15:23:20.251Z', tsunami: false })).toBe(
      'М 4,7 · 7 дек, 15:23 UTC · глубина —',
    )
    expect(
      quakeMetaText({ mag: 6.1, time: '2026-12-07T15:23:20.251Z', tsunami: true, depth: 12.44 }),
    ).toBe('М 6,1 · 7 дек, 15:23 UTC · глубина 12,4 км · угроза цунами')
    expect(quakeMetaText({ mag: null, time: null, tsunami: false })).toBe('М — · глубина —')
  })

  it('quakeDepthText: без значения — прочерк, с значением — запятая и км', () => {
    expect(quakeDepthText(null)).toBe('глубина —')
    expect(quakeDepthText(undefined)).toBe('глубина —')
    expect(quakeDepthText(10.3)).toBe('глубина 10,3 км')
    expect(quakeDepthText(0)).toBe('глубина 0,0 км')
  })
})

describe('fuelLabel и carbonIndex', () => {
  it('русские названия топлива и категорий индекса', () => {
    expect(fuelLabel('wind')).toBe('ветер')
    expect(fuelLabel('gas')).toBe('газ')
    expect(fuelLabel('tide')).toBe('tide')
    expect(carbonIndexLabel('very high')).toBe('очень высокий')
    expect(carbonIndexLabel(null)).toBe('—')
    expect(carbonIndexLabel('tide')).toBe('tide')
  })

  it('тон категории цветом токена', () => {
    expect(carbonIndexClass('low')).toBe('cidx cidx--low')
    expect(carbonIndexClass('moderate')).toBe('cidx cidx--moderate')
    expect(carbonIndexClass('high')).toBe('cidx cidx--high')
    expect(carbonIndexClass('very high')).toBe('cidx cidx--very-high')
    expect(carbonIndexClass(null)).toBe('cidx')
  })
})

describe('sortFuelMix и fuelShare', () => {
  it('средняя доля за период или доля интервала', () => {
    expect(fuelShare({ fuel: 'wind', avgPerc: 20.7 })).toBe(20.7)
    expect(fuelShare({ fuel: 'wind', perc: 18.2 })).toBe(18.2)
    expect(fuelShare({ fuel: 'wind' })).toBe(0)
  })

  it('состав генерации по убыванию доли, исходный список не меняется', () => {
    const mix = [
      { fuel: 'gas', avgPerc: 50.7 },
      { fuel: 'wind', avgPerc: 20.7 },
      { fuel: 'solar', avgPerc: 1 },
      { fuel: 'nuclear', avgPerc: 11.2 },
    ]
    expect(sortFuelMix(mix).map((part) => part.fuel)).toEqual(['gas', 'wind', 'nuclear', 'solar'])
    expect(mix[0]?.fuel).toBe('gas')
  })
})

describe('mixBarClass', () => {
  it('цвета полос идут по кругу из пяти токенов', () => {
    expect(mixBarClass(0)).toBe('mix__bar mix__bar--acc')
    expect(mixBarClass(3)).toBe('mix__bar mix__bar--warn')
    expect(mixBarClass(5)).toBe('mix__bar mix__bar--acc')
  })
})

describe('dayChangePct', () => {
  it('изменение за день в процентах', () => {
    expect(dayChangePct(1.08, 1.1)).toBeCloseTo(1.85, 2)
    expect(dayChangePct(1.1, 1.08)).toBeCloseTo(-1.82, 2)
  })

  it('без одной из котировок или при нулевой базе — null', () => {
    expect(dayChangePct(null, 1.1)).toBe(null)
    expect(dayChangePct(1.08, null)).toBe(null)
    expect(dayChangePct(0, 1.1)).toBe(null)
  })
})

describe('fxDayText', () => {
  it('день котировки читается без сдвига пояса', () => {
    expect(fxDayText('2026-12-07')).toBe('7 дек')
    expect(fxDayText(null)).toBe('—')
    expect(fxDayText('мусор')).toBe('мусор')
  })
})

describe('ratioText', () => {
  it('«N из M»: сколько источников собрано из общего числа', () => {
    expect(ratioText(7, 7)).toBe('7 из 7')
    expect(ratioText(5, 7)).toBe('5 из 7')
    expect(ratioText(120, 128)).toBe('120 из 128')
  })
})

describe('pickCleanInterval', () => {
  const now = new Date('2026-12-08T10:15:00Z')
  const slot = (intervalFrom: string, forecast: number | null) => ({ intervalFrom, forecast })

  it('берёт интервал ближайших суток с наименьшим прогнозом', () => {
    const items = [
      slot('2026-12-08T09:30Z', 40), // начался до now — мимо
      slot('2026-12-08T10:30Z', 180),
      slot('2026-12-08T14:00Z', 120),
      slot('2026-12-08T16:00Z', 111),
      slot('2026-12-08T18:00Z', null), // без прогноза — мимо
      slot('2026-12-09T11:00Z', 20), // за сутками — мимо
    ]
    expect(pickCleanInterval(items, now)).toEqual(slot('2026-12-08T16:00Z', 111))
  })

  it('при равном прогнозе — самый ранний', () => {
    const items = [slot('2026-12-08T12:00Z', 90), slot('2026-12-08T15:00Z', 90)]
    expect(pickCleanInterval(items, now)).toEqual(slot('2026-12-08T12:00Z', 90))
  })

  it('прогнозных записей в окне нет — null', () => {
    expect(pickCleanInterval([], now)).toBe(null)
    expect(pickCleanInterval([slot('2026-12-08T09:00Z', 10)], now)).toBe(null)
    expect(pickCleanInterval([slot('2026-12-08T12:00Z', null)], now)).toBe(null)
  })
})

describe('cleanSlotText', () => {
  const now = new Date('2026-12-08T22:30:00Z')

  it('сегодня и завтра по календарным суткам UTC', () => {
    expect(cleanSlotText('2026-12-08T14:00Z', now)).toBe('сегодня, 14:00')
    expect(cleanSlotText('2026-12-09T02:00Z', now)).toBe('завтра, 02:00')
    expect(cleanSlotText('2026-12-08T23:45Z', now)).toBe('сегодня, 23:45')
  })

  it('дальше суток и мусор', () => {
    expect(cleanSlotText('2026-12-10T06:30Z', now)).toBe('10 дек, 06:30')
    expect(cleanSlotText('мусор', now)).toBe(null)
  })
})
