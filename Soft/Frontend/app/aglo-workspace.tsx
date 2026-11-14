import { useEffect, useMemo, useRef, useState, type SubmitEvent } from 'react';
import { AgloResponseError, createAgloApi, loadAgloHistory, type AgloCalculation,
  type AgloResult, type AgloSnapshot, type AgloSummary } from '../lib/aglo-api';
import { agloDraft, chargeDraft, parseAgloDraft, type AgloDraft } from '../lib/aglo-input';
import { workspaceRequestError, requestErrorCode } from '../lib/request-error';
import type { SessionIdentity, WorkspaceApi } from '../lib/workspace-api';
import { AgloFields, AgloResults } from './aglo-fields';
import { AgloRecord, AgloTree } from './aglo-history';

type Props = {
  api: WorkspaceApi;
  user: SessionIdentity;
  active: boolean;
  signingOut: boolean;
  syncUser: () => void;
  onMaterialSaved: () => void;
};

type List = { items: AgloSummary[]; totalCount: number };
type Loaded<T> = { value?: T; error?: string };
type SnapshotView = Loaded<AgloSnapshot> & {
  id: number;
  branch?: Loaded<AgloSummary[]>;
  recalculation?: Loaded<AgloResult>;
};
type Action = 'history' | 'material' | 'rename' | 'delete';
type Notice = { message: string; error?: boolean };
type UnconfirmedSave = { action: 'history' | 'material'; name: string };

