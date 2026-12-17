/**
 * Детерминированный разбор BI-вопроса по реестру metrics-as-code (B0).
 * Никаких LLM и вероятностей: вопрос → слоты (метрика, период, фильтры
 * измерений, разрез/топ, действие). Любое непонятое содержательное слово —
 * честный отказ, а не догадка (принцип «неверный ответ хуже молчания»).
 */

import { isFillerWord, isStopWord } from '../oracle/decide/dicts.js'
import type {
  BiDefinition,
  BiDimensionDefinition,
  BiFilterInput,
  BiMetricDefinition,
  BiPeriodInput,
  BiQueryInput,
} from './types.js'

export interface ParsedBiQuestion {
  input: BiQueryInput
  understood: string[]
}

interface Token {
  word: string
  index: number
}

function normalize(text: string): Token[] {
  const words = text
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0)
  return words.map((word, index) => ({ word, index }))
}

/** Совпадение слова с основой/формой: равенство или общий префикс от 3 букв. */
function wordMatches(token: string, alias: string): boolean {
  if (token === alias) {
    return true
  }
  const shortest = Math.min(token.length, alias.length)
  if (shortest < 3) {
    return false
  }
  if (token.startsWith(alias) || alias.startsWith(token)) {
    return true
  }
  // Простые падежные окончания: сверяем общий префикс не короче 4 букв.
  if (shortest >= 4) {
    let common = 0
    while (common < shortest && token[common] === alias[common]) {
      common += 1
    }
    return common >= Math.max(4, Math.min(token.length, alias.length) - 2)
  }
  return false
}

function aliasTokens(alias: string): string[] {
  return normalize(alias).map((token) => token.word)
}

function matchAliasAt(tokens: Token[], start: number, alias: string[]): number {
  if (alias.length === 0 || start + alias.length > tokens.length) {
    return -1
  }
  for (let offset = 0; offset < alias.length; offset += 1) {
    if (!wordMatches(tokens[start + offset]!.word, alias[offset]!)) {
      return -1
    }
  }
  return start + alias.length
}

interface AliasHit {
  start: number
  end: number
  score: number
}

function findAliases(
  tokens: Token[],
  consumed: readonly boolean[],
  aliases: readonly string[],
  onlyFree = true,
): AliasHit[] {
  const hits: AliasHit[] = []
  for (const alias of aliases) {
    const words = aliasTokens(alias)
    if (words.length === 0) {
      continue
    }
    for (let index = 0; index < tokens.length; index += 1) {
      if (onlyFree && consumed[index]) {
        continue
      }
      const end = matchAliasAt(tokens, index, words)
      if (end === -1) {
        continue
      }
      if (onlyFree && consumed.slice(index, end).some(Boolean)) {
        continue
      }
      hits.push({ start: index, end, score: words.join(' ').length })
    }
  }
  return hits
}

function consume(consumed: boolean[], hit: { start: number; end: number }): void {
  for (let index = hit.start; index < hit.end; index += 1) {
    consumed[index] = true
  }
}

const METRIC_NOUNS = new Set(['показатель', 'метрика', 'величина'])

