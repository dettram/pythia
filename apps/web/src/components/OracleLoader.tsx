import { ThetaMark } from './Brand'

/**
 * Загрузка «Тета ищет»: знак слева, точка мечется внутри кольца —
 * то же движение, что у героя, пока идёт сбор данных.
 */
export function OracleLoader({ text = 'Оракул думает…' }: { text?: string }) {
  return (
    <p className="state state--loading oracle-loader" role="status">
      <ThetaMark className="oracle-loader__mark theta--seeking" />
      {text}
    </p>
  )
}