export function AgloWorkspace({ api: transport, user, active, signingOut, syncUser, onMaterialSaved }: Props) {
  const api = useMemo(() => createAgloApi(transport, syncUser), [transport, syncUser]);
  const [recent, setRecent] = useState<Loaded<List>>({});
  const [recentRevision, setRecentRevision] = useState(0);
  const [history, setHistory] = useState<Loaded<List>>({});
  const [view, setView] = useState<SnapshotView | null>(null);
  const [fromTree, setFromTree] = useState(false);
  const [draft, setDraft] = useState(agloDraft);
  const [baseline, setBaseline] = useState(draft);
  const [parent, setParent] = useState<AgloSummary | null>(null);
  const [calculation, setCalculation] = useState<(AgloCalculation & { draft: AgloDraft }) | null>(null);
  const [showInputErrors, setShowInputErrors] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const [actionName, setActionName] = useState('');
  const [actionError, setActionError] = useState('');
  const [writing, setWriting] = useState(false);
  const [savedCalculation, setSavedCalculation] = useState<AgloCalculation | null>(null);
  const [unknownWrites, setUnknownWrites] = useState<UnconfirmedSave[]>([]);
  const browser = useRef<HTMLDialogElement>(null);
  const actionDialog = useRef<HTMLDialogElement>(null);
  const browserHeading = useRef<HTMLHeadingElement>(null);
  const workspaceHeading = useRef<HTMLHeadingElement>(null);
  const browserRequest = useRef(0);
  const recalculationLock = useRef<number | null>(null);
  const nextRow = useRef(1);
  const calcLock = useRef(false);
  const writeLock = useRef(false);
  const editing = draft !== baseline;
  const parsed = useMemo(() => showInputErrors ? parseAgloDraft(draft) : null, [draft, showInputErrors]);
  const stale = calculation !== null && calculation.draft !== draft;
  const snapshot = view?.value;
  const hasChildren = !!view?.branch?.value?.some(item => item.parentId === view.id);
  const branchKnown = !!view?.branch?.value?.length;
  const materialReady = calculation?.result.components.filter(row => row.componentName === 'Итог').length === 1;
  const busy = calculating || writing || signingOut;
  const recalculating = view?.recalculation && !view.recalculation.value && !view.recalculation.error;

  useEffect(() => {
    if (!active || signingOut) return;
    let current = true;
    api.list(1, 5).then(value => {
      if (current) setRecent({ value });
    }, error => {
      if (current) setRecent({ error: workspaceRequestError(error) });
    });
    return () => { current = false; };
  }, [active, api, recentRevision, signingOut]);

  useEffect(() => {
    if (!active) {
      browserRequest.current++;
      setAction(null);
      setView(null);
      setHistory({});
      actionDialog.current?.close();
      browser.current?.close();
    } else if (action && !actionDialog.current?.open) {
      actionDialog.current?.showModal();
    }
  }, [active, action]);

  function refreshRecent() {
    setRecent({});
    setRecentRevision(value => value + 1);
  }

  function changeDraft(value: AgloDraft) {
    setDraft(value);
    setNotice(null);
  }

  function startDraft(source?: AgloSnapshot) {
    if ((editing || (calculation && !savedCalculation)) && !window.confirm(source
      ? 'Заменить несохранённый черновик?' : 'Удалить несохранённый черновик?')) return;
    const next = agloDraft(source?.input);
    nextRow.current = next.chargeComponents.length;
    setDraft(next);
    setBaseline(next);
    setParent(source ?? null);
    setCalculation(null);
    setSavedCalculation(null);
    setShowInputErrors(false);
    setNotice(null);
    if (browser.current?.open) {
      closeBrowser();
      workspaceHeading.current?.focus();
    }
  }

  function showBrowser() {
    if (!browser.current?.open) browser.current?.showModal();
    browserHeading.current?.focus();
  }

  function closeBrowser() {
    browserRequest.current++;
    setView(null);
    setHistory({});
    browser.current?.close();
  }

  function closeAction() {
    setAction(null);
    actionDialog.current?.close();
  }

  async function openHistory() {
    const request = ++browserRequest.current;
    const isCurrent = () => browserRequest.current === request;
    setFromTree(true);
    setView(null);
    setHistory({});
    showBrowser();
    try {
      const value = await loadAgloHistory(api, isCurrent);
      if (isCurrent()) setHistory({ value });
    } catch (error) {
      if (isCurrent()) setHistory({ error: workspaceRequestError(error) });
    }
  }

  async function openSnapshot(id: number) {
    const request = ++browserRequest.current;
    if (!browser.current?.open) setFromTree(false);
    setView({ id });
    showBrowser();
    try {
      const value = await api.read(id);
      if (request !== browserRequest.current) return;
      if (!value) throw new Error('Сохранённый расчёт удалён или недоступен.');
      setView({ id, value, branch: {} });
      try {
        const branch = await api.branch(id);
        if (request === browserRequest.current) setView(current => current && { ...current, branch: { value: branch } });
      } catch (error) {
        if (request === browserRequest.current) setView(current => current && { ...current, branch: { error: workspaceRequestError(error) } });
      }
    } catch (error) {
      if (request === browserRequest.current) setView({ id, error: workspaceRequestError(error) });
    }
  }

  async function recalculate(snapshot: AgloSnapshot) {
    const request = browserRequest.current;
    if (busy || recalculationLock.current === request) return;
    recalculationLock.current = request;
    setView(current => current && { ...current, recalculation: {} });
    try {
      const value = await api.calculate(snapshot.input);
      if (request === browserRequest.current) setView(current => current && { ...current, recalculation: { value } });
    } catch (error) {
      if (request === browserRequest.current) setView(current => current && { ...current, recalculation: { error: workspaceRequestError(error) } });
    } finally {
      if (recalculationLock.current === request) recalculationLock.current = null;
    }
  }

  async function calculate(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (calcLock.current || writeLock.current || signingOut) return;
    const { input } = parseAgloDraft(draft);
    setShowInputErrors(!input);
    if (!input) {
      setNotice({ message: 'Проверьте отмеченные поля.', error: true });
      return;
    }
    calcLock.current = true;
    setCalculating(true);
    setNotice(null);
    try {
      const result = await api.calculate(input);
      setCalculation({ input, result, draft });
    } catch (error) {
      setNotice({ message: workspaceRequestError(error), error: true });
    } finally {
      calcLock.current = false;
      setCalculating(false);
    }
  }

  function openAction(next: Action, name = next === 'rename' ? snapshot?.name ?? '' : '') {
    setAction(next);
    setActionName(name);
    setActionError('');
  }

  async function applyAction(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || writeLock.current || calcLock.current || signingOut) return;
    const name = actionName.trim();
    if ((action === 'history' || action === 'rename') && !name) {
      setActionError('Укажите название расчёта.');
      return;
    }
    writeLock.current = true;
    setWriting(true);
    setActionError('');
    try {
      if (action === 'history' && calculation && !stale) {
        const saved = await api.save(calculation, name, parent?.id ?? null);
        setSavedCalculation(calculation);
        setBaseline(draft);
        setNotice({ message: `Расчёт «${saved.name}» сохранён.` });
        refreshRecent();
      } else if (action === 'material' && calculation && !stale) {
        const material = await api.saveMaterial(calculation, name || null);
        onMaterialSaved();
        setNotice({ message: `Материал «${material.componentName}» сохранён в справочнике.` });
      } else if (action === 'rename' && snapshot) {
        const renamed = await api.rename(snapshot.id, name);
        if (!renamed) throw new Error('Сохранённый расчёт удалён или недоступен.');
        setView(previous => previous?.value ? { ...previous, value: { ...previous.value, ...renamed } } : previous);
        if (parent?.id === renamed.id) setParent(renamed);
        refreshRecent();
      } else if (action === 'delete' && snapshot && branchKnown && !hasChildren) {
        if (!await api.remove(snapshot.id)) throw new Error('Сохранённый расчёт удалён или недоступен.');
        setNotice({ message: `Расчёт «${snapshot.name}» удалён.` });
        refreshRecent();
        closeAction();
        if (fromTree && browser.current?.open) void openHistory();
        else closeBrowser();
      }
      closeAction();
    } catch (error) {
      if ((action === 'history' || action === 'material') && (error instanceof TypeError || error instanceof AgloResponseError)) {
        setUnknownWrites(pending => [...pending, { action, name }]);
        if (action === 'history') refreshRecent();
        else onMaterialSaved();
        closeAction();
      } else if (actionDialog.current?.open) {
        setActionError(workspaceRequestError(error));
        if (action === 'delete' && snapshot && requestErrorCode(error) === 'REFERENCE_CONFLICT') void openSnapshot(snapshot.id);
      } else {
        setNotice({ message: workspaceRequestError(error), error: true });
      }
    } finally {
      writeLock.current = false;
      setWriting(false);
    }
  }

  const title = action === 'history' ? 'Сохранить историю' : action === 'material' ? 'Сохранить в справочник'
    : action === 'rename' ? 'Переименовать расчёт' : 'Удалить расчёт';
  const saveUnavailable = busy || !calculation || stale;

  return (
    <main className="layout aglo-layout">
      <aside className="sidebar card" aria-labelledby="aglo-recent-title">
        <h2 id="aglo-recent-title">Последние расчёты</h2>
        {!recent.value && !recent.error && <p className="list-status" role="status">Загрузка истории…</p>}
        {recent.error && <div className="list-status"><p className="error" role="alert">{recent.error}</p>
          <button type="button" onClick={refreshRecent}>Повторить</button></div>}
        {recent.value && (recent.value.items.length ? (
          <ul className="record-list">
            {recent.value.items.map(item => <li key={item.id}><AgloRecord item={item} onSelect={openSnapshot} /></li>)}
          </ul>
        ) : <p className="list-status">Сохранённых расчётов пока нет.</p>)}
        {recent.value && <button type="button" className="all-records" onClick={openHistory}>
          Посмотреть всё ({recent.value.totalCount})
        </button>}
      </aside>

      <section className="content card" aria-labelledby="aglo-title">
        <h1 id="aglo-title" ref={workspaceHeading} tabIndex={-1}>Расчёт аглошихты</h1>
        <p className="aglo-source">{parent ? <>Исходный расчёт: <strong>{parent.name}</strong> · № {parent.id}</> : 'Новый расчёт'}</p>
        <form onSubmit={calculate} className="aglo-editor" aria-busy={calculating}>
          <div className="aglo-actions">
            <button className="primary" disabled={busy}>{calculating ? 'Расчёт…' : 'Рассчитать'}</button>
            <button type="button" disabled={saveUnavailable || savedCalculation === calculation || unknownWrites.some(item => item.action === 'history')}
              onClick={() => openAction('history')}>
              Сохранить историю
            </button>
            <button type="button" disabled={saveUnavailable || !materialReady || unknownWrites.some(item => item.action === 'material')}
              onClick={() => openAction('material')}>
              Сохранить в справочник
            </button>
            {parent || calculation || editing ? <button type="button" disabled={busy} onClick={() => startDraft()}>
              {editing ? 'Отменить черновик' : 'Новый расчёт'}
            </button> : null}
          </div>
          {notice && <p className={notice.error ? 'error' : undefined} role={notice.error ? 'alert' : 'status'}>{notice.message}</p>}
          {unknownWrites.map(pending => <div key={pending.action} className="aglo-write-notice">
            <p className="error" role="alert">Сервер не подтвердил сохранение{pending.name && ` «${pending.name}»`}. {pending.action === 'history'
              ? 'Проверьте историю расчётов перед повторной попыткой.'
              : 'Проверьте справочник аглошихты перед повторной попыткой.'}</p>
            <button type="button" className="link-button" disabled={busy} onClick={() => {
              setUnknownWrites(writes => writes.filter(item => item !== pending));
              if (!saveUnavailable && (pending.action === 'history' || materialReady)) openAction(pending.action, pending.name);
            }}>
              {pending.action === 'history' ? 'История проверена' : 'Справочник проверен'}
            </button>
          </div>)}
          <AgloFields draft={draft} errors={parsed?.errors} change={changeDraft} addRow={() => changeDraft({
            ...draft, chargeComponents: [...draft.chargeComponents, chargeDraft(nextRow.current++)]
          })} />
        </form>
        {calculation && <AgloResults result={calculation.result} stale={stale} />}
      </section>

      <dialog ref={browser} className="records-dialog aglo-browser" aria-labelledby="aglo-browser-title" onCancel={event => {
        event.preventDefault();
        closeBrowser();
      }}>
        <div className="dialog-header">
          <h2 id="aglo-browser-title" ref={browserHeading} tabIndex={-1}>
            {snapshot?.name ?? (view ? 'Сохранённый расчёт' : `История аглошихты${history.value ? ` (${history.value.totalCount})` : ''}`)}
          </h2>
          <div className="aglo-actions">
            {view && fromTree && <button type="button" onClick={openHistory}>Ко всему дереву</button>}
            <button type="button" onClick={closeBrowser}>Закрыть</button>
          </div>
        </div>
        {!view && <>
          {!history.value && !history.error && <p role="status">Загрузка дерева…</p>}
          {history.error && <div><p className="error" role="alert">{history.error}</p>
            <button type="button" onClick={openHistory}>Повторить</button></div>}
          {history.value && (history.value.items.length ? <AgloTree items={history.value.items} onSelect={openSnapshot} />
            : <p>Сохранённых расчётов пока нет.</p>)}
        </>}
        {view && !snapshot && (view.error ? <div><p className="error" role="alert">{view.error}</p>
          <button type="button" onClick={() => openSnapshot(view.id)}>Повторить</button></div> : <p role="status">Загрузка расчёта…</p>)}
        {snapshot && <>
          <p>Сохранённый расчёт № {snapshot.id} · Владелец {snapshot.userId}
            {snapshot.parentId !== null && ` · Родитель № ${snapshot.parentId}`}</p>
          <div className="aglo-actions">
            <button type="button" disabled={busy || recalculating} onClick={() => recalculate(snapshot)}>
              {recalculating ? 'Расчёт…' : 'Рассчитать сохранённый ввод'}
            </button>
            <button type="button" className="primary" disabled={busy || snapshot.userId !== user.userId}
              onClick={() => startDraft(snapshot)}>Создать дочерний расчёт</button>
            <button type="button" disabled={busy} onClick={() => openAction('rename')}>Переименовать</button>
            <button type="button" className="aglo-delete" disabled={busy || !branchKnown || hasChildren}
              onClick={() => openAction('delete')}>Удалить</button>
          </div>
          {snapshot.userId !== user.userId && <p>Создать дочерний расчёт можно только от своей записи.</p>}
          {hasChildren && <p>Удаление доступно только для расчётов без дочерних версий.</p>}
          {!branchKnown && <p className={view?.branch?.error ? 'error' : undefined} role="status">{view?.branch?.error
            ?? (view?.branch?.value ? 'Не удалось подтвердить доступность удаления. Обновите расчёт.' : 'Проверяем, есть ли дочерние версии…')}
          </p>}
          {(!branchKnown && (view?.branch?.error || view?.branch?.value)) && <button type="button" onClick={() => openSnapshot(snapshot.id)}>
            Обновить расчёт
          </button>}
          {view?.recalculation?.error && <p className="error" role="alert">{view.recalculation.error}</p>}
          {view?.recalculation?.value && <AgloResults result={view.recalculation.value} title="Повторный расчёт" />}
          <AgloFields draft={agloDraft(snapshot.input)} />
          <AgloResults result={snapshot.result} title="Сохранённый результат" />
        </>}
      </dialog>

      <dialog ref={actionDialog} className="records-dialog aglo-action-dialog" aria-labelledby="aglo-action-title"
        onCancel={event => {
          event.preventDefault();
          if (!writeLock.current) closeAction();
        }}>
        <h2 id="aglo-action-title">{title}</h2>
        <form onSubmit={applyAction} aria-busy={writing}>
          {action === 'delete' ? <p>Удалить расчёт «{snapshot?.name}» из истории?</p> : (
            <label>
              {action === 'material' ? 'Название материала (необязательно)' : 'Название расчёта'}
              <input value={actionName} onChange={event => setActionName(event.target.value)} disabled={writing}
                required={action !== 'material'} autoFocus />
              {action === 'material' && <span>Если оставить поле пустым, сервер добавит дату и время к названию «Агломерат».</span>}
            </label>
          )}
          {actionError && <p className="error" role="alert">{actionError}</p>}
          <div className="aglo-actions">
            <button type="button" onClick={closeAction} disabled={writing}>Отмена</button>
            <button className={action === 'delete' ? 'aglo-delete' : 'primary'} disabled={writing || signingOut}>
              {writing ? 'Запись…' : action === 'delete' ? 'Удалить расчёт' : 'Сохранить'}
            </button>
          </div>
        </form>
      </dialog>
    </main>
  );
}
