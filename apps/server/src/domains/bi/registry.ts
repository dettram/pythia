/**
 * Реестр BI-ядра (ADR-021, спринт B0): metrics-as-code в JSON без новых
 * зависимостей. Строгая валидация контракта `types.ts` до любого SQL:
 * идентификаторы и колонки — только из реестра, значения — позже bind-параметры.
 * Ошибки — `BiRegistryError` с русским сообщением без сырых путей; машинные
 * `field`/`path` лежат отдельными полями.
 */

import type {
  BiAggregateSpec,
  BiColumnType,
  BiDefinition,
  BiDimensionDefinition,
  BiDimensionValueDefinition,
  BiMetricDefinition,
  BiPeriodInput,
  BiPeriodKind,
  BiRatioSpec,
  BiSimpleAggregateOp,
  BiSourceDefinition,
  BiSourceKind,
  LoadedBiRegistry,
} from './types.js'

const ID_PATTERN = /^[a-z][a-z0-9_.-]*$/
const SOURCE_KINDS: readonly BiSourceKind[] = ['csv', 'sqlite']
const COLUMN_TYPES: readonly BiColumnType[] = ['text', 'date', 'integer', 'real']
const AGGREGATE_OPS: readonly BiSimpleAggregateOp[] = [
  'sum',
  'avg',
  'min',
  'max',
  'count',
  'countDistinct',
]
const PERIOD_KINDS: readonly BiPeriodKind[] = ['today', 'yesterday', 'lastDays', 'month', 'year']
const MIN_YEAR = 1900
const MAX_YEAR = 2100
const MIN_DAYS = 1
const MAX_DAYS = 3650

/** Ошибка контракта реестра: сообщение для пользователя, путь и поле — для кода. */
export class BiRegistryError extends Error {
  readonly field: string | null
  readonly path: string | null

  constructor(message: string, details: { field?: string; path?: string } = {}) {
    super(message)
    this.name = 'BiRegistryError'
    this.field = details.field ?? null
    this.path = details.path ?? null
  }
}

function fieldFromPath(path: string): string {
  const last = path.split('.').pop() ?? path
  const name = last.replace(/\[\d+\]$/, '')
  return name === '' ? path : name
}

function fail(message: string, path: string, field?: string): never {
  throw new BiRegistryError(message, { path, field: field ?? fieldFromPath(path) })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readNonEmptyString(value: unknown, path: string, what: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    fail(`${what}: ожидается непустая строка`, path)
  }
  return value
}

function readOptionalString(value: unknown, path: string, what: string): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string' || value.trim() === '') {
    fail(`${what}: ожидается непустая строка`, path)
  }
  return value
}

function readId(value: unknown, path: string, what: string): string {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    fail(`${what}: идентификатор — строчная латинская буква, затем [a-z0-9_.-]`, path)
  }
  return value
}

function readVersion(value: unknown, path: string, what: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    fail(`${what}: версия должна быть целым числом больше 0`, path)
  }
  return value
}

function readStringList(
  value: unknown,
  path: string,
  what: string,
  options: { required?: boolean } = {},
): string[] {
  if (value === undefined || value === null) {
    if (options.required) fail(`${what}: список не задан`, path)
    return []
  }
  if (!Array.isArray(value)) fail(`${what}: ожидается массив строк`, path)
  return value.map((item, index) => {
    if (typeof item !== 'string' || item.trim() === '') {
      fail(`${what}: элемент ${index + 1} должен быть непустой строкой`, `${path}[${index}]`)
    }
    return item
  })
}

function readOptionalYear(value: unknown, path: string): number | undefined {
  if (value === undefined || value === null) return undefined
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < MIN_YEAR ||
    value > MAX_YEAR
  ) {
    fail(`Год должен быть целым числом от ${MIN_YEAR} до ${MAX_YEAR}`, path)
  }
  return value
}

/**
 * Проверяет и нормализует период запроса. Для `lastDays` дни обязательны
 * (1..3650); для `month` обязателен месяц (1..12), год необязателен;
 * для `year` год обязателен (1900..2100); лишние поля отбрасываются.
 */
