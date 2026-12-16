import { writeFileSync } from 'node:fs'

const endpoint = process.env.PYTHIA_GRAPHQL_URL ?? 'http://localhost:4000/graphql'
const label = process.env.BENCH_LABEL ?? 'run'
const requests = Number(process.env.BENCH_REQUESTS ?? 150)
const concurrency = Number(process.env.BENCH_CONCURRENCY ?? 10)
const bypassCache = process.env.BENCH_BYPASS_CACHE === '1'

/**
 * Замер производительности: глубокий вложенный запрос, чувствительный
 * к N+1 (авторские счётчики + статистика локаций на каждую строку).
 */
const query = `
  query Phase4Bench {
    hnStories(limit: 50, order: POINTS_DESC) {
      total
      items {
        title
        points
        author {
          name
          totalStories
          avgPoints
        }
      }
    }
    weatherObservations(limit: 50, order: OBSERVED_AT_DESC) {
      total
      items {
        observedAt
        temperature
        location {
          name
          stats {
            observations
            avgTemperature
            maxTemperature
          }
        }
      }
    }
  }
`

async function one() {
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-bypass-ratelimit': '1',
        ...(bypassCache ? { 'x-bypass-cache': '1' } : {}),
      },
      body: JSON.stringify({ query }),
    })
    if (!response.ok) {
      return false
    }
    const body = await response.json()
    return body.errors == null
  } catch {
    return false
  }
}

async function worker(latencies) {
  while (cursor < requests) {
    cursor++
    const startedAt = performance.now()
    const ok = await one()
    latencies.push(performance.now() - startedAt)
    if (!ok) {
      failures++
    }
  }
}

let cursor = 0
let failures = 0

async function run() {
  for (let i = 0; i < 5; i++) {
    await one()
  }

  const latencies = []
  const startedAt = performance.now()
  await Promise.all(Array.from({ length: concurrency }, () => worker(latencies)))
  const wallSec = (performance.now() - startedAt) / 1000

  latencies.sort((a, b) => a - b)
  const avg = latencies.reduce((sum, value) => sum + value, 0) / latencies.length
  const result = {
    label,
    requests,
    concurrency,
    bypassCache,
    wallSec: Number(wallSec.toFixed(2)),
    rps: Number((requests / wallSec).toFixed(1)),
    avgMs: Number(avg.toFixed(1)),
    p50Ms: Number((latencies[Math.floor(latencies.length * 0.5)] ?? 0).toFixed(1)),
    p95Ms: Number((latencies[Math.floor(latencies.length * 0.95)] ?? 0).toFixed(1)),
    failures,
  }

  writeFileSync(new URL(`./bench-${label}.json`, import.meta.url), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result))
}

await run()
