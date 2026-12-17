import { describe, expect, it } from 'vitest'

import { getDb, getOracleFeedback, logOracleFeedback } from '../../db.js'

describe('обратная связь «Ответ неверный»', () => {
  it('пишется обезличенно: вопрос, показатель, рамка, комментарий', () => {
    const id = logOracleFeedback({
      created_at: new Date().toISOString(),
      kind: 'wrong',
      question: 'какая температура в Минске?',
      metric: 'weather.temperature',
      frame: '{"metric":"weather.temperature"}',
      comment: 'на улице холоднее',
    })
    try {
      expect(id).toBeGreaterThan(0)
      const row = getOracleFeedback(500).find((entry) => entry.id === id)
      expect(row).toMatchObject({
        question: 'какая температура в Минске?',
        metric: 'weather.temperature',
        comment: 'на улице холоднее',
        kind: 'wrong',
      })
    } finally {
      getDb().prepare('DELETE FROM oracle_feedback WHERE id = ?').run(id)
    }
  })
})
