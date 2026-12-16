/* eslint-disable no-undef */
// Живой опрос ядра (morph включён): 10 вопросов новых доменов.
const QUESTIONS = [
  'сколько матчей сыграно в сентябре',
  'сколько голов забил Ливерпуль в сентябре',
  'какая команда забила больше всех в сентябре',
  'самый результативный матч сентября',
  'новости ленты за последние 7 дней',
  'какая новость ленты вышла последней',
  'сколько петиций создано в 2026 году',
  'какая петиция самая популярная',
]

const ask = async (question) => {
  const response = await fetch('http://localhost:4001/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      query: `query($q: String!) { oracleAsk(question: $q) { outcome reason answer { status value unit label detail items { label value detail } } } }`,
      variables: { q: question },
    }),
  })
  const body = await response.json()
  if (body.errors != null) {
    return { outcome: 'QUERY_ERROR', reason: JSON.stringify(body.errors).slice(0, 200) }
  }
  return body.data?.oracleAsk ?? { outcome: 'NULL', reason: 'no data' }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
for (const q of QUESTIONS) {
  await ask(q)
}
await sleep(2500)
for (const q of QUESTIONS) {
  const asking = await ask(q)
  const a = asking.answer
  const value =
    a == null
      ? (asking.reason ?? '—')
      : a.status === 'ANSWER'
        ? [a.value, a.unit, a.items?.map((item) => `${item.label}: ${item.value}`).join('; ')]
            .filter((part) => part != null && part !== '')
            .join(' · ')
        : (a.reason ?? a.status)
  console.log(`[${asking.outcome}] ${q} → ${value}`)
}
