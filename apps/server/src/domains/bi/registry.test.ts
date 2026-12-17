import { describe, expect, it } from 'vitest'

import {
  BiRegistryError,
  biCatalogInfo,
  getBiDimension,
  getBiMetric,
  getBiSource,
  listBiMetricDimensions,
  parseBiPeriod,
  parseBiRegistryJson,
  validateBiDefinition,
} from './registry.js'

type Raw = Record<string, unknown>

function asRaw(value: unknown, what: string): Raw {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`фикстура: ${what} — не объект`)
  }
  return value as Raw
}

function asList(value: unknown, what: string): Raw[] {
  if (!Array.isArray(value)) throw new Error(`фикстура: ${what} — не массив`)
  return value as Raw[]
}

function sourceOf(reg: Raw, id: string): Raw {
  const found = asList(reg.sources, 'sources').find((item) => item.id === id)
  if (!found) throw new Error(`фикстура: нет источника ${id}`)
  return found
}

function dimensionOf(reg: Raw, id: string): Raw {
  const found = asList(reg.dimensions, 'dimensions').find((item) => item.id === id)
  if (!found) throw new Error(`фикстура: нет измерения ${id}`)
  return found
}

function metricOf(reg: Raw, id: string): Raw {
  const found = asList(reg.metrics, 'metrics').find((item) => item.id === id)
  if (!found) throw new Error(`фикстура: нет метрики ${id}`)
  return found
}

/** Минимальный валидный реестр: два источника, три измерения, две метрики. */
function rawRegistry(): Raw {
  return {
    version: 1,
    name: 'Продажи',
    description: 'Пилотная витрина заказов',
    sources: [
      {
        id: 'sales.orders',
        label: 'Заказы',
        kind: 'csv',
        path: 'data/orders.csv',
        table: 'orders',
        timeColumn: 'day',
        columns: {
          day: 'date',
          region: 'text',
          channel: 'text',
          amount: 'real',
          qty: 'integer',
        },
        freshness: 'ежедневно до 06:00',
      },
      {
        id: 'sales.customers',
        label: 'Клиенты',
        kind: 'sqlite',
        path: 'data/customers.sqlite',
        table: 'customers',
        timeColumn: 'day',
        columns: { day: 'date', country: 'text' },
      },
    ],
    dimensions: [
      {
        id: 'sales.region',
        source: 'sales.orders',
        label: 'Регион',
        column: 'region',
        synonyms: ['территория'],
        values: [
          { value: 'msk', label: 'Москва', synonyms: ['МСК'] },
          { value: 'spb', label: 'Санкт-Петербург' },
        ],
      },
      {
        id: 'sales.channel',
        source: 'sales.orders',
        label: 'Канал',
        column: 'channel',
        values: [
          { value: 'web', label: 'Онлайн' },
          { value: 'offline', label: 'Розница' },
        ],
      },
      {
        id: 'sales.country',
        source: 'sales.customers',
        label: 'Страна',
        column: 'country',
        values: [{ value: 'by', label: 'Беларусь' }],
      },
    ],
    metrics: [
      {
        id: 'sales.revenue',
        label: 'Выручка',
        description: 'Сумма сумм заказов',
        owner: 'Коммерческий блок',
        source: 'sales.orders',
        unit: '₽',
        synonyms: ['выручка', 'оборот'],
        aggregate: { op: 'sum', column: 'amount' },
        defaultPeriod: { kind: 'lastDays', days: 30 },
        dimensions: ['sales.region'],
        version: 1,
        freshness: 'ежедневно до 06:00',
      },
      {
        id: 'sales.avg_check',
        label: 'Средний чек',
        description: 'Выручка на число заказов',
        owner: 'Коммерческий блок',
        source: 'sales.orders',
        synonyms: ['средний чек'],
        ratio: {
          numerator: { op: 'sum', column: 'amount' },
          denominator: { op: 'count' },
          scale: 1,
        },
        defaultPeriod: { kind: 'month', month: 12, year: 2026 },
        dimensions: [],
        version: 2,
      },
    ],
  }
}

function registryError(fn: () => unknown): BiRegistryError {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(BiRegistryError)
    return error as BiRegistryError
  }
  throw new Error('ожидалась BiRegistryError')
}

