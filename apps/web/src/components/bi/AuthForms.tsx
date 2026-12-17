import { useApolloClient, useMutation } from '@apollo/client/react'
import { useState, type FormEvent } from 'react'
import { authErrorText, clearBiToken, writeBiToken } from '../../bi'
import {
  BI_LOGIN_MUTATION,
  BI_LOGOUT_MUTATION,
  BI_SETUP_OWNER_MUTATION,
  type BiLoginResult,
} from '../../graphql/bi'

/**
 * Вход в BI-контур: если пользователей ещё нет — создание первого владельца,
 * иначе вход по логину и паролю. После успеха токен ложится в localStorage
 * (`pythia.bi.token`), кэш Apollo сбрасывается — состояние входа перечитывается.
 */
export function AuthCard({
  canSetupOwner,
  onCancel,
}: {
  canSetupOwner: boolean
  onCancel?: () => void
}) {
  const client = useApolloClient()
  const [login, setLogin] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [doLogin] = useMutation(BI_LOGIN_MUTATION)
  const [doSetup] = useMutation(BI_SETUP_OWNER_MUTATION)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const trimmedLogin = login.trim()
    const trimmedName = name.trim()
    if (trimmedLogin.length === 0) {
      setError('Укажите логин.')
      return
    }
    if (canSetupOwner && trimmedName.length === 0) {
      setError('Укажите имя.')
      return
    }
    if (canSetupOwner && password.length < 8) {
      setError('Пароль — не короче 8 символов.')
      return
    }
    if (!canSetupOwner && password.length === 0) {
      setError('Введите пароль.')
      return
    }
    setBusy(true)
    try {
      let payload: BiLoginResult | null = null
      if (canSetupOwner) {
        const result = await doSetup({
          variables: { login: trimmedLogin, password, name: trimmedName },
        })
        payload = result.data?.biSetupOwner ?? null
      } else {
        const result = await doLogin({ variables: { login: trimmedLogin, password } })
        payload = result.data?.biLogin ?? null
      }
      if (payload == null) {
        setError('Не удалось войти. Попробуйте ещё раз.')
        return
      }
      writeBiToken(payload.token)
      await client.resetStore().catch(() => undefined)
    } catch (err) {
      setError(
        authErrorText(
          err,
          canSetupOwner
            ? 'Не удалось создать владельца. Проверьте данные и попробуйте ещё раз.'
            : 'Не удалось войти. Проверьте логин и пароль.',
        ),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel bi-auth" aria-labelledby="bi-auth-title">
      <h3 className="panel__title" id="bi-auth-title">
        {canSetupOwner ? 'Создать владельца' : 'Вход в аналитику'}
      </h3>
      <p className="panel__note">
        {canSetupOwner
          ? 'Пользователей ещё нет. Создайте владельца рабочего пространства: логин, имя и пароль не короче 8 символов.'
          : 'Войдите, чтобы смотреть дашборды и работать с показателями.'}
      </p>
      <form className="bi-form" onSubmit={submit}>
        <label className="bi-control">
          <span>Логин</span>
          <input
            className="bi-input"
            type="text"
            name="login"
            autoComplete="username"
            value={login}
            onChange={(event) => setLogin(event.target.value)}
          />
        </label>
        {canSetupOwner && (
          <label className="bi-control">
            <span>Имя</span>
            <input
              className="bi-input"
              type="text"
              name="name"
              autoComplete="name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
        )}
        <label className="bi-control">
          <span>Пароль</span>
          <input
            className="bi-input"
            type="password"
            name="password"
            autoComplete={canSetupOwner ? 'new-password' : 'current-password'}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        {error != null && (
          <p className="bi-error" role="alert">
            {error}
          </p>
        )}
        <div className="bi-actions">
          <button type="submit" className="btn" disabled={busy}>
            {busy ? 'Проверяю…' : canSetupOwner ? 'Создать владельца' : 'Войти'}
          </button>
          {onCancel != null && (
            <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={busy}>
              Отмена
            </button>
          )}
        </div>
      </form>
    </section>
  )
}

/** Выход: сервер удаляет сессию, токен стирается, кэш Apollo сбрасывается. */
export function LogoutButton() {
  const client = useApolloClient()
  const [doLogout] = useMutation(BI_LOGOUT_MUTATION)
  const [busy, setBusy] = useState(false)

  const logout = async () => {
    setBusy(true)
    try {
      await doLogout()
    } catch {
      // Сессия могла уже истечь — всё равно выходим локально.
    }
    clearBiToken()
    await client.resetStore().catch(() => undefined)
    setBusy(false)
  }

  return (
    <button type="button" className="btn btn--ghost" onClick={() => void logout()} disabled={busy}>
      {busy ? 'Выхожу…' : 'Выйти'}
    </button>
  )
}