function findMetric(
  def: BiDefinition,
  tokens: Token[],
): { metric: BiMetricDefinition; alias: string; start: number; end: number } | { error: string } {
  const candidates: Array<{
    metric: BiMetricDefinition
    alias: string
    start: number
    end: number
    score: number
  }> = []
  for (const metric of def.metrics) {
    const aliases = [metric.label, ...metric.synonyms]
    for (const alias of aliases) {
      const words = aliasTokens(alias)
      if (words.length === 0) {
        continue
      }
      for (let index = 0; index < tokens.length; index += 1) {
        const end = matchAliasAt(tokens, index, words)
        if (end !== -1) {
          candidates.push({
            metric,
            alias,
            start: index,
            end,
            score: words.join(' ').length,
          })
        }
      }
    }
  }
  if (candidates.length === 0) {
    return {
      error: `не понял, о каком показателе вопрос; доступны: ${def.metrics
        .slice(0, 5)
        .map((metric) => metric.label.toLowerCase())
        .join(', ')}…`,
    }
  }
  candidates.sort((left, right) => right.score - left.score || left.start - right.start)
  const best = candidates[0]!
  const tied = candidates.filter(
    (candidate) => candidate.score === best.score && candidate.metric.id !== best.metric.id,
  )
  if (tied.length > 0) {
    const names = new Set([best.metric.label, ...tied.map((entry) => entry.metric.label)])
    return {
      error: `вопрос неоднозначен: подходит несколько показателей — ${[...names].join(', ')}`,
    }
  }
  return {
    metric: best.metric,
    alias: best.alias,
    start: best.start,
    end: best.end,
  }
}

const RANK_CUES = [
  'больше всего',
  'меньше всего',
  'наибольш',
  'наименьш',
  'самый',
  'самая',
  'самое',
  'самые',
  'лидер',
  'лидир',
  'топ',
  'рейтинг',
  'лучше',
  'лучший',
  'лучшая',
  'лучшее',
  'худше',
  'худший',
  'худшая',
  'худшее',
  'максимальн',
  'минимальн',
]
const ASC_CUES = ['меньше всего', 'наименьш', 'минимальн', 'худш', 'самый низкий', 'самая низкая']
const DESC_CUES = [
  'больше всего',
  'наибольш',
  'максимальн',
  'лучше',
  'лучший',
  'лидер',
  'лидир',
  'самый высокий',
  'самая высокая',
]

function hasPhrase(
  tokens: Token[],
  cues: readonly string[],
): { hit: AliasHit; cue: string } | null {
  for (const cue of cues) {
    const words = aliasTokens(cue)
    for (let index = 0; index < tokens.length; index += 1) {
      const end = matchAliasAt(tokens, index, words)
      if (end !== -1) {
        return { hit: { start: index, end, score: words.join(' ').length }, cue }
      }
    }
  }
  return null
}

function findDimensionByLabel(
  def: BiDefinition,
  tokens: Token[],
  consumed: readonly boolean[],
  metric: BiMetricDefinition,
): { dim: BiDimensionDefinition; hit: AliasHit } | null | { error: string } {
  const allowedIds = new Set(metric.dimensions)
  const hits: Array<{ dim: BiDimensionDefinition; hit: AliasHit }> = []
  for (const dim of def.dimensions) {
    if (dim.source !== metric.source) {
      continue
    }
    const aliases = [dim.label, ...(dim.synonyms ?? [])]
    for (const hit of findAliases(tokens, consumed, aliases)) {
      hits.push({ dim, hit })
    }
  }
  if (hits.length === 0) {
    return null
  }
  hits.sort((left, right) => right.hit.score - left.hit.score || left.hit.start - right.hit.start)
  const best = hits[0]!
  const distinct = new Set(
    hits.filter((entry) => entry.hit.score === best.hit.score).map((entry) => entry.dim.id),
  )
  if (distinct.size > 1) {
    return { error: `вопрос неоднозначен по измерению: ${[...distinct].join(', ')}` }
  }
  if (!allowedIds.has(best.dim.id)) {
    return { error: `показатель «${metric.label}» не поддерживает измерение «${best.dim.label}»` }
  }
  return best
}

