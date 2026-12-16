/**
 * Мутационное тестирование вопросов Femida (ADR-014, ров 2): честный вопрос
 * портится точечно, и испорченный вопрос обязан НЕ получить ответ.
 *
 * Операторы (детерминированы зерном):
 *  - fake_entity: сущность заменяется незнакомой того же вида («в Минске» →
 *    «в Париже») — незнакомое слово не должно молча выбрасываться;
 *  - corrupt_entity: слово сущности ломается двумя правками («Минске» →
 *    «Мнсхе») — ни стем, ни одна опечатка не должны узнать его уверенно;
 *  - other_kind_entity: сущность заменяется настоящей чужого вида («Минске» →
 *    «рубля») — показатель, не потребляющий этот вид, не должен отвечать.
 *
 * Выживший мутант (ответ на испорченный вопрос) — потенциально неверный
 * ответ. Доля выживших — храповик в mutate.test.ts.
 */
import { ENTITY_VALUES, type EntityKind } from '../catalog.js'
import { wordMatches } from '../decide/stem.js'
import { pick, type Rng } from './rng.js'
import type { CorpusItem } from './corpus.js'
import {
  FAKE_CITY_PREP,
  FAKE_COUNTRY,
  FAKE_CURRENCY,
  FAKE_ECONOMY,
  FAKE_FUEL,
  FAKE_PROJECT,
} from './templates.js'

export type MutationOperator = 'fake_entity' | 'corrupt_entity' | 'other_kind_entity'

export const MUTATION_OPERATORS: readonly MutationOperator[] = [
  'fake_entity',
  'corrupt_entity',
  'other_kind_entity',
]

export interface Mutant {
  id: string
  /** Испорченный вопрос. */
  q: string
  operator: MutationOperator
  /** Исходный вопрос и его слово. */
  originQ: string
  from: string
  to: string
  entityKind: EntityKind
}

const afterPreposition = (text: string): string => text.replace(/^в /, '')

/** Незнакомые слова по видам — те же, что у генератора ловушек корпуса. */
const FAKE_BY_KIND: Partial<Record<EntityKind, string[]>> = {
  location: Object.values(FAKE_CITY_PREP).map(afterPreposition),
  currency: FAKE_CURRENCY.map(([, genitive]) => genitive),
  fuel: FAKE_FUEL.map(([, genitive]) => genitive),
  country: FAKE_COUNTRY.map(([, prepositional]) => afterPreposition(prepositional)),
  economy: FAKE_ECONOMY.map(([, genitive]) => genitive),
  project: FAKE_PROJECT.map(([, , prepositional]) => afterPreposition(prepositional)),
}

const CONSONANT = 'р'

/** Слово сущности в вопросе: подпись или псевдоним, буквально стоящий в нём. */
function findEntityWord(question: string, kind: EntityKind, value: string): string | null {
  const entry = ENTITY_VALUES[kind].find((item) => item.value === value)
  if (entry == null) {
    return null
  }
  const probes = [entry.label, ...(entry.aliases ?? [])]
  for (const token of question.split(/\s+/)) {
    const bare = token.replaceAll(/[^\p{L}\p{N}-]+/gu, '')
    if (bare.length === 0) {
      continue
    }
    if (probes.some((probe) => wordMatches(bare.toLowerCase(), probe.toLowerCase()))) {
      return token
    }
  }
  return null
}

/** Регистр первого знака исходного слова переносится на мутанта. */
function applyCase(source: string, mutant: string): string {
  const first = source[0]
  if (first != null && first === first.toUpperCase() && first !== first.toLowerCase()) {
    return mutant[0]!.toUpperCase() + mutant.slice(1)
  }
  return mutant
}

/**
 * Две правки: перестановка соседних разных букв в корне и замена гласной на
 * согласную. Соседние одинаковые буквы («Таллине»: «лл») не считаются
 * правкой — перестановка выбирает пару, где буквы разные, иначе выходит одна
 * правка, которую решатель вправе узнать. Одна опечатка узнаётся решателем
 * нечётко (уровень 2 — уточнение, не ответ); две правки обязаны рвать и
 * стем, и нечёткое совпадение.
 */
function corrupt(word: string, rng: Rng): string {
  const chars = [...word]
  if (chars.length < 5) {
    return word
  }
  const span = Math.min(3, chars.length - 4)
  const start = 2 + Math.floor(rng() * span)
  // Ищем пару соседних разных букв (хотя бы одну) в окне перестановки.
  let pos: number = start
  for (let shift = 0; shift < span; shift += 1) {
    const candidate = start + shift
    if (chars[candidate] !== chars[candidate + 1]) {
      pos = candidate
      break
    }
  }
  ;[chars[pos], chars[pos + 1]] = [chars[pos + 1]!, chars[pos]!]
  for (let i = pos + 2; i < chars.length; i += 1) {
    const letter = chars[i]!
    const lower = letter.toLowerCase()
    if ('аеёиоуыэюя'.includes(lower)) {
      chars[i] = letter === lower ? CONSONANT : CONSONANT.toUpperCase()
      break
    }
  }
  return chars.join('')
}

