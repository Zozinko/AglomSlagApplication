'use client';

import { useCallback, useEffect, useRef, useState, type MouseEvent, type SubmitEvent } from 'react';
import { createApi, type SessionIdentity } from '../lib/workspace-api';
import { requestError, requestErrorCode } from '../lib/request-error';
import { SlagWorkspace } from './slag-workspace';
import { SlagActions, SlagAllRecords } from './slag-tools';
import { AgloWorkspace } from './aglo-workspace';
import { CatalogWorkspace } from './catalog-workspace';
import './aglo-workspace.css';

const sections = {
  slag: 'Шлаковый режим',
  aglo: 'Расчёт аглошихты',
  'aglo-guide': 'Справочник аглошихты',
  catalogs: 'Справочники'
} as const;

type Section = keyof typeof sections;
const sessionEndedNotice = 'Сессия завершилась. Войдите снова.';

function currentSection(): Section {
  const section = new URLSearchParams(window.location.search).get('section');
  return section && Object.hasOwn(sections, section) ? section as Section : 'slag';
}

function sectionUrl(section: Section) {
  return section === 'slag' ? '/' : `/?section=${section}`;
}

type LoginProps = {
  ready: boolean;
  pending: boolean;
  notice: string;
  onLogin: (event: SubmitEvent<HTMLFormElement>) => Promise<void>;
};

function Login({ ready, pending, notice, onLogin }: LoginProps) {
  return (
    <main>
      {!ready && <p className="login card" role="status">Восстанавливаем сессию…</p>}
      <section className="login card" aria-labelledby="login-title" hidden={!ready}>
        <h1 id="login-title">Инженерное рабочее место</h1>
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

function SignedInWorkspace({ api, user, section, pending, syncUser, navigate }: {
  api: ReturnType<typeof createApi>;
  user: SessionIdentity;
  section: Section;
  pending: boolean;
  syncUser: () => void;
  navigate: (event: MouseEvent<HTMLAnchorElement>, next: Section) => void;
}) {
  const [visited, setVisited] = useState<ReadonlySet<Section>>(() => new Set([section]));
  const [materialsRevision, setMaterialsRevision] = useState(0);
  const [furnacesRevision, setFurnacesRevision] = useState(0);
  const onMaterialSaved = useCallback(() => setMaterialsRevision(value => value + 1), []);
  const onFurnaceChange = useCallback(() => setFurnacesRevision(value => value + 1), []);
  if (!visited.has(section)) setVisited(new Set([...visited, section]));

  return (
    <>
      {visited.has('slag') && <div hidden={section !== 'slag'}>
        <SlagWorkspace api={api} user={user} syncUser={syncUser} signingOut={pending} furnacesRevision={furnacesRevision}
          active={section === 'slag'}
          renderActions={context => <SlagActions {...context} api={api} active={section === 'slag'} signingOut={pending} />}
          renderAllRecords={context => <SlagAllRecords {...context} active={section === 'slag'} />} />
      </div>}
      {visited.has('aglo') && <div hidden={section !== 'aglo'}>
        <AgloWorkspace api={api} user={user} active={section === 'aglo'} syncUser={syncUser}
          signingOut={pending} onMaterialSaved={onMaterialSaved} />
      </div>}
      {(['aglo-guide', 'catalogs'] as const).filter(key => visited.has(key)).map(key => (
        <div key={key} hidden={section !== key}>
          <CatalogWorkspace api={api} user={user} section={key} active={section === key} signingOut={pending}
            syncUser={syncUser} materialsRevision={materialsRevision} onMaterialChange={onMaterialSaved}
            onFurnaceChange={onFurnaceChange} onOpenGuide={event => navigate(event, 'aglo-guide')} />
        </div>
      ))}
    </>
  );
}

export function ClientWorkspace() {
  const [api] = useState(createApi);
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<SessionIdentity | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [section, setSection] = useState<Section>('slag');
  const action = useRef<'login' | 'logout' | null>(null);
  const sessionActive = useRef(false);

  useEffect(() => {
    let active = true;
    function readSection() { setSection(currentSection()); }
    async function restoreSession() {
      try {
        await api.restoreSession();
      } catch {
        if (active) setNotice(sessionEndedNotice);
      }
      if (!active) return;
      const restored = api.user;
      sessionActive.current = restored !== null;
      setUser(restored);
      setReady(true);
    }

    readSection();
    window.addEventListener('popstate', readSection);
    const unsubscribe = api.onReset(() => {
      if (sessionActive.current && action.current !== 'logout') {
        setNotice(sessionEndedNotice);
      }
      sessionActive.current = false;
      setUser(null);
    });
    void restoreSession();
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener('popstate', readSection);
    };
  }, [api]);

  function navigate(event: MouseEvent<HTMLAnchorElement>, next: Section) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (next === section) return;
    window.history.pushState(null, '', sectionUrl(next));
    setSection(next);
    window.scrollTo(0, 0);
  }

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
    if (!ready || action.current) return;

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
        {user ? <>
          <nav className="workspace-nav" aria-label="Разделы приложения">
            {(Object.keys(sections) as Section[]).map(key => (
              <a href={sectionUrl(key)} key={key} aria-current={section === key ? 'page' : undefined}
                onClick={event => navigate(event, key)}>{sections[key]}</a>
            ))}
          </nav>
          <div className="account">
            <span>{user.userName || user.userEmail} · ID {user.userId} · {user.admin ? 'Администратор' : 'Инженер'}</span>
            <button type="button" onClick={logout} disabled={pending}>{pending ? 'Выход…' : 'Выйти'}</button>
          </div>
        </> : <div className="brand">ИНЖЕНЕРНОЕ РАБОЧЕЕ МЕСТО</div>}
      </header>
      {user
        ? <SignedInWorkspace key={`${user.userId}:${user.admin}`} api={api} user={user} section={section}
            syncUser={syncUser} pending={pending} navigate={navigate} />
        : <Login ready={ready} pending={pending} notice={notice} onLogin={login} />}
    </>
  );
}
