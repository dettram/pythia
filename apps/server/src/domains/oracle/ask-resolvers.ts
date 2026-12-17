/**
 * Резолверы «Спросить»: вопрос живой речи → конвейер решателя и ворот
 * (ask.ts). Резолвер только передаёт вопрос и возвращает payload схемы
 * ask-schema.ts; распознавание и расчёт живут своими модулями.
 */

import { logOracleFeedback } from '../../db.js'
import type { Frame } from './catalog.js'
import { frameFromInput, type FrameInput } from './resolvers.js'
import { resolveAsk } from './ask.js'

const clampText = (value: string | null | undefined, max: number): string | null => {
  if (value == null) {
    return null
  }
  const trimmed = value.trim()
  return trimmed.length === 0 ? null : trimmed.slice(0, max)
}

export const askResolvers = {
  Query: {
    oracleAsk: async (
      _parent: unknown,
      args: { question: string; previousFrame?: FrameInput | null },
    ): Promise<unknown> => {
      const previous: Frame | null =
        args.previousFrame == null ? null : frameFromInput(args.previousFrame)
      return resolveAsk(args.question, previous)
    },
  },
  Mutation: {
    oracleFeedback: (
      _parent: unknown,
      args: { question: string; frame?: FrameInput | null; comment?: string | null },
    ): { ok: boolean; id: number } => {
      const question = clampText(args.question, 500)
      if (question == null) {
        return { ok: false, id: 0 }
      }
      try {
        const id = logOracleFeedback({
          created_at: new Date().toISOString(),
          kind: 'wrong',
          question,
          metric: args.frame?.metric ?? null,
          frame: args.frame == null ? null : JSON.stringify(args.frame),
          comment: clampText(args.comment, 500),
        })
        return { ok: true, id }
      } catch {
        return { ok: false, id: 0 }
      }
    },
  },
}
