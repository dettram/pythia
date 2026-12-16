/**
 * Ждёт окончания первого сбора на чистой базе. Коллектор на старте сам
 * собирает все источники; smoke-проверки на пустой базе смысла не имеют,
 * поэтому облако (и любой новый флот) ждёт: сбор не идёт, и у каждого
 * источника есть завершённый запуск (статус не NEVER и не RUNNING).
 *
 * Запуск: node scripts/wait-collection.mjs
 *   PYTHIA_GATEWAY_URL            — адрес шлюза (по умолчанию http://localhost:4000)
 *   WAIT_COLLECTION_TIMEOUT_SEC   — предел ожидания (по умолчанию 900)
 */

const gateway = process.env.PYTHIA_GATEWAY_URL ?? 'http://localhost:4000'
const timeoutSec = Number(process.env.WAIT_COLLECTION_TIMEOUT_SEC ?? 900)
const POLL_MS = 5000

const QUERY = `{
  collectorState { running }
  sources { id status records lastRunAt }
}`

const started = Date.now()
let lastReport = ''

while ((Date.now() - started) / 1000 < timeoutSec) {
  try {
    const response = await fetch(`${gateway}/graphql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: QUERY }),
    })
    const json = await response.json()
    const running = json.data?.collectorState?.running === true
    const sources = json.data?.sources ?? []
    const pending = sources.filter(
      (source) => source.status === 'NEVER' || source.status === 'RUNNING',
    )
    const report = `${sources.length} источников, ждём ${pending.length}: ${pending
      .map((source) => `${String(source.id).replace('src-', '')}=${source.status}`)
      .join(', ')}`
    if (report !== lastReport) {
      console.log(`ожидание сбора · ${Math.round((Date.now() - started) / 1000)} с · ${report}`)
      lastReport = report
    }
    if (sources.length > 0 && !running && pending.length === 0) {
      const elapsed = Math.round((Date.now() - started) / 1000)
      const summary = sources
        .map(
          (source) =>
            `${String(source.id).replace('src-', '')}=${source.status}(${source.records})`,
        )
        .join(', ')
      console.log(`сбор завершён за ${elapsed} с · ${summary}`)
      process.exit(0)
    }
  } catch {
    // Шлюз ещё поднимается — повторяем.
  }
  await new Promise((resolve) => setTimeout(resolve, POLL_MS))
}

console.error(`первый сбор не завершился за ${timeoutSec} с`)
process.exit(1)