function loadJson(reg: Raw): BiRegistryError {
  return registryError(() => parseBiRegistryJson(JSON.stringify(reg), '/srv/bi'))
}

describe('BiRegistry: валидный реестр, хелперы и каталог', () => {
  it('валидный минимальный реестр загружается из JSON', () => {
    const loaded = parseBiRegistryJson(JSON.stringify(rawRegistry()), '/srv/bi')
    expect(loaded.baseDir).toBe('/srv/bi')
    expect(loaded.definition.version).toBe(1)
    expect(loaded.definition.name).toBe('Продажи')
    expect(loaded.definition.sources.map((source) => source.id)).toEqual([
      'sales.orders',
      'sales.customers',
    ])
    expect(loaded.definition.metrics.map((metric) => metric.id)).toEqual([
      'sales.revenue',
      'sales.avg_check',
    ])
    expect(getBiSource(loaded.definition, 'sales.orders')?.kind).toBe('csv')
    expect(getBiDimension(loaded.definition, 'sales.region')?.values).toHaveLength(2)
    expect(getBiMetric(loaded.definition, 'sales.revenue')?.owner).toBe('Коммерческий блок')
    expect(getBiMetric(loaded.definition, 'sales.avg_check')?.ratio?.denominator).toEqual({
      op: 'count',
    })
    expect(getBiMetric(loaded.definition, 'sales.missing')).toBeUndefined()
    expect(getBiSource(loaded.definition, 'sales.missing')).toBeUndefined()
    expect(getBiDimension(loaded.definition, 'sales.missing')).toBeUndefined()
  })

  it('validateBiDefinition возвращает определение и сохраняет каталог файлов', () => {
    const loaded = validateBiDefinition(rawRegistry(), '/srv/bi')
    expect(loaded.baseDir).toBe('/srv/bi')
    expect(loaded.definition.metrics).toHaveLength(2)
  })

  it('единица измерения необязательна', () => {
    const reg = rawRegistry()
    delete metricOf(reg, 'sales.revenue').unit
    const loaded = validateBiDefinition(reg, '/srv/bi')
    expect(getBiMetric(loaded.definition, 'sales.revenue')?.unit).toBeUndefined()
    expect(biCatalogInfo(loaded.definition).metrics[0]?.unit).toBeNull()
  })

  it('измерения метрики возвращаются в объявленном порядке', () => {
    const reg = rawRegistry()
    metricOf(reg, 'sales.revenue').dimensions = ['sales.channel', 'sales.region']
    const loaded = validateBiDefinition(reg, '/srv/bi')
    expect(
      listBiMetricDimensions(loaded.definition, 'sales.revenue').map((dimension) => dimension.id),
    ).toEqual(['sales.channel', 'sales.region'])
    const metric = getBiMetric(loaded.definition, 'sales.revenue')
    expect(
      metric
        ? listBiMetricDimensions(loaded.definition, metric).map((dimension) => dimension.id)
        : [],
    ).toEqual(['sales.channel', 'sales.region'])
    expect(listBiMetricDimensions(loaded.definition, 'sales.avg_check')).toEqual([])
    expect(listBiMetricDimensions(loaded.definition, 'sales.missing')).toEqual([])
  })

  it('каталог для GraphQL отдаёт плоский снимок реестра', () => {
    const loaded = parseBiRegistryJson(JSON.stringify(rawRegistry()), '/srv/bi')
    const catalog = biCatalogInfo(loaded.definition)
    expect(catalog.version).toBe(1)
    expect(catalog.name).toBe('Продажи')
    expect(catalog.description).toBe('Пилотная витрина заказов')
    expect(catalog.sources).toEqual([
      {
        id: 'sales.orders',
        label: 'Заказы',
        kind: 'csv',
        table: 'orders',
        timeColumn: 'day',
        freshness: 'ежедневно до 06:00',
      },
      {
        id: 'sales.customers',
        label: 'Клиенты',
        kind: 'sqlite',
        table: 'customers',
        timeColumn: 'day',
        freshness: null,
      },
    ])
    expect(catalog.metrics[0]).toEqual({
      id: 'sales.revenue',
      label: 'Выручка',
      description: 'Сумма сумм заказов',
      owner: 'Коммерческий блок',
      unit: '₽',
      source: 'sales.orders',
      version: 1,
      defaultPeriod: { kind: 'lastDays', days: 30 },
      synonyms: ['выручка', 'оборот'],
      dimensions: ['sales.region'],
      freshness: 'ежедневно до 06:00',
    })
    expect(catalog.metrics[1]?.unit).toBeNull()
    expect(catalog.metrics[1]?.freshness).toBeNull()
    expect(catalog.metrics[1]?.defaultPeriod).toEqual({ kind: 'month', month: 12, year: 2026 })
    expect(catalog.dimensions[0]).toEqual({
      id: 'sales.region',
      label: 'Регион',
      source: 'sales.orders',
      values: [
        { value: 'msk', label: 'Москва', synonyms: ['МСК'] },
        { value: 'spb', label: 'Санкт-Петербург', synonyms: [] },
      ],
    })
    expect(catalog.dimensions).toHaveLength(3)
  })
})

