import { describe, expect, it } from 'vitest'

import { createGatewayContext, TracingDataSource } from './tracing.js'

type WillSendArgs = Parameters<NonNullable<TracingDataSource['willSendRequest']>>[0]

function requestRecorder(): {
  headers: Array<{ name: string; value: string }>
  args: WillSendArgs
} {
  const headers: Array<{ name: string; value: string }> = []
  const args = {
    request: {
      http: {
        headers: {
          set(name: string, value: string) {
            headers.push({ name, value })
          },
        },
      },
    },
  } as unknown as WillSendArgs
  return { headers, args }
}

describe('TracingDataSource: токен BI уходит только в подграфу bi', () => {
  it('передаёт authorization только datasource с именем bi', async () => {
    const context = createGatewayContext('op', false, 'Bearer token-bi')
    const bi = requestRecorder()
    await new TracingDataSource('http://bi:4008/graphql', 'bi').willSendRequest({
      ...bi.args,
      context,
    })
    expect(bi.headers).toEqual(
      expect.arrayContaining([{ name: 'authorization', value: 'Bearer token-bi' }]),
    )
    expect(bi.headers.find((header) => header.name === 'x-trace-id')?.value).toBe(context.traceId)

    for (const name of ['core', 'weather', 'hn', 'wiki', 'geo', 'energy', 'finance']) {
      const other = requestRecorder()
      await new TracingDataSource(`http://${name}:4000/graphql`, name).willSendRequest({
        ...other.args,
        context,
      })
      expect(other.headers.find((header) => header.name === 'authorization')).toBeUndefined()
    }
  })

  it('без токена и на фазе загрузки схемы заголовок authorization не ставится', async () => {
    const context = createGatewayContext('op')
    const noToken = requestRecorder()
    await new TracingDataSource('http://bi:4008/graphql', 'bi').willSendRequest({
      ...noToken.args,
      context,
    })
    expect(noToken.headers.find((header) => header.name === 'authorization')).toBeUndefined()
    expect(noToken.headers.find((header) => header.name === 'x-trace-id')?.value).toBe(
      context.traceId,
    )

    const schemaLoad = requestRecorder()
    await new TracingDataSource('http://bi:4008/graphql', 'bi').willSendRequest(schemaLoad.args)
    expect(schemaLoad.headers.find((header) => header.name === 'authorization')).toBeUndefined()
    expect(schemaLoad.headers.find((header) => header.name === 'x-trace-id')?.value).toBe(
      'schema-load',
    )
  })
})
