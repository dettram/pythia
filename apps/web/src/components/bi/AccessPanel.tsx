import { useMutation, useQuery } from '@apollo/client/react'
import { useState, type FormEvent } from 'react'
import { biErrorMessage } from '../../bi'
import {
  BI_CREATE_USER_MUTATION,
  BI_CREATE_WORKSPACE_MUTATION,
  BI_SET_USER_ROLE_MUTATION,
  BI_USERS_QUERY,
  BI_WORKSPACES_QUERY,
  type BiRole,
  type BiUser,
} from '../../graphql/bi'
import { describeError } from '../../errors'
import { OracleLoader } from '../OracleLoader'

const ROLE_OPTIONS: readonly { id: BiRole; label: string }[] = [
  { id: 'OWNER', label: 'Владелец' },
  { id: 'ANALYST', label: 'Аналитик' },
  { id: 'VIEWER', label: 'Наблюдатель' },
]

/**
 * Доступ владельца: пользователи рабочего пространства с ролями и рабочие
 * пространства. Пароли не показываются и не кэшируются после создания.
 */
export function AccessPanel() {
  const workspacesQuery = useQuery(BI_WORKSPACES_QUERY)
  const workspaces = workspacesQuery.data?.biWorkspaces ?? []
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState('')
  const activeWorkspaceId = workspaces.some((workspace) => workspace.id === selectedWorkspaceId)
    ? selectedWorkspaceId
    : (workspaces.find((workspace) => workspace.id === 'default')?.id ??
      workspaces[0]?.id ??
      'default')
  const usersQuery = useQuery(BI_USERS_QUERY, {
    variables: { workspaceId: activeWorkspaceId },
  })
  const [setRole] = useMutation(BI_SET_USER_ROLE_MUTATION)
  const [createUser, createState] = useMutation(BI_CREATE_USER_MUTATION)
  const [createWorkspace, workspaceState] = useMutation(BI_CREATE_WORKSPACE_MUTATION)

  const [userLogin, setUserLogin] = useState('')
  const [userName, setUserName] = useState('')
  const [userPassword, setUserPassword] = useState('')
  const [userRole, setUserRole] = useState<BiRole>('VIEWER')
  const [userError, setUserError] = useState<string | null>(null)
  const [userNotice, setUserNotice] = useState<string | null>(null)
  const [roleError, setRoleError] = useState<string | null>(null)
  const [roleBusyId, setRoleBusyId] = useState<string | null>(null)

  const [workspaceName, setWorkspaceName] = useState('')
  const [workspaceError, setWorkspaceError] = useState<string | null>(null)
  const [workspaceNotice, setWorkspaceNotice] = useState<string | null>(null)

  const users = usersQuery.data?.biUsers ?? []
  const activeWorkspaceName =
    workspaces.find((workspace) => workspace.id === activeWorkspaceId)?.name ?? 'Основное'

  const changeRole = async (user: BiUser, role: BiRole) => {
    setRoleError(null)
    setRoleBusyId(user.id)
    try {
      await setRole({ variables: { userId: user.id, role } })
      await usersQuery.refetch()
    } catch (error) {
      setRoleError(biErrorMessage(error, 'Не удалось сменить роль. Попробуйте ещё раз.'))
    } finally {
      setRoleBusyId(null)
    }
  }

  const submitUser = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setUserError(null)
    setUserNotice(null)
    const login = userLogin.trim()
    const name = userName.trim()
    if (login.length < 3) {
      setUserError('Логин — не короче 3 символов (латиница, цифры, точка, дефис).')
      return
    }
    if (name.length === 0) {
      setUserError('Укажите имя пользователя.')
      return
    }
    if (userPassword.length < 8) {
      setUserError('Пароль — не короче 8 символов.')
      return
    }
    try {
      await createUser({
        variables: {
          login,
          name,
          password: userPassword,
          role: userRole,
          workspaceId: activeWorkspaceId,
        },
      })
      setUserLogin('')
      setUserName('')
      setUserPassword('')
      setUserRole('VIEWER')
      setUserNotice('Пользователь создан.')
      await usersQuery.refetch()
      await workspacesQuery.refetch()
    } catch (error) {
      setUserError(biErrorMessage(error, 'Не удалось создать пользователя. Проверьте данные.'))
    }
  }

  const submitWorkspace = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setWorkspaceError(null)
    setWorkspaceNotice(null)
    const name = workspaceName.trim()
    if (name.length === 0) {
      setWorkspaceError('Укажите название рабочего пространства.')
      return
    }
    try {
      const result = await createWorkspace({ variables: { name } })
      setWorkspaceName('')
      setWorkspaceNotice('Рабочее пространство создано.')
      await workspacesQuery.refetch()
      const createdId = result.data?.biCreateWorkspace.id
      if (createdId != null) {
        setSelectedWorkspaceId(createdId)
      }
    } catch (error) {
      setWorkspaceError(
        biErrorMessage(error, 'Не удалось создать рабочее пространство. Проверьте название.'),
      )
    }
  }

  const usersFailure = usersQuery.error != null ? describeError(usersQuery.error) : null
  const workspacesFailure =
    workspacesQuery.error != null ? describeError(workspacesQuery.error) : null

  return (
    <section className="bi-block" aria-labelledby="bi-access-title">
      <div className="bi-block__head">
        <h3 className="panel__title" id="bi-access-title">
          Доступ и пространства
        </h3>
        <span className="panel__hint">
          Роли действуют на сервере: политики строк и скрытые колонки — из реестра
        </span>
      </div>

      <div className="bi-access__grid">
        <div className="bi-access__col">
          <h4 className="bi-access__subtitle">Пользователи</h4>
          <label className="bi-control">
            <span>Рабочее пространство</span>
            <select
              className="bi-input bi-input--compact"
              value={activeWorkspaceId}
              aria-label="Рабочее пространство пользователей"
              onChange={(event) => setSelectedWorkspaceId(event.target.value)}
            >
              {workspaces.length === 0 ? (
                <option value="default">Основное</option>
              ) : (
                workspaces.map((workspace) => (
                  <option key={workspace.id} value={workspace.id}>
                    {workspace.name}
                  </option>
                ))
              )}
            </select>
          </label>
          <p className="bi-hint">Пользователи выбранного пространства: {activeWorkspaceName}.</p>
          {usersQuery.loading && users.length === 0 && (
            <OracleLoader text="Загружаю пользователей…" />
          )}
          {usersFailure != null && users.length === 0 && (
            <div className="bi-errorbox">
              <p className="state state--error" role="alert" title={usersFailure.detail}>
                {usersFailure.title}
              </p>
              <button
                type="button"
                className="btn btn--ghost bi-btn-sm"
                onClick={() => void usersQuery.refetch()}
              >
                Повторить
              </button>
            </div>
          )}
          {roleError != null && (
            <p className="bi-error" role="alert">
              {roleError}
            </p>
          )}
          {users.length > 0 && (
            <div className="bi-table-wrap">
              <table className="bi-table">
                <thead>
                  <tr>
                    <th scope="col">Логин</th>
                    <th scope="col">Имя</th>
                    <th scope="col">Роль</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((user) => (
                    <tr key={user.id}>
                      <td>{user.login}</td>
                      <td>{user.name}</td>
                      <td>
                        <select
                          className="bi-input bi-input--compact"
                          value={user.role}
                          aria-label={`Роль пользователя ${user.login}`}
                          disabled={roleBusyId != null}
                          onChange={(event) => void changeRole(user, event.target.value as BiRole)}
                        >
                          {ROLE_OPTIONS.map((option) => (
                            <option key={option.id} value={option.id}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <form
            className="bi-form bi-access__form"
            onSubmit={submitUser}
            aria-label="Новый пользователь"
          >
            <h5 className="bi-access__formtitle">Добавить пользователя</h5>
            <div className="bi-access__fields">
              <label className="bi-control">
                <span>Логин</span>
                <input
                  className="bi-input"
                  type="text"
                  name="new-login"
                  autoComplete="off"
                  placeholder="analyst"
                  value={userLogin}
                  onChange={(event) => setUserLogin(event.target.value)}
                />
              </label>
              <label className="bi-control">
                <span>Имя</span>
                <input
                  className="bi-input"
                  type="text"
                  name="new-name"
                  autoComplete="off"
                  placeholder="Аналитик"
                  value={userName}
                  onChange={(event) => setUserName(event.target.value)}
                />
              </label>
              <label className="bi-control">
                <span>Пароль</span>
                <input
                  className="bi-input"
                  type="password"
                  name="new-password"
                  autoComplete="new-password"
                  value={userPassword}
                  onChange={(event) => setUserPassword(event.target.value)}
                />
              </label>
              <label className="bi-control">
                <span>Роль</span>
                <select
                  className="bi-input"
                  value={userRole}
                  onChange={(event) => setUserRole(event.target.value as BiRole)}
                >
                  {ROLE_OPTIONS.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {userError != null && (
              <p className="bi-error" role="alert">
                {userError}
              </p>
            )}
            {userNotice != null && <p className="bi-hint">{userNotice}</p>}
            <div className="bi-actions">
              <button type="submit" className="btn" disabled={createState.loading}>
                {createState.loading ? 'Создаю…' : 'Создать пользователя'}
              </button>
            </div>
          </form>
        </div>

        <div className="bi-access__col">
          <h4 className="bi-access__subtitle">Рабочие пространства</h4>
          {workspacesQuery.loading && workspaces.length === 0 && (
            <OracleLoader text="Загружаю пространства…" />
          )}
          {workspacesFailure != null && workspaces.length === 0 && (
            <div className="bi-errorbox">
              <p className="state state--error" role="alert" title={workspacesFailure.detail}>
                {workspacesFailure.title}
              </p>
              <button
                type="button"
                className="btn btn--ghost bi-btn-sm"
                onClick={() => void workspacesQuery.refetch()}
              >
                Повторить
              </button>
            </div>
          )}
          {workspaces.length > 0 && (
            <div className="bi-table-wrap">
              <table className="bi-table">
                <thead>
                  <tr>
                    <th scope="col">Пространство</th>
                    <th scope="col" className="bi-num">
                      Участники
                    </th>
                    <th scope="col" className="bi-num">
                      Дашборды
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {workspaces.map((workspace) => (
                    <tr key={workspace.id}>
                      <td>{workspace.name}</td>
                      <td className="bi-num">{workspace.userCount}</td>
                      <td className="bi-num">{workspace.dashboardCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <form
            className="bi-form bi-access__form"
            onSubmit={submitWorkspace}
            aria-label="Новое пространство"
          >
            <h5 className="bi-access__formtitle">Новое рабочее пространство</h5>
            <div className="bi-access__fields">
              <label className="bi-control">
                <span>Название</span>
                <input
                  className="bi-input"
                  type="text"
                  name="workspace-name"
                  placeholder="Например, команда продаж"
                  value={workspaceName}
                  onChange={(event) => setWorkspaceName(event.target.value)}
                />
              </label>
            </div>
            {workspaceError != null && (
              <p className="bi-error" role="alert">
                {workspaceError}
              </p>
            )}
            {workspaceNotice != null && <p className="bi-hint">{workspaceNotice}</p>}
            <div className="bi-actions">
              <button type="submit" className="btn" disabled={workspaceState.loading}>
                {workspaceState.loading ? 'Создаю…' : 'Создать пространство'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </section>
  )
}