describe('BiRegistry: обязательные поля метрики', () => {
  it('метрика без владельца отклоняется с полем owner', () => {
    const reg = rawRegistry()
    delete metricOf(reg, 'sales.revenue').owner
    const error = loadJson(reg)
    expect(error.field).toBe('owner')
    expect(error.path).toBe('metrics[0].owner')
    expect(error.message).toContain('владелец')
    expect(error.message).not.toContain('metrics[')
  })

  it('метрика без версии отклоняется', () => {
    const reg = rawRegistry()
    delete metricOf(reg, 'sales.revenue').version
    const error = loadJson(reg)
    expect(error.field).toBe('version')
    expect(error.message).toContain('версия')
  })

  it('версия метрики должна быть целой и больше нуля', () => {
    for (const version of [0, -1, 1.5, '1']) {
      const reg = rawRegistry()
      metricOf(reg, 'sales.revenue').version = version
      expect(loadJson(reg).field).toBe('version')
    }
  })

  it('метрика без периода по умолчанию отклоняется', () => {
    const reg = rawRegistry()
    delete metricOf(reg, 'sales.revenue').defaultPeriod
    const error = loadJson(reg)
    expect(error.field).toBe('defaultPeriod')
    expect(error.path).toBe('metrics[0].defaultPeriod')
  })

  it('метрика без синонимов или описания отклоняется', () => {
    const noSynonyms = rawRegistry()
    delete metricOf(noSynonyms, 'sales.revenue').synonyms
    expect(loadJson(noSynonyms).field).toBe('synonyms')

    const noDescription = rawRegistry()
    delete metricOf(noDescription, 'sales.revenue').description
    expect(loadJson(noDescription).field).toBe('description')
  })

  it('имя и версия реестра обязательны', () => {
    const noName = rawRegistry()
    delete noName.name
    expect(loadJson(noName).field).toBe('name')

    const noVersion = rawRegistry()
    delete noVersion.version
    expect(loadJson(noVersion).field).toBe('version')

    const badVersion = rawRegistry()
    badVersion.version = 2.5
    expect(loadJson(badVersion).field).toBe('version')
  })
})