function parseRankStyle(
  def: BiDefinition,
  tokens: Token[],
  consumed: boolean[],
  metric: BiMetricDefinition,
): { groupBy: string | null; order: 'desc' | 'asc'; limit: number } | { error: string } {
  const rank = hasPhrase(tokens, RANK_CUES)
  const asc = hasPhrase(tokens, ASC_CUES)
  const desc = hasPhrase(tokens, DESC_CUES)
  const byDim = findDimensionByLabel(def, tokens, consumed, metric)
  if (byDim != null && 'error' in byDim) {
    return byDim
  }
  const poIndex = tokens.findIndex((token) => token.word === 'по' && !consumed[token.index])
  const byDimensionPhrase =
    byDim != null && byDim.hit != null && poIndex !== -1 && byDim.hit.start > poIndex
  const questionWord = tokens.some(
    (token) =>
      !consumed[token.index] &&
      ['какой', 'какая', 'какое', 'какие', 'каком', 'какую', 'каких', 'кто', 'где'].includes(
        token.word,
      ),
  )
  let groupBy: string | null = null
  if (byDim != null && byDim.hit != null && (rank != null || byDimensionPhrase || questionWord)) {
    groupBy = byDim.dim.id
    consume(consumed, byDim.hit)
  } else if (rank != null && byDim == null) {
    // «кто больше всего…» без названного измерения — по первому измерению метрики.
    const first = def.dimensions.find(
      (dim) => dim.source === metric.source && metric.dimensions.includes(dim.id),
    )
    if (first == null) {
      return { error: `показатель «${metric.label}» не поддерживает разрез по измерениям` }
    }
    groupBy = first.id
  }
  if (rank != null) {
    consume(consumed, rank.hit)
  }
  if (asc != null) {
    consume(consumed, asc.hit)
  }
  if (desc != null) {
    consume(consumed, desc.hit)
  }
  // «топ-3», «топ 3»
  let limit = 5
  for (let index = 0; index < tokens.length; index += 1) {
    if (tokens[index]!.word === 'топ') {
      const next = tokens[index + 1]
      if (next != null && /^\d{1,2}$/.test(next.word)) {
        limit = Math.min(Math.max(Number(next.word), 1), 50)
        consumed[index] = true
        consumed[index + 1] = true
      }
    }
  }
  const order = asc != null ? 'asc' : desc != null ? 'desc' : 'desc'
  return { groupBy, order, limit }
}

function matchDimensionValues(
  def: BiDefinition,
  tokens: Token[],
  consumed: boolean[],
  metric: BiMetricDefinition,
): { filters: BiFilterInput[]; labels: string[] } | { error: string } {
  const allowed = new Set(metric.dimensions)
  const filters: BiFilterInput[] = []
  const labels: string[] = []
  for (const dim of def.dimensions) {
    if (dim.source !== metric.source) {
      continue
    }
    const matchedValues: string[] = []
    const matchedLabels: string[] = []
    for (const entry of dim.values) {
      const aliases = [entry.label, entry.value, ...(entry.synonyms ?? [])]
      const hits = findAliases(tokens, consumed, aliases).sort(
        (left, right) => left.start - right.start || right.score - left.score,
      )
      for (const hit of hits) {
        // Один фрагмент не может быть значением дважды.
        if (consumed.slice(hit.start, hit.end).some(Boolean)) {
          continue
        }
        if (!allowed.has(dim.id)) {
          return { error: `показатель «${metric.label}» не поддерживает измерение «${dim.label}»` }
        }
        consume(consumed, hit)
        if (!matchedValues.includes(entry.value)) {
          matchedValues.push(entry.value)
          matchedLabels.push(entry.label)
        }
        labels.push(`${dim.label}: ${entry.label}`)
        break
      }
    }
    if (matchedValues.length > 0) {
      filters.push({ dimension: dim.id, values: matchedValues })
    }
  }
  return { filters, labels }
}

