import { useQuery } from '@apollo/client/react'
import { BI_PULSE_QUERY, type BiPulseCard } from '../../graphql/bi'

/**
 * Карточки пульса за периоды по умолчанию — тот же запрос и те же переменные,
 * что у пульса дашборда, поэтому вне дашборда данные читаются из кэша Apollo.
 * Нужен там, где важно текущее значение и прогресс к цели: каталог и оповещения.
 */
export function usePulseCards(): { cards: BiPulseCard[]; loading: boolean } {
  const { data, loading } = useQuery(BI_PULSE_QUERY, { variables: { period: null } })
  return { cards: data?.biPulse ?? [], loading }
}
