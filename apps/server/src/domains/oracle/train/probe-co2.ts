// matchesKnown для co2 + заглавная в токене.
import { normalizeQuestion } from '../decide/text.js'
import { METRIC_WORD_KEYS } from '../decide/evidence.js'
import { wordKey } from '../decide/stem.js'

const q = normalizeQuestion(
  'сколько CO2 на киловатт-час прогнозируют в среднем на ближайшие два дня?',
)
console.log('токены:', q.tokens.map((t) => `${t.word}:${t.capital ? 'C' : 'c'}`).join(' '))
console.log('wordKey(co2):', JSON.stringify(wordKey('co2')))
console.log('co2 в METRIC_WORD_KEYS:', METRIC_WORD_KEYS.has('co2'))
console.log(
  'ключи, начинающиеся на co:',
  [...METRIC_WORD_KEYS].filter((w) => w.startsWith('co')).slice(0, 5),
)