const MONTH_ROOTS: ReadonlyArray<{ root: string; month: number }> = [
  { root: 'январ', month: 1 },
  { root: 'феврал', month: 2 },
  { root: 'март', month: 3 },
  { root: 'апрел', month: 4 },
  { root: 'ма', month: 5 },
  { root: 'июн', month: 6 },
  { root: 'июл', month: 7 },
  { root: 'август', month: 8 },
  { root: 'сентябр', month: 9 },
  { root: 'октябр', month: 10 },
  { root: 'ноябр', month: 11 },
  { root: 'декабр', month: 12 },
]

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  один: 1,
  одну: 1,
  одна: 1,
  два: 2,
  две: 2,
  три: 3,
  четыре: 4,
  пять: 5,
  шесть: 6,
  семь: 7,
  восемь: 8,
  девять: 9,
  десять: 10,
  одиннадцать: 11,
  двенадцать: 12,
  пятнадцать: 15,
  тридцать: 30,
  шестьдесят: 60,
  девяносто: 90,
  сто: 100,
  полгода: 180,
}

function numberOf(token: Token): number | null {
  if (/^\d+$/.test(token.word)) {
    return Number(token.word)
  }
  return NUMBER_WORDS[token.word] ?? null
}

function monthFromToken(token: string): number | null {
  for (const entry of MONTH_ROOTS) {
    if (entry.root === 'ма') {
      if (['май', 'мая', 'мае', 'маю'].includes(token)) {
        return 5
      }
      continue
    }
    if (token.startsWith(entry.root)) {
      return entry.month
    }
  }
  return null
}