describe('BiRegistry: агрегат и ratio', () => {
  it('aggregate и ratio одновременно отклоняются', () => {
    const reg = rawRegistry()
    metricOf(reg, 'sales.revenue').ratio = {
      numerator: { op: 'sum', column: 'amount' },
      denominator: { op: 'count' },
    }
    const error = loadJson(reg)
    expect(error.field).toBe('aggregate')
    expect(error.message).toContain('одно')
  })

  it('метрика без aggregate и ratio отклоняется', () => {
    const reg = rawRegistry()
    delete metricOf(reg, 'sales.revenue').aggregate
    const error = loadJson(reg)
    expect(error.field).toBe('aggregate')
    expect(error.message).toContain('ни aggregate')
  })

  it('агрегат с неизвестной колонкой отклоняется', () => {
    const reg = rawRegistry()
    metricOf(reg, 'sales.revenue').aggregate = { op: 'sum', column: 'missing' }
    const error = loadJson(reg)
    expect(error.field).toBe('column')
    expect(error.path).toBe('metrics[0].aggregate.column')
    expect(error.message).toContain('не описана')
  })

  it('неизвестная операция агрегата отклоняется', () => {
    const reg = rawRegistry()
    metricOf(reg, 'sales.revenue').aggregate = { op: 'median', column: 'amount' }
    expect(loadJson(reg).field).toBe('op')
  })

  it('для count колонка запрещена, без колонки count допустим', () => {
    const withColumn = rawRegistry()
    metricOf(withColumn, 'sales.revenue').aggregate = { op: 'count', column: 'qty' }
    const error = loadJson(withColumn)
    expect(error.field).toBe('column')
    expect(error.message).toContain('count')

    const bare = rawRegistry()
    metricOf(bare, 'sales.revenue').aggregate = { op: 'count' }
    const loaded = validateBiDefinition(bare, '/srv/bi')
    expect(getBiMetric(loaded.definition, 'sales.revenue')?.aggregate).toEqual({ op: 'count' })
  })

  it('для sum/avg/min/max/countDistinct колонка обязательна', () => {
    for (const op of ['sum', 'avg', 'min', 'max', 'countDistinct']) {
      const reg = rawRegistry()
      metricOf(reg, 'sales.revenue').aggregate = { op }
      const error = loadJson(reg)
      expect(error.field).toBe('column')
      expect(error.message).toContain(op)
    }
  })

  it('ratio без scale допустим, нечисловой scale отклоняется', () => {
    const withoutScale = rawRegistry()
    const ratio = asRaw(metricOf(withoutScale, 'sales.avg_check').ratio, 'ratio')
    delete ratio.scale
    const loaded = validateBiDefinition(withoutScale, '/srv/bi')
    expect(getBiMetric(loaded.definition, 'sales.avg_check')?.ratio?.scale).toBeUndefined()

    const badScale = rawRegistry()
    asRaw(metricOf(badScale, 'sales.avg_check').ratio, 'ratio').scale = '100'
    const error = loadJson(badScale)
    expect(error.field).toBe('scale')
    expect(error.path).toBe('metrics[1].ratio.scale')
  })

  it('неизвестная колонка в числителе ratio отклоняется с вложенным путём', () => {
    const reg = rawRegistry()
    const ratio = asRaw(metricOf(reg, 'sales.avg_check').ratio, 'ratio')
    ratio.numerator = { op: 'sum', column: 'missing' }
    const error = loadJson(reg)
    expect(error.field).toBe('column')
    expect(error.path).toBe('metrics[1].ratio.numerator.column')
  })
})

describe('BiRegistry: ссылки на источники и измерения', () => {
  it('метрика с неизвестным источником отклоняется', () => {
    const reg = rawRegistry()
    metricOf(reg, 'sales.revenue').source = 'sales.missing'
    const error = loadJson(reg)
    expect(error.field).toBe('source')
    expect(error.path).toBe('metrics[0].source')
  })

  it('метрика с неизвестным измерением отклоняется', () => {
    const reg = rawRegistry()
    metricOf(reg, 'sales.revenue').dimensions = ['sales.missing']
    const error = loadJson(reg)
    expect(error.field).toBe('dimensions')
    expect(error.path).toBe('metrics[0].dimensions[0]')
    expect(error.message).toContain('неизвестное измерение')
  })

  it('измерение чужого источника у метрики отклоняется', () => {
    const reg = rawRegistry()
    metricOf(reg, 'sales.revenue').dimensions = ['sales.country']
    const error = loadJson(reg)
    expect(error.field).toBe('dimensions')
    expect(error.message).toContain('sales.customers')
    expect(error.message).toContain('sales.orders')
  })

  it('измерение с неизвестным источником или колонкой отклоняется', () => {
    const badSource = rawRegistry()
    dimensionOf(badSource, 'sales.region').source = 'sales.missing'
    const sourceError = loadJson(badSource)
    expect(sourceError.field).toBe('source')
    expect(sourceError.path).toBe('dimensions[0].source')

    const badColumn = rawRegistry()
    dimensionOf(badColumn, 'sales.region').column = 'missing'
    const columnError = loadJson(badColumn)
    expect(columnError.field).toBe('column')
    expect(columnError.path).toBe('dimensions[0].column')
  })
})

