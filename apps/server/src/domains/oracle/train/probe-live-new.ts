// Живой дым новых источников: сбор → движок → значение.
import { getDb, getDataUntil } from '../../../db.js'
import { setOracleStorage } from '../engine.js'
import { passGates } from '../decide/gates.js'
import { decide } from '../decide/decide.js'
import { answerFrame } from '../engine.js'
import { collectSport } from '../../../collector/sources/sport.js'
import { collectNews } from '../../../collector/sources/news.js'
import { collectPolitics } from '../../../collector/sources/politics.js'

setOracleStorage({ getDb, getDataUntil })

const db = getDb()
const countOf = (table: string): number =>
  (db.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c

const sport = await collectSport()
const news = await collectNews()
const politics = await collectPolitics()
console.log(
  `sport: +${sport.inserted}/~${sport.updated} (матчей ${countOf('sport_matches')}, игр ${countOf('sport_team_games')})`,
)
console.log(`news: +${news.inserted}/~${news.updated} (новостей ${countOf('news_stories')})`)
console.log(
  `politics: +${politics.inserted}/~${politics.updated} (петиций ${countOf('politics_petitions')})`,
)

const QUESTIONS = [
  'сколько матчей сыграно за неделю',
  'сколько голов забил Ливерпуль за месяц',
  'какая команда забила больше всех за месяц',
  'какая команда пропускает меньше всех',
  'новости ленты за последние 7 дней',
  'какая новость вышла последней',
  'сколько петиций создано за неделю',
  'какая петиция набрала больше всего подписей',
]

// Первый проход греет кэш морфологии (sidecar отвечает асинхронно).
for (const q of QUESTIONS) {
  passGates(decide(q))
}
await new Promise((resolve) => setTimeout(resolve, 2500))
for (const q of QUESTIONS) {
  const decided = decide(q)
  const gate = passGates(decided)
  if (gate.outcome !== 'answer' || gate.frame == null) {
    console.log(`[${gate.outcome}] ${q} — ${gate.reason ?? 'без причины'}`)
    continue
  }
  const answer = await answerFrame(gate.frame)
  const value =
    answer.status === 'answer'
      ? `${answer.value} ${answer.unit ?? ''}${answer.label == null ? '' : ` — ${answer.label}`}`
      : (answer.reason ?? answer.status)
  console.log(`[${answer.status}] ${q} → ${value}`)
}
