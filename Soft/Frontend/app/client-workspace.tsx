'use client';

import { useCallback, useEffect, useRef, useState, type SubmitEvent } from 'react';
import { createApi, type SessionIdentity } from '../lib/workspace-api';
import { requestError, requestErrorCode } from '../lib/request-error';
import { SlagWorkspace } from './slag-workspace';

type LoginProps = {
  ready: boolean;
  pending: boolean;
  notice: string;
  onLogin: (event: SubmitEvent<HTMLFormElement>) => Promise<void>;
};

function Login({ ready, pending, notice, onLogin }: LoginProps) {
  return (
    <main>
      <section className="login card" aria-labelledby="login-title">
        <h1 id="login-title">Расчёт шлакового режима</h1>
        <form method="post" onSubmit={onLogin} aria-busy={pending}>
          <label>
            Электронная почта
            <input name="email" type="email" autoComplete="username" required disabled={!ready || pending} />
          </label>
          <label>
            Пароль
            <input name="password" type="password" autoComplete="current-password" required disabled={!ready || pending} />
          </label>
          <button className="primary" disabled={!ready || pending}>{pending ? 'Вход…' : 'Войти'}</button>
        </form>
        {notice && <p className="error" role="alert">{notice}</p>}
      </section>
    </main>
  );
}

export function ClientWorkspace() {
  const [api] = useState(createApi);
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<SessionIdentity | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const action = useRef<'login' | 'logout' | null>(null);
  const sessionActive = useRef(false);

  useEffect(() => {
    const unsubscribe = api.onReset(() => {
      if (sessionActive.current && action.current !== 'logout') {
        setNotice('Сессия завершилась. Войдите снова.');
      }
      sessionActive.current = false;
      setUser(null);
    });
    setReady(true);
    return unsubscribe;
  }, [api]);

  const syncUser = useCallback(() => {
    const updated = api.user;
    if (!updated) return;

    setUser(current => current?.userId === updated.userId
      && current.admin === updated.admin
      && current.userName === updated.userName
      && current.userEmail === updated.userEmail ? current : updated);
  }, [api]);

  async function login(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (action.current) return;

    const form = event.currentTarget;
    const credentials = new FormData(form);
    const email = credentials.get('email');
    const password = credentials.get('password');
    if (typeof email !== 'string' || typeof password !== 'string') return;

    const passwordInput = form.elements.namedItem('password');
    if (passwordInput instanceof HTMLInputElement) passwordInput.value = '';
    action.current = 'login';
    setPending(true);
    setNotice('');

    try {
      const identity = await api.login(email, password);
      sessionActive.current = true;
      setUser(identity);
    } catch (error) {
      setNotice(requestErrorCode(error) === 'INVALID_CREDENTIALS' ? 'Проверьте электронную почту и пароль.' : requestError(error));
    } finally {
      action.current = null;
      setPending(false);
    }
  }

  async function logout() {
    if (action.current) return;
    action.current = 'logout';
    setPending(true);

    try {
      await api.logout();
    } catch (error) {
      setNotice(`Сервер не подтвердил выход. ${requestError(error)}`);
    } finally {
      action.current = null;
      setPending(false);
    }
  }

  return (
    <>
      <header className="topbar">
        <div className="brand">ШЛАКОВЫЙ РЕЖИМ <span>инженерное рабочее место</span></div>
        {user && (
          <div className="account">
            <span>{user.userName || user.userEmail} · ID {user.userId} · {user.admin ? 'Администратор' : 'Инженер'}</span>
            <button type="button" onClick={logout} disabled={pending}>{pending ? 'Выход…' : 'Выйти'}</button>
          </div>
        )}
      </header>
      {user
        ? <SlagWorkspace key={`${user.userId}:${user.admin}`} api={api} user={user} syncUser={syncUser} signingOut={pending} />
        : <Login ready={ready} pending={pending} notice={notice} onLogin={login} />}
    </>
  );
}