export function parseBiPeriod(raw: unknown, path = 'period'): BiPeriodInput {
  if (!isRecord(raw)) fail('Период должен быть объектом с полем kind', path)
  const kindRaw = raw.kind
  if (typeof kindRaw !== 'string' || !PERIOD_KINDS.includes(kindRaw as BiPeriodKind)) {
    fail(
      'Неизвестный вид периода; допустимы today, yesterday, lastDays, month, year',
      `${path}.kind`,
    )
  }
  const kind = kindRaw as BiPeriodKind
  if (kind === 'lastDays') {
    const days = raw.days
    if (typeof days !== 'number' || !Number.isInteger(days) || days < MIN_DAYS || days > MAX_DAYS) {
      fail(
        `Для периода lastDays нужно целое число дней от ${MIN_DAYS} до ${MAX_DAYS}`,
        `${path}.days`,
      )
    }
    return { kind, days }
  }
  if (kind === 'month') {
    const month = raw.month
    if (typeof month !== 'number' || !Number.isInteger(month) || month < 1 || month > 12) {
      fail('Для периода month нужен номер месяца от 1 до 12', `${path}.month`)
    }
    const year = readOptionalYear(raw.year, `${path}.year`)
    return year === undefined ? { kind, month } : { kind, month, year }
  }
  if (kind === 'year') {
    const year = raw.year
    if (typeof year !== 'number' || !Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) {
      fail(`Для периода year нужен год от ${MIN_YEAR} до ${MAX_YEAR}`, `${path}.year`)
    }
    return { kind, year }
  }
  return { kind }
}

function validateSources(raw: unknown): {
  sources: BiSourceDefinition[]
  byId: Map<string, BiSourceDefinition>
} {
  if (!Array.isArray(raw)) fail('Реестр: sources должен быть массивом источников', 'sources')
  const sources: BiSourceDefinition[] = []
  const byId = new Map<string, BiSourceDefinition>()
  raw.forEach((item, index) => {
    const path = `sources[${index}]`
    if (!isRecord(item)) fail('Источник должен быть объектом', path)
    const id = readId(item.id, `${path}.id`, 'Источник')
    if (byId.has(id)) fail(`Источник «${id}» объявлен повторно`, `${path}.id`)
    const label = readNonEmptyString(item.label, `${path}.label`, `Источник «${id}»: подпись`)
    const kindRaw = item.kind
    if (typeof kindRaw !== 'string' || !SOURCE_KINDS.includes(kindRaw as BiSourceKind)) {
      fail(`Источник «${id}»: вид должен быть csv или sqlite`, `${path}.kind`)
    }
    const kind = kindRaw as BiSourceKind
    const sourcePath = readNonEmptyString(item.path, `${path}.path`, `Источник «${id}»: путь`)
    const table = readNonEmptyString(item.table, `${path}.table`, `Источник «${id}»: таблица`)
    const timeColumn = readNonEmptyString(
      item.timeColumn,
      `${path}.timeColumn`,
      `Источник «${id}»: колонка времени`,
    )
    if (!isRecord(item.columns)) {
      fail(`Источник «${id}»: columns должен быть объектом колонок`, `${path}.columns`)
    }
    const columnEntries = Object.entries(item.columns)
    if (columnEntries.length === 0) {
      fail(`Источник «${id}»: columns не может быть пустым`, `${path}.columns`)
    }
    const columns: Record<string, BiColumnType> = {}
    for (const [name, typeRaw] of columnEntries) {
      if (name.trim() === '') {
        fail(`Источник «${id}»: имя колонки не может быть пустым`, `${path}.columns`)
      }
      if (typeof typeRaw !== 'string' || !COLUMN_TYPES.includes(typeRaw as BiColumnType)) {
        const detail = typeof typeRaw === 'string' ? `тип «${typeRaw}»` : 'тип не задан строкой'
        fail(
          `Источник «${id}»: колонка «${name}» — недопустимый ${detail}: ожидается text, date, integer или real`,
          `${path}.columns`,
        )
      }
      columns[name] = typeRaw as BiColumnType
    }
    if (!(timeColumn in columns)) {
      fail(
        `Источник «${id}»: колонка времени «${timeColumn}» не описана в columns`,
        `${path}.timeColumn`,
      )
    }
    const freshness = readOptionalString(
      item.freshness,
      `${path}.freshness`,
      `Источник «${id}»: свежесть`,
    )
    const source: BiSourceDefinition = {
      id,
      label,
      kind,
      path: sourcePath,
      table,
      timeColumn,
      columns,
      ...(freshness === undefined ? {} : { freshness }),
    }
    sources.push(source)
    byId.set(id, source)
  })
  return { sources, byId }
}