function parsePeriod(
  tokens: Token[],
  consumed: boolean[],
  nowMs: number,
): { period: BiPeriodInput; explicit: boolean; matchedLabel: string } | null {
  const now = new Date(nowMs)
  const year = now.getUTCFullYear()
  const month = now.getUTCMonth() + 1
  const free = (index: number): boolean => index >= 0 && index < tokens.length && !consumed[index]
  const mark = (from: number, to: number): void => {
    for (let index = from; index <= to; index += 1) {
      if (index >= 0 && index < tokens.length) {
        consumed[index] = true
      }
    }
  }
  const finish = (
    period: BiPeriodInput,
    label: string,
    ranges: Array<[number, number]>,
  ): { period: BiPeriodInput; explicit: true; matchedLabel: string } => {
    for (const [from, to] of ranges) {
      mark(from, to)
    }
    return { period, explicit: true, matchedLabel: label }
  }

  // 1. «сегодня» / «вчера».
  for (const token of tokens) {
    if (!free(token.index)) {
      continue
    }
    if (token.word === 'сегодня' || token.word === 'сейчас') {
      return finish({ kind: 'today' }, 'сегодня', [[token.index, token.index]])
    }
    if (token.word === 'вчера' || token.word === 'вчерашний' || token.word === 'вчерашняя') {
      return finish({ kind: 'yesterday' }, 'вчера', [[token.index, token.index]])
    }
  }

  // 2. Месяц: «в ноябре 2026», «за ноябрь», «в прошлом месяце».
  for (let index = 0; index < tokens.length; index += 1) {
    if (!free(index)) {
      continue
    }
    const token = tokens[index]!
    const monthNo = monthFromToken(token.word)
    if (monthNo != null) {
      let periodYear = year
      let end = index
      const next = tokens[index + 1]
      if (next != null && free(index + 1) && /^(19|20)\d{2}$/.test(next.word)) {
        periodYear = Number(next.word)
        end = index + 1
        if (tokens[end + 1]?.word.startsWith('год') && free(end + 1)) {
          end += 1
        }
      }
      return finish(
        { kind: 'month', year: periodYear, month: monthNo },
        `месяц ${monthNo} ${periodYear}`,
        [[index, end]],
      )
    }
    if (
      (token.word === 'месяц' || token.word === 'месяце' || token.word === 'месяца') &&
      free(index - 1) &&
      /^(?:прошл|прошедш|предыдущ|этом|этот|эта|эту|эти|текущ|следующ)/.test(
        tokens[index - 1]!.word,
      )
    ) {
      const prev = tokens[index - 1]!.word
      const base = new Date(Date.UTC(year, month - 1, 1))
      let targetYear = base.getUTCFullYear()
      let targetMonth = base.getUTCMonth() + 1
      if (/^(?:прошл|прошедш|предыдущ)/.test(prev)) {
        targetMonth -= 1
        if (targetMonth === 0) {
          targetMonth = 12
          targetYear -= 1
        }
      } else if (/^следующ/.test(prev)) {
        targetMonth += 1
        if (targetMonth === 13) {
          targetMonth = 1
          targetYear += 1
        }
      }
      return finish(
        { kind: 'month', year: targetYear, month: targetMonth },
        `месяц ${targetMonth} ${targetYear}`,
        [[index - 1, index]],
      )
    }
  }

  // 3. «в 2026 году», «за 2026» — календарный год.
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!
    if (!free(index) || !/^(19|20)\d{2}$/.test(token.word)) {
      continue
    }
    const next = tokens[index + 1]
    const prev = tokens[index - 1]
    const yearContext =
      (next != null && free(index + 1) && next.word.startsWith('год')) ||
      tokens.some(
        (entry) => entry.word === 'год' && Math.abs(entry.index - index) <= 2 && free(entry.index),
      ) ||
      (prev != null && ['в', 'за'].includes(prev.word)) ||
      tokens.some(
        (entry) =>
          ['прошлом', 'прошедшем', 'этом', 'текущем'].includes(entry.word) &&
          Math.abs(entry.index - index) <= 2,
      )
    if (!yearContext) {
      continue
    }
    // «за последние 2026 дней» — не год, а число дней.
    if (next != null && next.word.startsWith('дн')) {
      continue
    }
    let end = index
    if (next != null && next.word.startsWith('год') && free(index + 1)) {
      end = index + 1
    }
    return finish({ kind: 'year', year: Number(token.word) }, `год ${token.word}`, [[index, end]])
  }
  for (const token of tokens) {
    if (!free(token.index)) {
      continue
    }
    const next = tokens[token.index + 1]
    if (
      next != null &&
      free(next.index) &&
      next.word.startsWith('год') &&
      /^(?:прошл|прошедш|предыдущ)/.test(token.word)
    ) {
      return finish({ kind: 'year', year: year - 1 }, `год ${year - 1}`, [
        [token.index, next.index],
      ])
    }
    if (
      next != null &&
      free(next.index) &&
      next.word.startsWith('год') &&
      /^(?:этом|этот|эта|эту|текущ)/.test(token.word)
    ) {
      return finish({ kind: 'year', year }, `год ${year}`, [[token.index, next.index]])
    }
  }

  // 4. «за последние N дней/недель/месяцев/лет», «за N дней».
  for (let index = 0; index < tokens.length; index += 1) {
    if (!free(index)) {
      continue
    }
    const token = tokens[index]!
    const value = numberOf(token)
    if (value == null) {
      continue
    }
    for (let offset = 1; offset <= 2; offset += 1) {
      const unit = tokens[index + offset]
      if (unit == null || !free(unit.index)) {
        continue
      }
      if (unit.word.startsWith('полгода')) {
        continue
      }
      let days: number | null = null
      if (unit.word.startsWith('дн') || unit.word.startsWith('день')) {
        days = value
      } else if (unit.word.startsWith('недел')) {
        days = value * 7
      } else if (unit.word.startsWith('месяц') || unit.word.startsWith('мес')) {
        days = value * 30
      } else if (unit.word.startsWith('квартал')) {
        days = value * 90
      } else if (unit.word.startsWith('год') || unit.word.startsWith('лет')) {
        days = value * 365
      }
      if (days == null) {
        continue
      }
      const from = index
      const to = Math.max(index, unit.index)
      return finish(
        { kind: 'lastDays', days: Math.min(Math.max(Math.trunc(days), 1), 3650) },
        `${Math.min(Math.max(Math.trunc(days), 1), 3650)} дней`,
        [[from, to]],
      )
    }
  }

  // 5. Единичные относительные слова: «за неделю», «за месяц», «за квартал», «за последний год», «полгода».
  for (let index = 0; index < tokens.length; index += 1) {
    if (!free(index)) {
      continue
    }
    const token = tokens[index]!
    if (token.word === 'полгода' || token.word === 'полугодие') {
      return finish({ kind: 'lastDays', days: 180 }, '180 дней', [[index, index]])
    }
    if (token.word.startsWith('недел')) {
      return finish({ kind: 'lastDays', days: 7 }, '7 дней', [[index, index]])
    }
    if (token.word.startsWith('квартал')) {
      return finish({ kind: 'lastDays', days: 90 }, '90 дней', [[index, index]])
    }
    if (token.word.startsWith('месяц')) {
      return finish({ kind: 'lastDays', days: 30 }, '30 дней', [[index, index]])
    }
    if (token.word.startsWith('год') || token.word === 'лет') {
      // «в прошлом году» уже разобран выше; здесь «за год», «за последний год».
      return finish({ kind: 'lastDays', days: 365 }, '365 дней', [[index, index]])
    }
  }

  return null
}

