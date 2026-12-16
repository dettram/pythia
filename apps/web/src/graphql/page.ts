import type { ApolloClient, OperationVariables, TypedDocumentNode } from '@apollo/client'

/**
 * Страница списка для выгрузки: тот же документ списка, что у экрана, но
 * страницей по EXPORT_PAGE_LIMIT и со сдвигом, мимо кэша. Ответ без данных
 * превращается в ошибку — describeError покажет её у кнопки экспорта.
 */
export async function fetchExportPage<TData, TVariables extends OperationVariables, TPage>(
  client: ApolloClient,
  document: TypedDocumentNode<TData, TVariables>,
  variables: TVariables,
  pick: (data: TData) => TPage,
): Promise<TPage> {
  const result = await client.query({ query: document, variables, fetchPolicy: 'no-cache' })
  if (result.data == null) {
    throw result.error ?? new Error('Шлюз ответил без данных')
  }
  return pick(result.data)
}
