import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const serverDir = fileURLToPath(new URL('../apps/server', import.meta.url))
const healthEndpoint = 'http://localhost:4001/health'
const graphEndpoint = 'http://localhost:4001/graphql'

/**
 * Демо отказоустойчивости: имитация отказа источника (chaos) →
 * изоляция отказа → размыкатель открывается → пропуск →
 * остывание → half-open проба → выздоровление.
 */
const DEMO_ENV = {
  BREAKER_FAILURE_THRESHOLD: '3',
  BREAKER_COOLDOWN_SEC: '6',
}

function collect(extraEnv) {
  return new Promise((resolve) => {
    const child = spawn('pnpm.cmd', ['run', 'collect'], {
      cwd: serverDir,
      env: { ...process.env, ...DEMO_ENV, ...extraEnv },
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', (chunk) => {
      output += chunk
    })
    child.stderr.on('data', (chunk) => {
      output += chunk
    })
    child.on('close', (code) => resolve({ code, output }))
  })
}

function collectorLines(output) {
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.includes('[collector]'))
}

async function fetchHealth() {
  const response = await fetch(healthEndpoint)
  return response.json()
}

async function fetchSources() {
  const response = await fetch(graphEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: '{ sources { id status records } }' }),
  })
  const body = await response.json()
  return body.data?.sources ?? []
}

const story = []

console.log('=== Pythia: demo of resilience ===')

console.log('[1/6] health before')
const healthBefore = await fetchHealth()
console.log('   status =', healthBefore.status)
story.push({ step: 'health-before', status: healthBefore.status, db: healthBefore.db })

for (let round = 1; round <= 3; round++) {
  console.log(`[2/6] chaos run ${round}/3 (CHAOS_FAIL_SOURCE=src-hn)`)
  const run = await collect({ CHAOS_FAIL_SOURCE: 'src-hn' })
  for (const line of collectorLines(run.output)) {
    console.log('   ' + line)
  }
  story.push({ step: `chaos-run-${round}`, lines: collectorLines(run.output) })
}

console.log('[3/6] normal run — breaker should skip HN')
const skipRun = await collect({})
for (const line of collectorLines(skipRun.output)) {
  console.log('   ' + line)
}
story.push({ step: 'breaker-skip', lines: collectorLines(skipRun.output) })

console.log('[4/6] cooldown pause (7 s)')
await new Promise((resolve) => setTimeout(resolve, 7000))

console.log('[5/6] normal run — half-open probe')
const probeRun = await collect({})
for (const line of collectorLines(probeRun.output)) {
  console.log('   ' + line)
}
story.push({ step: 'half-open-probe', lines: collectorLines(probeRun.output) })

console.log('[6/6] health and sources after')
const healthAfter = await fetchHealth()
const sources = await fetchSources()
console.log('   status =', healthAfter.status)
for (const source of sources) {
  console.log(`   ${source.id}: ${source.status} (${source.records} records)`)
}

writeFileSync(
  new URL('./demo-resilience-result.json', import.meta.url),
  JSON.stringify({ story, healthAfter, sources }, null, 2),
)
console.log('DONE -> scripts/demo-resilience-result.json')
