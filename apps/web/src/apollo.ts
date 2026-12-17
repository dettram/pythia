import { ApolloClient, HttpLink, InMemoryCache } from '@apollo/client'
import { createOverloadRetryFetch } from './graphql/retry'

/** Ключ токена BI-сессии в localStorage (B2); тот же ключ читает экран «Аналитика». */
export const BI_TOKEN_STORAGE_KEY = 'pythia.bi.token'

function biAuthorization(): string | null {
  try {
    const token = window.localStorage.getItem(BI_TOKEN_STORAGE_KEY)
    return token != null && token.trim().length > 0 ? `Bearer ${token.trim()}` : null
  } catch {
    return null
  }
}

const fetchWithBiAuth: typeof fetch = (input, init) => {
  const auth = biAuthorization()
  if (auth == null) {
    return fetch(input, init)
  }
  const headers = new Headers(init?.headers)
  headers.set('authorization', auth)
  return fetch(input, { ...init, headers })
}

export const apolloClient = new ApolloClient({
  link: new HttpLink({ uri: '/graphql', fetch: createOverloadRetryFetch(fetchWithBiAuth) }),
  cache: new InMemoryCache(),
})
