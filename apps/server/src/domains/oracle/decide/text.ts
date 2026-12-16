/**
 * Нормализация вопроса решателем Femida: нижний регистр, «ё» → «е»,
 * пунктуация в промежутки. Сохраняются сведения о заглавной букве слова
 * (для узнавания неизвестных сущностей) и о соседях (для правила
 * «предлог места или объекта + незнакомое слово»).
 */

export interface Token {
  /** Слово в нижнем регистре, «ё» заменена на «е». */
  word: string
  /** Слово как в вопросе (регистр сохранён), без пунктуации. */
  raw: string
  /** В вопросе слово стояло с заглавной буквы. */
  capital: boolean
  /** Сосед слева в нижнем регистре; null — слово в начале вопроса. */
  prev: string | null
  /** Сосед справа в нижнем регистре; null — слово в конце вопроса. */
  next: string | null
  /** Номер слова в вопросе, с нуля. */
  index: number
}

export interface Question {
  /** Текст в нижнем регистре, пунктуация заменена на пробелы. */
  text: string
  tokens: Token[]
}

/** Всё, что не буква и не цифра, — граница слова. */
const SEPARATORS = /[^\p{L}\p{N}]+/gu

/**
 * Частые опечатки и числительные словами (12 круг): «ультрфаиолет»,
 * «срыднем», «ноёбре», «прамо»; «девяносто дней» → «90 дней» — период
 * на N дней не теряется.
 */
const WORD_FIXES: ReadonlyArray<[RegExp, string]> = [
  [/ультрфаиолет/g, 'ультрафиолет'],
  [/срыднем/g, 'средним'],
  [/прамо/g, 'прямо'],
  // Числительное перед «дней / дня» — период на N дней; составные
  // («двадцать один день») не трогаем.
  [/девяносто (?=дней|дня)/g, '90 '],
  [/восемьдесят (?=дней|дня)/g, '80 '],
  [/семьдесят (?=дней|дня)/g, '70 '],
  [/шестьдесят (?=дней|дня)/g, '60 '],
  [/пятьдесят (?=дней|дня)/g, '50 '],
  [/сорок (?=дней|дня)/g, '40 '],
  [/тридцать (?=дней|дня)/g, '30 '],
]

function fixWords(text: string): string {
  let result = text
  for (const [pattern, replacement] of WORD_FIXES) {
    result = result.replace(pattern, replacement)
  }
  return result
}

export function normalizeQuestion(input: string): Question {
  const original = fixWords(input.replaceAll('ё', 'е').replaceAll('Ё', 'Е'))
  const raws: string[] = []
  for (const chunk of original.split(SEPARATORS)) {
    const raw = chunk.trim()
    if (raw.length > 0) {
      raws.push(raw)
    }
  }
  const tokens: Token[] = raws.map((raw, index) => ({
    word: raw.toLowerCase(),
    raw,
    capital: /^[A-ZА-Я]/.test(raw),
    prev: index > 0 ? (raws[index - 1]?.toLowerCase() ?? null) : null,
    next: index + 1 < raws.length ? (raws[index + 1]?.toLowerCase() ?? null) : null,
    index,
  }))
  return { text: tokens.map((token) => token.word).join(' '), tokens }
}
