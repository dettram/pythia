import { writeFileSync } from 'node:fs'

const endpoint = process.env.PYTHIA_GRAPHQL_URL ?? 'http://localhost:4000/graphql'

const query = `
  query Smoke {
    oracle {
      name
      tagline
    }
    sources {
      id
      name
      kind
      records
    }
  }
`

async function tryOnce() {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query }),
  })
  const body = await response.json()
  if (body.errors) {
    throw new Error(`GraphQL errors: ${JSON.stringify(body.errors)}`)
  }
  return body
}

let body = null
let lastError = null

for (let attempt = 1; attempt <= 40; attempt++) {
  try {
    body = await tryOnce()
    break
  } catch (error) {
    lastError = error
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

if (!body) {
  console.error('SMOKE FAILED:', String(lastError))
  process.exit(1)
}

writeFileSync(new URL('./smoke-result.json', import.meta.url), JSON.stringify(body, null, 2))
console.log('SMOKE OK')
