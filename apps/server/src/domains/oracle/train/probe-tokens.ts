// Временный зонд: токены вопросов после normalizeQuestion.
import { readFileSync } from 'node:fs'
import { normalizeQuestion } from '../decide/text.js'

const file = process.argv[2] ?? ''
for (const q of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
  const question = normalizeQuestion(q)
  console.log(q)
  console.log('  ' + question.tokens.map((t) => t.word).join(' | '))
}
