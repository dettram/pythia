import { describe, expect, it } from 'vitest'
import {
  dbStatusLabel,
  locationLabel,
  operationLabel,
  SOURCE_COUNT_FORMS,
  sourceKindLabel,
  subgraphLabel,
  wikiProjectLabel,
} from './labels'
import { formatCount } from './format'

describe('sourceKindLabel', () => {
  it('типы источников бейджем по словарю', () => {
    expect(sourceKindLabel('REST')).toBe('REST API')
    expect(sourceKindLabel('OPEN_API')).toBe('открытый API')
    expect(sourceKindLabel('OPEN_DATA')).toBe('открытые данные')
    expect(sourceKindLabel('RSS')).toBe('RSS-лента')
  })

  it('незнакомый тип — как в данных', () => {
    expect(sourceKindLabel('FTP')).toBe('FTP')
  })
})

describe('wikiProjectLabel', () => {
  it('проекты Википедии по словарю', () => {
    expect(wikiProjectLabel('en.wikipedia')).toBe('Английская Википедия')
    expect(wikiProjectLabel('ru.wikipedia')).toBe('Русская Википедия')
  })

  it('незнакомый проект — как в данных', () => {
    expect(wikiProjectLabel('de.wikipedia')).toBe('de.wikipedia')
  })
})

describe('locationLabel', () => {
  it('локации погоды и воздуха по словарю (15 городов)', () => {
    expect(locationLabel('minsk')).toBe('Минск')
    expect(locationLabel('warsaw')).toBe('Варшава')
    expect(locationLabel('vilnius')).toBe('Вильнюс')
    expect(locationLabel('riga')).toBe('Рига')
    expect(locationLabel('kyiv')).toBe('Киев')
    expect(locationLabel('berlin')).toBe('Берлин')
    expect(locationLabel('helsinki')).toBe('Хельсинки')
  })

  it('незнакомая локация — как в данных', () => {
    expect(locationLabel('oslo')).toBe('oslo')
  })
})

describe('dbStatusLabel', () => {
  it('состояния базы на «Мониторинге»', () => {
    expect(dbStatusLabel('ok')).toBe('в порядке')
    expect(dbStatusLabel('unknown')).toBe('неизвестно')
    expect(dbStatusLabel('error')).toBe('сбой')
    expect(dbStatusLabel('')).toBe('сбой')
  })
})

describe('SOURCE_COUNT_FORMS', () => {
  it('строка фактов говорит «источников», а не «подграф»', () => {
    expect(formatCount(1, SOURCE_COUNT_FORMS)).toBe('1 источник')
    expect(formatCount(7, SOURCE_COUNT_FORMS)).toBe('7 источников')
    expect(formatCount(11, SOURCE_COUNT_FORMS)).toBe('11 источников')
  })
})

describe('подписи «Мониторинга»', () => {
  it('службы шлюза — по-русски, без сырых имён подграф', () => {
    expect(subgraphLabel('hn')).toBe('Лента')
    expect(subgraphLabel('bi')).toBe('Аналитика')
    expect(subgraphLabel('core')).toBe('Ядро оракула')
    expect(subgraphLabel('unknown-service')).toBe('Служба')
  })

  it('операции GraphQL — по-русски, незнакомая — «Запрос»', () => {
    expect(operationLabel('PythiaHome')).toBe('Обзор')
    expect(operationLabel('SourceRuns')).toBe('Журнал сборов')
    expect(operationLabel('anonymous')).toBe('Запрос без имени')
    expect(operationLabel('SomeUnknownOp')).toBe('Запрос')
    expect(operationLabel('')).toBe('Запрос')
  })
})
