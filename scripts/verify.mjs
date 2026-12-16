import { spawn } from 'node:child_process'

/**
 * Полная проверка перед пушем: одна команда «pnpm verify».
 *
 * По порядку: форматирование, lint, типы, тесты, сборка; затем smoke API и
 * smoke интерфейса — для двух последних флот должен быть поднят («pnpm dev»).
 * Останавливается на первой неудаче, печатает сводку «проверка · результат ·
 * время» и завершается ненулевым кодом при любой неудаче. Отдельный шаг —
 * «pnpm run verify», чтобы пропустить всё сразу: SKIP_HOOKS=1 pnpm verify.
 */
const steps = [
  { name: 'format:check', command: 'pnpm run format:check' },
  { name: 'lint', command: 'pnpm run lint' },
  { name: 'typecheck', command: 'pnpm run typecheck' },
  { name: 'test', command: 'pnpm run test' },
  { name: 'build', command: 'pnpm run build' },
  { name: 'smoke:api', command: 'pnpm run smoke:api' },
  { name: 'smoke:web', command: 'pnpm run smoke:web' },
]

/** Запускает шаг и ждёт кода выхода; вывод шага идёт в терминал как есть. */
function runStep(command) {
  return new Promise((resolve) => {
    const child = spawn(command, { shell: true, stdio: 'inherit' })
    child.on('exit', (code) => resolve(code === 0))
    child.on('error', () => resolve(false))
  })
}

const results = []
let stoppedAt = null

for (const step of steps) {
  process.stdout.write(`verify · ${step.name}: запускаю…\n`)
  const startedAt = Date.now()
  const ok = await runStep(step.command)
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1)
  results.push({ name: step.name, ok, seconds })
  if (!ok) {
    stoppedAt = step.name
    break
  }
}

console.log('')
console.log('проверка · результат · время')
for (const { name, ok, seconds } of results) {
  console.log(`${name.padEnd(14)} · ${ok ? 'ок' : 'не прошло'} · ${seconds} с`)
}

if (stoppedAt != null) {
  console.log(`остановлено на «${stoppedAt}» — остальные шаги не выполнялись`)
  process.exit(1)
}
console.log('все проверки прошли')