describe('BiRegistry: дубли, значения и идентификаторы', () => {
  it('повторный id метрики отклоняется', () => {
    const reg = rawRegistry()
    asList(reg.metrics, 'metrics').push({ ...metricOf(reg, 'sales.revenue') })
    const error = loadJson(reg)
    expect(error.field).toBe('id')
    expect(error.message).toContain('повторно')
  })

  it('повторный id источника отклоняется', () => {
    const reg = rawRegistry()
    asList(reg.sources, 'sources').push({ ...sourceOf(reg, 'sales.orders') })
    expect(loadJson(reg).field).toBe('id')
  })

  it('повторный id измерения отклоняется', () => {
    const reg = rawRegistry()
    asList(reg.dimensions, 'dimensions').push({ ...dimensionOf(reg, 'sales.region') })
    expect(loadJson(reg).field).toBe('id')
  })

  it('повтор значения измерения отклоняется', () => {
    const reg = rawRegistry()
    const values = asList(dimensionOf(reg, 'sales.region').values, 'values')
    asRaw(values[1], 'значение').value = 'msk'
    const error = loadJson(reg)
    expect(error.field).toBe('value')
    expect(error.path).toBe('dimensions[0].values[1].value')
  })

  it('повтор измерения в dimensions метрики отклоняется', () => {
    const reg = rawRegistry()
    metricOf(reg, 'sales.revenue').dimensions = ['sales.region', 'sales.region']
    const error = loadJson(reg)
    expect(error.field).toBe('dimensions')
    expect(error.message).toContain('дважды')
  })

  it('идентификатор не по шаблону отклоняется', () => {
    const badMetric = rawRegistry()
    metricOf(badMetric, 'sales.revenue').id = 'Sales.Revenue'
    expect(loadJson(badMetric).field).toBe('id')

    const badDimension = rawRegistry()
    dimensionOf(badDimension, 'sales.region').id = '1region'
    expect(loadJson(badDimension).field).toBe('id')

    const badSource = rawRegistry()
    sourceOf(badSource, 'sales.orders').id = 'sales orders'
    expect(loadJson(badSource).field).toBe('id')
  })

  it('пустое значение или подпись значения измерения отклоняются', () => {
    const emptyValue = rawRegistry()
    const values = asList(dimensionOf(emptyValue, 'sales.region').values, 'values')
    asRaw(values[0], 'значение').value = '  '
    expect(loadJson(emptyValue).field).toBe('value')

    const emptyLabel = rawRegistry()
    const labels = asList(dimensionOf(emptyLabel, 'sales.region').values, 'values')
    asRaw(labels[0], 'значение').label = ''
    expect(loadJson(emptyLabel).field).toBe('label')
  })
})

