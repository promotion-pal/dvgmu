import React from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'

interface LoginBootstrap {
  formUrl: string
  error: string
  helpDeskUrl: string
  samlRequest: string
  relayState: string
  returnUrl: string
}

function readBootstrap(): LoginBootstrap {
  const root = document.getElementById('root')
  const value = root?.dataset.authBootstrap
  if (!value) throw new Error('Missing auth page configuration')
  return JSON.parse(value) as LoginBootstrap
}

function LoginPage({ data }: { data: LoginBootstrap }) {
  const isYandex = data.formUrl.includes('/saml/idp/sso')

  return (
    <main className="page-shell">
      <section className="login-card" aria-labelledby="login-title">
        <div className="brand-mark" aria-hidden="true">Ф</div>
        <p className="eyebrow">ФЭСМУ · ДВГМУ</p>
        <h1 id="login-title">{isYandex ? 'Вход в Яндекс 360' : 'Вход в систему'}</h1>
        <p className="intro">Используйте логин и пароль от учётной записи университета.</p>

        {data.error && <div className="error-message" role="alert">{data.error}</div>}

        <form action={data.formUrl} method="post" className="login-form">
          <label htmlFor="username">Логин</label>
          <input id="username" name="username" type="text" autoComplete="username" autoFocus required />
          <label htmlFor="password">Пароль</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required />
          {data.returnUrl && <input type="hidden" name="return" value={data.returnUrl} />}
          {data.samlRequest && <input type="hidden" name="SAMLRequest" value={data.samlRequest} />}
          {data.relayState && <input type="hidden" name="RelayState" value={data.relayState} />}
          <button type="submit">Войти</button>
        </form>

        <nav className="support-links" aria-label="Помощь">
          <a href="/activate">Активировать учётную запись</a>
          <a href="/password">Сменить пароль</a>
        </nav>
        {data.helpDeskUrl && <p className="helpdesk">Проблемы со входом? <a href={data.helpDeskUrl} target="_blank" rel="noreferrer">Обратитесь в Help Desk</a>.</p>}
      </section>
      <footer>Дальневосточный государственный медицинский университет</footer>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><LoginPage data={readBootstrap()} /></React.StrictMode>)
