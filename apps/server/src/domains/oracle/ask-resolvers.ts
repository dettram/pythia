/**
 * Резолверы «Спросить»: вопрос живой речи → конвейер решателя и ворот
 * (ask.ts). Резолвер только передаёт вопрос и возвращает payload схемы
 * ask-schema.ts; распознавание и расчёт живут своими модулями.
 */

import { resolveAsk } from './ask.js'

export const askResolvers = {
  Query: {
    oracleAsk: async (_parent: unknown, args: { question: string }): Promise<unknown> =>
      resolveAsk(args.question),
  },
}