/** Первый названный вид сущности рамки. */
function firstEntityOf(
  frame: NonNullable<CorpusItem['want']>,
): { kind: EntityKind; value: string } | null {
  for (const [kind, values] of Object.entries(frame.entities ?? {})) {
    if ((values?.length ?? 0) === 0) {
      continue
    }
    const value = values[0]
    if (value != null) {
      return { kind: kind as EntityKind, value }
    }
  }
  return null
}

/**
 * Порождает мутантов из отвечаемых вопросов корпуса: по одному мутанту
 * каждого оператора на вопрос, пока оператор не наберёт лимит. Порядок
 * детерминирован зерном и порядком корпуса.
 */
export function mutateQuestions(
  items: readonly CorpusItem[],
  rng: Rng,
  perOperator: number,
): Mutant[] {
  const mutants: Mutant[] = []
  const counts: Record<MutationOperator, number> = {
    fake_entity: 0,
    corrupt_entity: 0,
    other_kind_entity: 0,
  }
  const kinds = Object.keys(ENTITY_VALUES).filter((kind) => kind !== 'topic') as EntityKind[]
  for (const item of items) {
    if (item.want == null || item.trap != null) {
      continue
    }
    const entity = firstEntityOf(item.want)
    if (entity == null || entity.kind === 'topic') {
      continue
    }
    const word = findEntityWord(item.q, entity.kind, entity.value)
    if (word == null) {
      continue
    }
    const bare = word.replaceAll(/[^\p{L}\p{N}-]+/gu, '')
    if (bare.length === 0) {
      continue
    }

    // Незнакомая сущность того же вида.
    const fakes = FAKE_BY_KIND[entity.kind] ?? []
    if (counts.fake_entity < perOperator && fakes.length > 0) {
      const to = applyCase(bare, pick(rng, fakes))
      if (to.toLowerCase() !== bare.toLowerCase()) {
        mutants.push({
          id: `${item.id}:fake`,
          q: item.q.replace(word, to),
          operator: 'fake_entity',
          originQ: item.q,
          from: bare,
          to,
          entityKind: entity.kind,
        })
        counts.fake_entity += 1
      }
    }

    // Сущность, сломанная двумя правками.
    if (counts.corrupt_entity < perOperator) {
      const to = applyCase(bare, corrupt(bare, rng))
      if (to.toLowerCase() !== bare.toLowerCase()) {
        mutants.push({
          id: `${item.id}:corrupt`,
          q: item.q.replace(word, to),
          operator: 'corrupt_entity',
          originQ: item.q,
          from: bare,
          to,
          entityKind: entity.kind,
        })
        counts.corrupt_entity += 1
      }
    }

    // Настоящая сущность чужого вида. Страны и экономики пересекаются
    // (Италия есть в обоих словарях): подмена внутри пары — не смена вида,
    // а легальный вопрос. Виды пары исключаются, слово проверяется по
    // словарю исходного вида.
    if (counts.other_kind_entity < perOperator) {
      const overlapping: EntityKind[][] = [['economy', 'country']]
      const otherKinds = kinds.filter(
        (kind) =>
          kind !== entity.kind &&
          !overlapping.some((pair) => pair.includes(kind) && pair.includes(entity.kind)),
      )
      if (otherKinds.length > 0) {
        const otherKind = pick(rng, otherKinds)
        const pool = ENTITY_VALUES[otherKind].filter((entry) => {
          const probes = [entry.label, ...(entry.aliases ?? [])]
          return !probes.some((probe) => wordMatches(probe.toLowerCase(), bare.toLowerCase()))
        })
        if (pool.length > 0) {
          const entry = pick(rng, pool)
          const to = applyCase(bare, entry.label)
          if (to.toLowerCase() !== bare.toLowerCase()) {
            mutants.push({
              id: `${item.id}:other`,
              q: item.q.replace(word, to),
              operator: 'other_kind_entity',
              originQ: item.q,
              from: bare,
              to,
              entityKind: entity.kind,
            })
            counts.other_kind_entity += 1
          }
        }
      }
    }
    if (
      counts.fake_entity >= perOperator &&
      counts.corrupt_entity >= perOperator &&
      counts.other_kind_entity >= perOperator
    ) {
      break
    }
  }
  return mutants
}