function validateDimensions(
  raw: unknown,
  sourcesById: Map<string, BiSourceDefinition>,
): { dimensions: BiDimensionDefinition[]; byId: Map<string, BiDimensionDefinition> } {
  if (!Array.isArray(raw)) fail('Реестр: dimensions должен быть массивом измерений', 'dimensions')
  const dimensions: BiDimensionDefinition[] = []
  const byId = new Map<string, BiDimensionDefinition>()
  raw.forEach((item, index) => {
    const path = `dimensions[${index}]`
    if (!isRecord(item)) fail('Измерение должно быть объектом', path)
    const id = readId(item.id, `${path}.id`, 'Измерение')
    if (byId.has(id)) fail(`Измерение «${id}» объявлено повторно`, `${path}.id`)
    const label = readNonEmptyString(item.label, `${path}.label`, `Измерение «${id}»: подпись`)
    const sourceId = readNonEmptyString(
      item.source,
      `${path}.source`,
      `Измерение «${id}»: источник`,
    )
    const source = sourcesById.get(sourceId)
    if (!source) {
      fail(`Измерение «${id}» ссылается на неизвестный источник «${sourceId}»`, `${path}.source`)
    }
    const column = readNonEmptyString(item.column, `${path}.column`, `Измерение «${id}»: колонка`)
    if (!(column in source.columns)) {
      fail(
        `Измерение «${id}»: колонка «${column}» не описана в источнике «${sourceId}»`,
        `${path}.column`,
      )
    }
    const synonyms = readStringList(
      item.synonyms,
      `${path}.synonyms`,
      `Измерение «${id}»: синонимы`,
    )
    if (!Array.isArray(item.values)) {
      fail(`Измерение «${id}»: values должен быть массивом значений`, `${path}.values`)
    }
    const seenValues = new Set<string>()
    const values: BiDimensionValueDefinition[] = item.values.map((valueRaw, valueIndex) => {
      const valuePath = `${path}.values[${valueIndex}]`
      if (!isRecord(valueRaw)) {
        fail(`Измерение «${id}»: значение должно быть объектом`, valuePath)
      }
      const value = readNonEmptyString(
        valueRaw.value,
        `${valuePath}.value`,
        `Измерение «${id}»: значение`,
      )
      if (seenValues.has(value)) {
        fail(`Измерение «${id}»: значение «${value}» повторяется`, `${valuePath}.value`)
      }
      seenValues.add(value)
      const valueLabel = readNonEmptyString(
        valueRaw.label,
        `${valuePath}.label`,
        `Измерение «${id}»: подпись значения «${value}»`,
      )
      const valueSynonyms = readStringList(
        valueRaw.synonyms,
        `${valuePath}.synonyms`,
        `Измерение «${id}»: синонимы значения «${value}»`,
      )
      return { value, label: valueLabel, synonyms: valueSynonyms }
    })
    const dimension: BiDimensionDefinition = {
      id,
      source: sourceId,
      label,
      column,
      synonyms,
      values,
    }
    dimensions.push(dimension)
    byId.set(id, dimension)
  })
  return { dimensions, byId }
}

function validateAggregate(
  raw: unknown,
  path: string,
  source: BiSourceDefinition,
  metricId: string,
): BiAggregateSpec {
  if (!isRecord(raw)) fail(`Метрика «${metricId}»: агрегат должен быть объектом`, path)
  const opRaw = raw.op
  if (typeof opRaw !== 'string' || !AGGREGATE_OPS.includes(opRaw as BiSimpleAggregateOp)) {
    fail(
      `Метрика «${metricId}»: операция агрегата — sum, avg, min, max, count или countDistinct`,
      `${path}.op`,
    )
  }
  const op = opRaw as BiSimpleAggregateOp
  const hasColumn = raw.column !== undefined && raw.column !== null
  if (op === 'count') {
    if (hasColumn) {
      fail(
        `Метрика «${metricId}»: для count колонка не задаётся — он считает строки`,
        `${path}.column`,
      )
    }
    return { op }
  }
  if (!hasColumn) {
    fail(`Метрика «${metricId}»: для агрегата ${op} нужна колонка`, `${path}.column`)
  }
  const column = raw.column
  if (typeof column !== 'string' || column.trim() === '') {
    fail(`Метрика «${metricId}»: колонка агрегата должна быть непустой строкой`, `${path}.column`)
  }
  if (!(column in source.columns)) {
    fail(
      `Метрика «${metricId}»: колонка «${column}» не описана в источнике «${source.id}»`,
      `${path}.column`,
    )
  }
  return { op, column }
}

function validateRatio(
  raw: unknown,
  path: string,
  source: BiSourceDefinition,
  metricId: string,
): BiRatioSpec {
  if (!isRecord(raw)) fail(`Метрика «${metricId}»: ratio должен быть объектом`, path)
  const numerator = validateAggregate(raw.numerator, `${path}.numerator`, source, metricId)
  const denominator = validateAggregate(raw.denominator, `${path}.denominator`, source, metricId)
  if (raw.scale === undefined || raw.scale === null) {
    return { numerator, denominator }
  }
  if (typeof raw.scale !== 'number' || !Number.isFinite(raw.scale)) {
    fail(`Метрика «${metricId}»: множитель scale должен быть числом`, `${path}.scale`)
  }
  return { numerator, denominator, scale: raw.scale }
}