const ACTION_CUES = [
  'изменен',
  'изменил',
  'изменилась',
  'изменился',
  'изменилось',
  'изменились',
  'динамик',
  'выросла',
  'вырос',
  'выросло',
  'выросли',
  'упала',
  'упал',
  'упало',
  'упали',
  'снизилась',
  'снизился',
  'увеличилась',
  'увеличился',
  'уменьшилась',
  'уменьшился',
  'рост',
  'падение',
  'насколько',
]

function detectAction(tokens: Token[], consumed: boolean[]): 'change' | 'value' {
  const phrase = tokens.map((token) => token.word).join(' ')
  if (phrase.includes('по сравнению') || phrase.includes('на сколько')) {
    return 'change'
  }
  for (const token of tokens) {
    if (consumed[token.index]) {
      continue
    }
    if (ACTION_CUES.some((cue) => token.word.startsWith(cue))) {
      consumed[token.index] = true
      return 'change'
    }
  }
  return 'value'
}

function countWordsText(value: number): string {
  const mod100 = value % 100
  const mod10 = value % 10
  const days =
    mod100 >= 11 && mod100 <= 14
      ? 'дней'
      : mod10 === 1
        ? 'день'
        : mod10 >= 2 && mod10 <= 4
          ? 'дня'
          : 'дней'
  return `${value} ${days}`
}

const ANSWER_EXTRA_WORDS = new Set([
  'какой',
  'какая',
  'какое',
  'какие',
  'каком',
  'какую',
  'каких',
  'сколько',
  'кто',
  'где',
  'что',
  'чем',
  'дал',
  'дала',
  'дало',
  'дали',
  'дает',
  'дают',
  'принес',
  'принесла',
  'принесло',
  'принесли',
  'получил',
  'получила',
  'получило',
  'получили',
  'составил',
  'составила',
  'составило',
  'составили',
  'был',
  'была',
  'было',
  'были',
  'есть',
  'стал',
  'стала',
  'стало',
  'стали',
  'среди',
  'между',
  'только',
  'всего',
  'всех',
  'руб',
  'рублях',
  'рублей',
  'процент',
  'процентах',
  'процентов',
  'разрез',
  'разрезе',
  'месяцев',
  'месяца',
  'показать',
  'покажи',
  'скажи',
  'назови',
  'посчитай',
  'рассчитай',
  'равна',
  'равен',
  'равно',
  'составляет',
  'насколько',
  'сильно',
  'период',
  'периодом',
  'периоду',
  'сравнению',
  'предыдущим',
  'предыдущего',
])

function periodPhrase(period: BiPeriodInput): string {
  const months = [
    'январь',
    'февраль',
    'март',
    'апрель',
    'май',
    'июнь',
    'июль',
    'август',
    'сентябрь',
    'октябрь',
    'ноябрь',
    'декабрь',
  ]
  switch (period.kind) {
    case 'today':
      return 'за сегодня'
    case 'yesterday':
      return 'за вчера'
    case 'lastDays':
      return `за ${countWordsText(period.days ?? 30)}`
    case 'month':
      return `за ${months[(period.month ?? 1) - 1]} ${period.year}`
    case 'year':
      return `за ${period.year} год`
  }
}

