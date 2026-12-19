import { describe, expect, it } from 'vitest'
import { describeError } from './errors'

describe('describeError: перегрузка шлюза', () => {
  it('ServerError с кодом 503 и телом OVERLOADED — новая категория', () => {
    const error = {
      networkError: {
        name: 'ServerError',
        message: 'Response not successful: Received status code 503',
        statusCode: 503,
        bodyText:
          '{"errors":[{"message":"Шлюз перегружен: слишком много одновременных запросов.","extensions":{"code":"OVERLOADED"}}]}',
      },
    }
    expect(describeError(error).title).toBe(
      'Сейчас много запросов. Повторите через несколько секунд.',
    )
  })

  it('429 — лимит запросов, та же категория', () => {
    const error = { statusCode: 429, message: 'Too Many Requests' }
    expect(describeError(error).title).toBe(
      'Сейчас много запросов. Повторите через несколько секунд.',
    )
  })

  it('графовые ошибки с extensions.code = OVERLOADED', () => {
    const error = {
      errors: [{ message: 'Шлюз перегружен', extensions: { code: 'OVERLOADED' } }],
    }
    expect(describeError(error).title).toBe(
      'Сейчас много запросов. Повторите через несколько секунд.',
    )
  })

  it('текст про лимит без кода статуса тоже узнаётся', () => {
    expect(describeError(new Error('rate limit exceeded')).title).toBe(
      'Сейчас много запросов. Повторите через несколько секунд.',
    )
  })
})

describe('describeError: прежние категории не сломаны', () => {
  it('ошибка схемы остаётся графовой, не перегрузкой', () => {
    const described = describeError(new Error('Cannot query field "nope" on type "Query".'))
    expect(described.title).toBe(
      'Запрос не выполнился. Повторите попытку; если не поможет — обновите страницу.',
    )
  })

  it('проблема сети остаётся сетевой', () => {
    const described = describeError(new TypeError('Failed to fetch'))
    expect(described.title).toBe('Оракул не отвечает. Проверьте соединение и повторите.')
  })

  it('сетевая ошибка без признаков перегрузки — сетевая категория', () => {
    const described = describeError({
      networkError: { statusCode: 500, message: 'Internal Server Error' },
    })
    expect(described.title).toBe('Оракул не отвечает. Проверьте соединение и повторите.')
  })

  it('всё остальное — общий случай, деталь сохраняется для подсказки', () => {
    const described = describeError(new Error('странная ошибка'))
    expect(described.title).toBe('Не удалось выполнить запрос. Повторите ещё раз.')
    expect(described.detail).toBe('странная ошибка')
  })
})