function validateMetrics(
  raw: unknown,
  sourcesById: Map<string, BiSourceDefinition>,
  dimensionsById: Map<string, BiDimensionDefinition>,
): { metrics: BiMetricDefinition[]; byId: Map<string, BiMetricDefinition> } {
  if (!Array.isArray(raw)) fail('Реестр: metrics должен быть массивом метрик', 'metrics')
  const metrics: BiMetricDefinition[] = []
  const byId = new Map<string, BiMetricDefinition>()
  raw.forEach((item, index) => {
    const path = `metrics[${index}]`
    if (!isRecord(item)) fail('Метрика должна быть объектом', path)
    const id = readId(item.id, `${path}.id`, 'Метрика')
    if (byId.has(id)) fail(`Метрика «${id}» объявлена повторно`, `${path}.id`)
    const label = readNonEmptyString(item.label, `${path}.label`, `Метрика «${id}»: подпись`)
    const description = readNonEmptyString(
      item.description,
      `${path}.description`,
      `Метрика «${id}»: описание`,
    )
    const owner = readNonEmptyString(item.owner, `${path}.owner`, `Метрика «${id}»: владелец`)
    const sourceId = readNonEmptyString(item.source, `${path}.source`, `Метрика «${id}»: источник`)
    const source = sourcesById.get(sourceId)
    if (!source) {
      fail(`Метрика «${id}» ссылается на неизвестный источник «${sourceId}»`, `${path}.source`)
    }
    const unit = readOptionalString(item.unit, `${path}.unit`, `Метрика «${id}»: единица`)
    const synonyms = readStringList(
      item.synonyms,
      `${path}.synonyms`,
      `Метрика «${id}»: синонимы`,
      { required: true },
    )
    const version = readVersion(item.version, `${path}.version`, `Метрика «${id}»`)
    const freshness = readOptionalString(
      item.freshness,
      `${path}.freshness`,
      `Метрика «${id}»: свежесть`,
    )
    const defaultPeriod = parseBiPeriod(item.defaultPeriod, `${path}.defaultPeriod`)

    if (!Array.isArray(item.dimensions)) {
      fail(
        `Метрика «${id}»: dimensions должен быть массивом идентификаторов измерений`,
        `${path}.dimensions`,
      )
    }
    const seenDimensions = new Set<string>()
    const metricDimensions = item.dimensions.map((dimensionRaw, dimIndex) => {
      const dimPath = `${path}.dimensions[${dimIndex}]`
      const dimId = readId(dimensionRaw, dimPath, `Метрика «${id}»: измерение`)
      if (seenDimensions.has(dimId)) {
        fail(`Метрика «${id}»: измерение «${dimId}» перечислено дважды`, dimPath)
      }
      seenDimensions.add(dimId)
      const dimension = dimensionsById.get(dimId)
      if (!dimension) {
        fail(`Метрика «${id}» ссылается на неизвестное измерение «${dimId}»`, dimPath)
      }
      if (dimension.source !== sourceId) {
        fail(
          `Метрика «${id}»: измерение «${dimId}» относится к источнику «${dimension.source}», а не к «${sourceId}»`,
          dimPath,
        )
      }
      return dimId
    })

    const hasAggregate = item.aggregate !== undefined && item.aggregate !== null
    const hasRatio = item.ratio !== undefined && item.ratio !== null
    if (hasAggregate && hasRatio) {
      fail(`Метрика «${id}»: задайте что-то одно — aggregate или ratio`, `${path}.aggregate`)
    }
    if (!hasAggregate && !hasRatio) {
      fail(`Метрика «${id}»: не задан ни aggregate, ни ratio`, `${path}.aggregate`)
    }

    const metric: BiMetricDefinition = {
      id,
      label,
      description,
      owner,
      source: sourceId,
      ...(unit === undefined ? {} : { unit }),
      synonyms,
      ...(hasAggregate
        ? { aggregate: validateAggregate(item.aggregate, `${path}.aggregate`, source, id) }
        : { ratio: validateRatio(item.ratio, `${path}.ratio`, source, id) }),
      defaultPeriod,
      dimensions: metricDimensions,
      version,
      ...(freshness === undefined ? {} : { freshness }),
    }
    metrics.push(metric)
    byId.set(id, metric)
  })
  return { metrics, byId }
}

