import { ApolloClient, HttpLink, InMemoryCache } from '@apollo/client'
import { createOverloadRetryFetch } from './graphql/retry'

export const apolloClient = new ApolloClient({
  link: new HttpLink({ uri: '/graphql', fetch: createOverloadRetryFetch(fetch) }),
  cache: new InMemoryCache(),
})
