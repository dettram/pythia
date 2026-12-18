/**
 * CLI доставки дайджеста алертов BI:
 *   pnpm bi:digest -- [--json] [--dry-run]
 *
 * Каналы задаются переменными окружения:
 *   BI_ALERT_TELEGRAM_BOT_TOKEN + BI_ALERT_TELEGRAM_CHAT_ID — Telegram Bot API;
 *   BI_ALERT_WEBHOOK_URL — POST JSON { text, triggeredCount, checkedAt }.
 * Без каналов CLI печатает дайджест и пишет в журнал доставок запись «skipped».
 * Код возврата: 0 — напечатано/отправлено или нет срабатываний; 1 — ошибка доставки.
 */

import { getBiService, LOCAL_OWNER } from './service.js'

async function sendTelegram(token: string, chatId: string, text: string): Promise<void> {
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) {
    throw new Error(`Telegram ${response.status}: ${(await response.text()).slice(0, 200)}`)
  }
}

async function sendWebhook(url: string, payload: unknown): Promise<void> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) {
    throw new Error(`Webhook ${response.status}: ${(await response.text()).slice(0, 200)}`)
  }
}

async function main(): Promise<void> {
  const json = process.argv.includes('--json')
  const dryRun = process.argv.includes('--dry-run')
  const service = getBiService()
  const digest = service.alertDigest(LOCAL_OWNER)
  if (json) {
    console.log(JSON.stringify(digest, null, 2))
  } else {
    console.log(digest.text)
  }
  if (digest.triggeredCount === 0) {
    service.close()
    return
  }
  if (dryRun) {
    service.close()
    return
  }

  const token = process.env.BI_ALERT_TELEGRAM_BOT_TOKEN ?? ''
  const chatId = process.env.BI_ALERT_TELEGRAM_CHAT_ID ?? ''
  const webhook = process.env.BI_ALERT_WEBHOOK_URL ?? ''
  if (token.length === 0 && webhook.length === 0) {
    service.recordAlertDelivery(LOCAL_OWNER, {
      channel: 'none',
      status: 'skipped',
      detail: 'Каналы не настроены: BI_ALERT_TELEGRAM_BOT_TOKEN/CHAT_ID или BI_ALERT_WEBHOOK_URL',
      triggeredCount: digest.triggeredCount,
    })
    service.close()
    return
  }

  const failures: string[] = []
  if (token.length > 0 && chatId.length > 0) {
    try {
      await sendTelegram(token, chatId, digest.text)
      service.recordAlertDelivery(LOCAL_OWNER, {
        channel: 'telegram',
        status: 'sent',
        detail: null,
        triggeredCount: digest.triggeredCount,
      })
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      failures.push(detail)
      service.recordAlertDelivery(LOCAL_OWNER, {
        channel: 'telegram',
        status: 'failed',
        detail,
        triggeredCount: digest.triggeredCount,
      })
    }
  }
  if (webhook.length > 0) {
    try {
      await sendWebhook(webhook, {
        text: digest.text,
        triggeredCount: digest.triggeredCount,
        checkedAt: digest.checkedAt,
      })
      service.recordAlertDelivery(LOCAL_OWNER, {
        channel: 'webhook',
        status: 'sent',
        detail: null,
        triggeredCount: digest.triggeredCount,
      })
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      failures.push(detail)
      service.recordAlertDelivery(LOCAL_OWNER, {
        channel: 'webhook',
        status: 'failed',
        detail,
        triggeredCount: digest.triggeredCount,
      })
    }
  }
  service.close()
  if (failures.length > 0) {
    console.error(`[bi:digest] доставка не удалась: ${failures.join('; ')}`)
    process.exitCode = 1
  }
}

main().catch((error: unknown) => {
  console.error(`[bi:digest] ошибка: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