/**
 * Строгая проверка декларативного реестра. Файлы источников здесь не
 * читаются — это дело коннектора; возвращается нормализованное определение
 * вместе с каталогом `baseDir`, относительно которого разрешаются `source.path`.
 */
export function validateBiDefinition(raw: unknown, baseDir: string): LoadedBiRegistry {
  if (!isRecord(raw)) fail('Реестр BI должен быть JSON-объектом', 'registry')
  const version = readVersion(raw.version, 'version', 'Реестр')
  const name = readNonEmptyString(raw.name, 'name', 'Реестр: имя')
  const description = readOptionalString(raw.description, 'description', 'Реестр: описание')
  const { sources, byId: sourcesById } = validateSources(raw.sources)
  const { dimensions, byId: dimensionsById } = validateDimensions(raw.dimensions, sourcesById)
  const { metrics } = validateMetrics(raw.metrics, sourcesById, dimensionsById)
  const definition: BiDefinition = {
    version,
    name,
    ...(description === undefined ? {} : { description }),
    sources,
    dimensions,
    metrics,
  }
  return { definition, baseDir }
}

/** Разбор JSON-файла реестра (BOM допускается) и строгая проверка контракта. */
export function parseBiRegistryJson(text: string, baseDir: string): LoadedBiRegistry {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  let raw: unknown
  try {
    raw = JSON.parse(body)
  } catch {
    throw new BiRegistryError('Файл реестра BI не является корректным JSON', {
      field: 'registry',
      path: 'registry',
    })
  }
  return validateBiDefinition(raw, baseDir)
}

export function getBiSource(def: BiDefinition, id: string): BiSourceDefinition | undefined {
  return def.sources.find((source) => source.id === id)
}

export function getBiMetric(def: BiDefinition, id: string): BiMetricDefinition | undefined {
  return def.metrics.find((metric) => metric.id === id)
}

export function getBiDimension(def: BiDefinition, id: string): BiDimensionDefinition | undefined {
  return def.dimensions.find((dimension) => dimension.id === id)
}

/** Измерения метрики в порядке, объявленном в `metric.dimensions`. */
export function listBiMetricDimensions(
  def: BiDefinition,
  metric: BiMetricDefinition | string,
): BiDimensionDefinition[] {
  const definition = typeof metric === 'string' ? getBiMetric(def, metric) : metric
  if (!definition) return []
  const result: BiDimensionDefinition[] = []
  for (const id of definition.dimensions) {
    const dimension = getBiDimension(def, id)
    if (dimension) result.push(dimension)
  }
  return result
}

export interface BiCatalogDimensionValue {
  value: string
  label: string
  synonyms: string[]
}

export interface BiCatalogDimension {
  id: string
  label: string
  source: string
  values: BiCatalogDimensionValue[]
}

export interface BiCatalogSource {
  id: string
  label: string
  kind: BiSourceKind
  table: string
  timeColumn: string
  freshness: string | null
}

export interface BiCatalogMetric {
  id: string
  label: string
  description: string
  owner: string
  unit: string | null
  source: string
  version: number
  defaultPeriod: BiPeriodInput
  synonyms: string[]
  dimensions: string[]
  freshness: string | null
}

export interface BiCatalogInfo {
  version: number
  name: string
  description: string | null
  sources: BiCatalogSource[]
  metrics: BiCatalogMetric[]
  dimensions: BiCatalogDimension[]
}

/** Плоский снимок реестра для GraphQL-каталога: без агрегатов и SQL. */
export function biCatalogInfo(def: BiDefinition): BiCatalogInfo {
  return {
    version: def.version,
    name: def.name,
    description: def.description ?? null,
    sources: def.sources.map((source) => ({
      id: source.id,
      label: source.label,
      kind: source.kind,
      table: source.table,
      timeColumn: source.timeColumn,
      freshness: source.freshness ?? null,
    })),
    metrics: def.metrics.map((metric) => ({
      id: metric.id,
      label: metric.label,
      description: metric.description,
      owner: metric.owner,
      unit: metric.unit ?? null,
      source: metric.source,
      version: metric.version,
      defaultPeriod: { ...metric.defaultPeriod },
      synonyms: [...metric.synonyms],
      dimensions: [...metric.dimensions],
      freshness: metric.freshness ?? null,
    })),
    dimensions: def.dimensions.map((dimension) => ({
      id: dimension.id,
      label: dimension.label,
      source: dimension.source,
      values: dimension.values.map((value) => ({
        value: value.value,
        label: value.label,
        synonyms: [...(value.synonyms ?? [])],
      })),
    })),
  }
}
