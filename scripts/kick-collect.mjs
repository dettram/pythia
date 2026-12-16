// Пнуть сбор: мутация collectNow через шлюз.
const gateway = process.env.PYTHIA_GATEWAY_URL ?? 'http://localhost:4001'
const res = await fetch(`${gateway}/graphql`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ query: 'mutation { collectNow { started message } }' }),
})
const json = await res.json()
console.log(JSON.stringify(json, null, 2))