/**
 * Разбор вопроса по реестру. Возвращает либо слоты для `biQuery`, либо
 * причину честного отказа по-русски.
 */
export function parseBiQuestion(
  def: BiDefinition,
  question: string,
  nowMs: number = Date.now(),
): ParsedBiQuestion | { error: string } {
  const text = question.trim()
  if (text.length < 2) {
    return { error: 'пустой вопрос — назовите показатель и период' }
  }
  const tokens = normalize(text)
  if (tokens.length === 0) {
    return { error: 'пустой вопрос — назовите показатель и период' }
  }
  // Произвольные интервалы «с 1 по 30 ноября» B0 не поддерживает: честный отказ.
  for (let index = 0; index < tokens.length; index += 1) {
    const word = tokens[index]!.word
    if (['с', 'со'].includes(word)) {
      const nearNumber = tokens
        .slice(index + 1, index + 3)
        .some((token) => /^\d{1,2}$/.test(token.word))
      const hasPo = tokens.slice(index + 1, index + 5).some((token) => token.word === 'по')
      if (nearNumber && hasPo) {
        return {
          error:
            'произвольные интервалы дат пока не поддерживаются — назовите период: сегодня, вчера, за N дней, месяц или год',
        }
      }
    }
  }
  const consumed = new Array<boolean>(tokens.length).fill(false)
  const understood: string[] = []

  const metricResult = findMetric(def, tokens)
  if ('error' in metricResult) {
    return { error: metricResult.error }
  }
  const metric = metricResult.metric
  consume(consumed, { start: metricResult.start, end: metricResult.end })
  understood.push(metric.label)

  const rank = parseRankStyle(def, tokens, consumed, metric)
  if ('error' in rank) {
    return { error: rank.error }
  }
  if (rank.groupBy != null) {
    const dim = def.dimensions.find((entry) => entry.id === rank.groupBy)
    understood.push(`разрез: ${dim?.label ?? rank.groupBy}`)
  }

  const values = matchDimensionValues(def, tokens, consumed, metric)
  if ('error' in values) {
    return { error: values.error }
  }
  understood.push(...values.labels)

  const periodResult = parsePeriod(tokens, consumed, nowMs)
  const period = periodResult?.period ?? metric.defaultPeriod
  understood.push(periodPhrase(period))

  const action = detectAction(tokens, consumed)
  if (action === 'change') {
    understood.push('изменение к предыдущему периоду')
  } else {
    understood.push('сумма за период')
  }

  // Строгость: всё содержательное, что не попало в слоты, — повод отказаться.
  const leftover = tokens.filter(
    (token) =>
      !consumed[token.index] &&
      !isStopWord(token.word) &&
      !isFillerWord(token.word) &&
      !METRIC_NOUNS.has(token.word) &&
      !ANSWER_EXTRA_WORDS.has(token.word) &&
      numberOf(token) == null &&
      !/^(?:топ|лидер|сам|больше|меньше|наибольш|наименьш|максимальн|минимальн|лучше|хуже|последн|сравнен|изменен|изменил|выросл|вырос|упал|снизил|увелич|уменьш|динамик|рост|падени|средн|общ|суммарн|итог)/.test(
        token.word,
      ),
  )
  if (leftover.length > 0) {
    const word = leftover[0]!.word
    return {
      error: `не понял слово «${word}» — уточните вопрос или назовите показатель и период иначе`,
    }
  }

  const input: BiQueryInput = {
    metric: metric.id,
    period,
    filters: values.filters,
    groupBy: rank.groupBy,
    limit: rank.limit,
    action,
    order: rank.order,
  }
  return { input, understood }
}