describe('BiRegistry: периоды', () => {
  it('допустимые периоды нормализуются', () => {
    expect(parseBiPeriod({ kind: 'today' })).toEqual({ kind: 'today' })
    expect(parseBiPeriod({ kind: 'yesterday', days: 7 })).toEqual({ kind: 'yesterday' })
    expect(parseBiPeriod({ kind: 'lastDays', days: 30 })).toEqual({ kind: 'lastDays', days: 30 })
    expect(parseBiPeriod({ kind: 'month', month: 12 })).toEqual({ kind: 'month', month: 12 })
    expect(parseBiPeriod({ kind: 'month', month: 3, year: null })).toEqual({
      kind: 'month',
      month: 3,
    })
    expect(parseBiPeriod({ kind: 'month', month: 3, year: 2026 })).toEqual({
      kind: 'month',
      month: 3,
      year: 2026,
    })
    expect(parseBiPeriod({ kind: 'year', year: 2026 })).toEqual({ kind: 'year', year: 2026 })
  })

  it('недопустимые дни lastDays отклоняются', () => {
    for (const days of [0, -1, 3651, 2.5, '30', null, undefined]) {
      const error = registryError(() =>
        parseBiPeriod({ kind: 'lastDays', days }, 'metrics[0].defaultPeriod'),
      )
      expect(error.field).toBe('days')
      expect(error.path).toBe('metrics[0].defaultPeriod.days')
      expect(error.message).toContain('дней')
    }
  })

  it('недопустимый месяц и год отклоняются', () => {
    for (const month of [0, 13, 1.5, '12', null, undefined]) {
      const error = registryError(() => parseBiPeriod({ kind: 'month', month }))
      expect(error.field).toBe('month')
      expect(error.path).toBe('period.month')
      expect(error.message).toContain('месяца')
    }
    expect(registryError(() => parseBiPeriod({ kind: 'month', month: 3, year: 1800 })).field).toBe(
      'year',
    )
    for (const year of [1899, 2101, 2026.5, '2026', null, undefined]) {
      const error = registryError(() => parseBiPeriod({ kind: 'year', year }))
      expect(error.field).toBe('year')
      expect(error.path).toBe('period.year')
    }
  })

  it('неизвестный вид периода и не-объект отклоняются', () => {
    expect(registryError(() => parseBiPeriod({ kind: 'week' })).field).toBe('kind')
    expect(registryError(() => parseBiPeriod('lastDays')).message).toContain('объектом')
  })

  it('неверный defaultPeriod в метрике отклоняется с путём', () => {
    const reg = rawRegistry()
    metricOf(reg, 'sales.revenue').defaultPeriod = { kind: 'lastDays', days: 0 }
    const error = loadJson(reg)
    expect(error.field).toBe('days')
    expect(error.path).toBe('metrics[0].defaultPeriod.days')

    const badMonth = rawRegistry()
    metricOf(badMonth, 'sales.revenue').defaultPeriod = { kind: 'month', month: 13 }
    expect(loadJson(badMonth).field).toBe('month')
  })
})

describe('BiRegistry: JSON и источники', () => {
  it('битый JSON и не-объект отклоняются понятной ошибкой', () => {
    const broken = registryError(() => parseBiRegistryJson('{ "version": ', '/srv/bi'))
    expect(broken.message).toContain('JSON')
    expect(broken.field).toBe('registry')
    expect(broken.message).not.toContain('version')

    const array = registryError(() => parseBiRegistryJson('[]', '/srv/bi'))
    expect(array.message).toContain('объектом')
  })

  it('BOM в начале файла не мешает разбору', () => {
    const loaded = parseBiRegistryJson(`\uFEFF${JSON.stringify(rawRegistry())}`, '/srv/bi')
    expect(loaded.definition.metrics).toHaveLength(2)
  })

  it('колонка времени источника обязана быть в columns', () => {
    const reg = rawRegistry()
    sourceOf(reg, 'sales.orders').timeColumn = 'missing_day'
    const error = loadJson(reg)
    expect(error.field).toBe('timeColumn')
    expect(error.message).toContain('не описана')
  })

  it('тип колонки вне списка и пустые columns отклоняются', () => {
    const reg = rawRegistry()
    const columns = asRaw(sourceOf(reg, 'sales.orders').columns, 'columns')
    columns.amount = 'money'
    const error = loadJson(reg)
    expect(error.field).toBe('columns')
    expect(error.message).toContain('money')

    const empty = rawRegistry()
    sourceOf(empty, 'sales.orders').columns = {}
    expect(loadJson(empty).field).toBe('columns')
  })

  it('неизвестный вид источника отклоняется', () => {
    const reg = rawRegistry()
    sourceOf(reg, 'sales.orders').kind = 'parquet'
    expect(loadJson(reg).field).toBe('kind')
  })

  it('пустой путь источника отклоняется, наличие файла не проверяется', () => {
    const emptyPath = rawRegistry()
    sourceOf(emptyPath, 'sales.orders').path = '  '
    expect(loadJson(emptyPath).field).toBe('path')

    const missingFile = rawRegistry()
    sourceOf(missingFile, 'sales.orders').path = 'нет/такого/файла.csv'
    const loaded = validateBiDefinition(missingFile, '/srv/bi')
    expect(getBiSource(loaded.definition, 'sales.orders')?.path).toBe('нет/такого/файла.csv')
  })
})
