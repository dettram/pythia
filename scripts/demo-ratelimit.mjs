import { writeFileSync } from 'node:fs'

const endpoint = process.env.PYTHIA_GRAPHQL_URL ?? 'http://localhost:4000/graphql'
const requests = Number(process.env.BENCH_REQUESTS ?? 600)
const concurrency = Number(process.env.BENCH_CONCURRENCY ?? 100)

/**
 * Демо контроля нагрузки: всплеск запросов упирается в ограничитель частоты
 * (вёдра токенов на IP), часть получает 429. Кэш ответов отключаем, чтобы
 * запросы доходили до полного пути.
 */
const query = 'query RateLimitDemo { oracle { name tagline } }'

let cursor = 0
let ok = 0
let limited = 0
let other = 0

async function one() {
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-bypass-cache': '1' },
      body: JSON.stringify({ query }),
    })
    if (response.status === 200) {
      ok += 1
    } else if (response.status === 429) {
      limited += 1
    } else {
      other += 1
    }
  } catch {
    other += 1
  }
}

async function worker() {
  while (cursor < requests) {
    cursor += 1
    await one()
  }
}

await Promise.all(Array.from({ length: concurrency }, () => worker()))

const result = {
  label: 'rate-limit-demo',
  requests,
  concurrency,
  ok,
  limited,
  other,
  timestamp: new Date().toISOString(),
}
console.log(JSON.stringify(result))

writeFileSync(
  new URL('./demo-ratelimit-result.json', import.meta.url),
  JSON.stringify(result, null, 2),
)
