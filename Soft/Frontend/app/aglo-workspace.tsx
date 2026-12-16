import { useEffect, useLayoutEffect, useMemo, useRef, useState, type SubmitEvent } from 'react';
import { AgloResponseError, createAgloApi, loadAgloHistory, type AgloCalculation,
  type AgloResult, type AgloSnapshot, type AgloSummary } from '../lib/aglo-api';
import { agloDraft, chargeDraft, parseAgloDraft, type AgloDraft } from '../lib/aglo-input';
import { createCatalogApi } from '../lib/catalog-api';
import { workspaceRequestError, requestErrorCode } from '../lib/request-error';
import type { SessionIdentity, WorkspaceApi } from '../lib/workspace-api';
import { AgloFields, AgloResults, AgloTabs, type AgloTab } from './aglo-fields';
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
  tab: AgloTab;
  branch?: Loaded<AgloSummary[]>;
  recalculation?: Loaded<AgloResult>;
};
type Action = 'history' | 'material' | 'rename' | 'delete';
type Notice = { message: string; error?: boolean };
type UnconfirmedSave = { action: 'history' | 'material'; name: string };

function suggestedHistoryName() {
  const now = new Date();
  const date = now.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const time = now.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return `Расчёт аглошихты ${date} ${time}`;
}

export function AgloWorkspace({ api: transport, user, active, signingOut, syncUser, onMaterialSaved }: Props) {
  const api = useMemo(() => createAgloApi(transport, syncUser), [transport, syncUser]);
  const catalog = useMemo(() => createCatalogApi(transport, syncUser), [transport, syncUser]);
  const [recent, setRecent] = useState<Loaded<List>>({});
  const [recentRevision, setRecentRevision] = useState(0);
  const [history, setHistory] = useState<Loaded<List>>({});
  const [view, setView] = useState<SnapshotView | null>(null);
  const [draft, setDraft] = useState(agloDraft);
  const [draftTab, setDraftTab] = useState<AgloTab>('input');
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
  const snapshotHeading = useRef<HTMLHeadingElement>(null);
  const allRecords = useRef<HTMLButtonElement>(null);
  const draftForm = useRef<HTMLFormElement>(null);
  const draftResultsTab = useRef<HTMLButtonElement>(null);
  const snapshotTrigger = useRef<HTMLButtonElement | null>(null);
  const actionTrigger = useRef<HTMLElement | null>(null);
  const focusSnapshot = useRef(false);
  const historyRequest = useRef(0);
  const snapshotRequest = useRef(0);
  const recalculationLock = useRef<number | null>(null);
  const nextRow = useRef(draft.chargeComponents.length);
  const calcLock = useRef(false);
  const writeLock = useRef(false);
  const mounted = useRef(false);
  const editing = draft !== baseline;
  const parsed = useMemo(() => showInputErrors ? parseAgloDraft(draft) : null, [draft, showInputErrors]);
  const stale = calculation !== null && calculation.draft !== draft;
  const snapshot = view?.value;
  const canEditCopy = !!snapshot && (user.admin || snapshot.userId === user.userId);
  const hasChildren = !!view?.branch?.value?.some(item => item.parentId === view.id);
  const branchKnown = !!view?.branch?.value?.some(item => item.id === view.id);
  const materialReady = calculation?.result.components.filter(row => row.componentName === 'Итог').length === 1;
  const busy = calculating || writing || signingOut;
  const recalculating = view?.recalculation && !view.recalculation.value && !view.recalculation.error;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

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
    if (!active || signingOut) {
      historyRequest.current++;
      snapshotRequest.current++;
      setAction(null);
      setView(null);
      setHistory({});
      actionDialog.current?.close();
      browser.current?.close();
    }
  }, [active, signingOut]);

  useLayoutEffect(() => {
    if (view && focusSnapshot.current) {
      focusSnapshot.current = false;
      snapshotHeading.current?.focus();
    }
  }, [view]);

  useEffect(() => {
    const dialog = actionDialog.current;
    if (!dialog || !active || signingOut) return;
    if (action && !dialog.open) dialog.showModal();
    if (!action && dialog.open) {
      dialog.close();
      const trigger = actionTrigger.current;
      if (trigger?.isConnected && !trigger.matches(':disabled')) trigger.focus({ preventScroll: true });
      else (snapshotHeading.current ?? draftResultsTab.current ?? workspaceHeading.current)?.focus({ preventScroll: true });
      actionTrigger.current = null;
    }
  }, [active, action, signingOut]);

  function refreshRecent() {
    setRecent(current => current.error ? {} : current);
    setRecentRevision(value => value + 1);
  }

  function changeDraft(value: AgloDraft) {
    setDraft(value);
    setNotice(null);
  }

  function startDraft(source?: AgloSnapshot) {
    if ((editing || (calculation && calculation !== savedCalculation)) && !window.confirm(source
      ? 'Заменить несохранённый черновик?' : 'Удалить несохранённый черновик?')) return;
    const next = agloDraft(source?.input);
    nextRow.current = next.chargeComponents.length;
    setDraft(next);
    setDraftTab('input');
    setBaseline(next);
    setParent(source ?? null);
    setCalculation(null);
    setSavedCalculation(null);
    setShowInputErrors(false);
    setNotice(null);
    if (view) {
      leaveSnapshot();
      workspaceHeading.current?.focus();
    }
  }

  function showBrowser() {
    if (!browser.current?.open) browser.current?.showModal();
    browserHeading.current?.focus();
  }

  function closeBrowser(restoreFocus = true) {
    historyRequest.current++;
    setHistory({});
    browser.current?.close();
    if (restoreFocus) allRecords.current?.focus({ preventScroll: true });
  }

  function closeAction() {
    setAction(null);
  }

  function leaveSnapshot() {
    snapshotRequest.current++;
    setView(null);
  }

  function returnToDraft() {
    leaveSnapshot();
    const trigger = snapshotTrigger.current;
    (trigger?.isConnected ? trigger : allRecords.current ?? workspaceHeading.current)?.focus();
  }

  async function openHistory() {
    const request = ++historyRequest.current;
    const isCurrent = () => mounted.current && historyRequest.current === request;
    setHistory({});
    showBrowser();
    try {
      const value = await loadAgloHistory(api, isCurrent);
      if (isCurrent()) setHistory({ value });
    } catch (error) {
      if (isCurrent()) setHistory({ error: workspaceRequestError(error) });
    }
  }

  async function loadBranch(id: number, request: number) {
    const isCurrent = () => mounted.current && snapshotRequest.current === request;
    try {
      const value = await api.branch(id);
      if (isCurrent()) setView(current => current && { ...current, branch: { value } });
    } catch (error) {
      if (isCurrent()) setView(current => current && { ...current, branch: { error: workspaceRequestError(error) } });
    }
  }

  async function openSnapshot(id: number, trigger?: HTMLButtonElement) {
    if (trigger) snapshotTrigger.current = trigger;
    focusSnapshot.current = true;
    const request = ++snapshotRequest.current;
    const isCurrent = () => mounted.current && snapshotRequest.current === request;
    setView({ id, tab: 'results' });
    try {
      const value = await api.read(id);
      if (!isCurrent()) return;
      if (!value) throw new Error('Сохранённый расчёт удалён или недоступен.');
      setView({ id, value, tab: 'results', branch: {} });
      void loadBranch(id, request);
    } catch (error) {
      if (isCurrent()) setView({ id, tab: 'results', error: workspaceRequestError(error) });
    }
  }

  async function recalculate(snapshot: AgloSnapshot) {
    const request = snapshotRequest.current;
    const isCurrent = () => mounted.current && snapshotRequest.current === request;
    if (busy || recalculationLock.current === request) return;
    recalculationLock.current = request;
    setView(current => current && { ...current, recalculation: {} });
    try {
      const value = await api.calculate(snapshot.input);
      if (isCurrent()) setView(current => current && { ...current, tab: 'results', recalculation: { value } });
    } catch (error) {
      if (isCurrent()) setView(current => current && { ...current, tab: 'input', recalculation: { error: workspaceRequestError(error) } });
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
      if (!mounted.current) return;
      setCalculation({ input, result, draft });
      setDraftTab('results');
      const focus = document.activeElement;
      if (draftForm.current && !draftForm.current.closest('[hidden]') && !browser.current?.open
        && (draftForm.current.contains(focus) || focus === document.body)) draftResultsTab.current?.focus();
    } catch (error) {
      if (mounted.current) {
        setDraftTab('input');
        setNotice({ message: workspaceRequestError(error), error: true });
      }
    } finally {
      calcLock.current = false;
      if (mounted.current) setCalculating(false);
    }
  }

  function openAction(next: Action, name?: string) {
    actionTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setAction(next);
    setActionName(name ?? (next === 'history' ? suggestedHistoryName() : next === 'rename' ? snapshot?.name ?? '' : ''));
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
    const request = snapshotRequest.current;
    const sameSnapshot = () => snapshotRequest.current === request;
    writeLock.current = true;
    setWriting(true);
    setActionError('');
    try {
      if (action === 'history' && calculation && !stale) {
        const saved = await api.save(calculation, name, parent?.id ?? null);
        if (!mounted.current) return;
        setSavedCalculation(calculation);
        setBaseline(draft);
        setNotice({ message: `Расчёт «${saved.name}» сохранён.` });
        refreshRecent();
      } else if (action === 'material' && calculation && !stale) {
        const material = await api.saveMaterial(calculation, name || null);
        if (!mounted.current) return;
        onMaterialSaved();
        setNotice({ message: `Материал «${material.componentName}» сохранён в справочнике.` });
      } else if (action === 'rename' && snapshot) {
        const renamed = await api.rename(snapshot.id, name);
        if (!mounted.current) return;
        if (!renamed) throw new Error('Сохранённый расчёт удалён или недоступен.');
        if (sameSnapshot()) setView(previous => previous?.value ? { ...previous, value: { ...previous.value, ...renamed } } : previous);
        if (parent?.id === renamed.id) setParent(renamed);
        refreshRecent();
      } else if (action === 'delete' && snapshot && branchKnown && !hasChildren) {
        const removed = await api.remove(snapshot.id);
        if (!mounted.current) return;
        if (!removed) throw new Error('Сохранённый расчёт удалён или недоступен.');
        setNotice({ message: `Расчёт «${snapshot.name}» удалён.` });
        refreshRecent();
        if (sameSnapshot()) {
          actionTrigger.current = allRecords.current;
          leaveSnapshot();
        }
      }
      closeAction();
    } catch (error) {
      if (!mounted.current || requestErrorCode(error) === 'ACCOUNT_CHANGED') return;
      if ((action === 'history' || action === 'material') && (error instanceof TypeError || error instanceof AgloResponseError)) {
        setUnknownWrites(pending => [...pending, { action, name }]);
        if (action === 'history') refreshRecent();
        else onMaterialSaved();
        closeAction();
      } else if (actionDialog.current?.open) {
        setActionError(workspaceRequestError(error));
        if (action === 'delete' && snapshot && sameSnapshot() && requestErrorCode(error) === 'REFERENCE_CONFLICT') {
          setView(current => current && { ...current, branch: {} });
          void loadBranch(snapshot.id, request);
        }
      } else {
        setNotice({ message: workspaceRequestError(error), error: true });
      }
    } finally {
      writeLock.current = false;
      if (mounted.current) setWriting(false);
    }
  }

  const title = action === 'history' ? 'Сохранить историю' : action === 'material' ? 'Сохранить в справочник'
    : action === 'rename' ? 'Переименовать расчёт' : 'Удалить расчёт';
  const saveUnavailable = busy || !calculation || stale;

  return (
    <main className="layout aglo-layout" inert={signingOut}>
      <aside className="sidebar card" aria-labelledby="aglo-recent-title">
        <h2 id="aglo-recent-title">Последние расчёты</h2>
        {!recent.value && !recent.error && <p className="list-status" role="status">Загрузка истории…</p>}
        {recent.error && <div className="list-status"><p className="error" role="alert">{recent.error}</p>
          <button type="button" onClick={refreshRecent}>Повторить</button></div>}
        {recent.value && (recent.value.items.length ? (
          <ul className="record-list">
            {recent.value.items.map(item => <li key={item.id}>
              <AgloRecord item={item} selected={view?.id === item.id} onSelect={openSnapshot} />
            </li>)}
          </ul>
        ) : <p className="list-status">Сохранённых расчётов пока нет.</p>)}
        {recent.value && <button type="button" className="all-records" ref={allRecords} onClick={openHistory}>
          Посмотреть всё ({recent.value.totalCount})
        </button>}
      </aside>

      <section className="content card" aria-labelledby="aglo-title">
        <h1 id="aglo-title" ref={workspaceHeading} tabIndex={-1}>Расчёт аглошихты</h1>
        {view ? <section className="aglo-snapshot" aria-labelledby="aglo-snapshot-title" onKeyDown={event => {
          if (event.key === 'Escape' && !event.defaultPrevented) returnToDraft();
        }}>
          <div className="dialog-header">
            <h2 id="aglo-snapshot-title" tabIndex={-1} ref={snapshotHeading}>{snapshot?.name ?? 'Сохранённый расчёт'}</h2>
            <button type="button" onClick={returnToDraft}>Вернуться к черновику</button>
          </div>
          {!snapshot && (view.error ? <div><p className="error" role="alert">{view.error}</p>
            <button type="button" onClick={() => openSnapshot(view.id)}>Повторить</button></div>
            : <p role="status">Загрузка расчёта…</p>)}
          {snapshot && <>
            <p className="aglo-source">Сохранённый расчёт № {snapshot.id} · Владелец {snapshot.userId}
              {snapshot.parentId !== null && ` · Родитель № ${snapshot.parentId}`}</p>
            <div className="aglo-actions">
              <button type="button" disabled={busy || recalculating} onClick={() => recalculate(snapshot)}>
                {recalculating ? 'Расчёт…' : 'Рассчитать сохранённый ввод'}
              </button>
              <button type="button" className="primary" disabled={busy || !canEditCopy}
                onClick={() => startDraft(snapshot)}>Редактировать копию</button>
              <button type="button" disabled={busy} onClick={() => openAction('rename')}>Переименовать</button>
              <button type="button" className="aglo-delete" disabled={busy || !branchKnown || hasChildren}
                onClick={() => openAction('delete')}>Удалить</button>
            </div>
            {canEditCopy && <p>При сохранении копия станет дочерней версией.
              {snapshot.userId !== user.userId && ` Владельцем новой версии будет пользователь № ${snapshot.userId}.`}</p>}
            {hasChildren && <p>Удаление доступно только для расчётов без дочерних версий.</p>}
            {!branchKnown && <p className={view.branch?.error ? 'error' : undefined} role="status">{view.branch?.error
              ?? (view.branch?.value ? 'Не удалось подтвердить доступность удаления. Обновите расчёт.' : 'Проверяем, есть ли дочерние версии…')}
            </p>}
            {(!branchKnown && (view.branch?.error || view.branch?.value)) && <button type="button" onClick={() => openSnapshot(snapshot.id)}>
              Обновить расчёт
            </button>}
            {view.recalculation?.error && <p className="error" role="alert">{view.recalculation.error}</p>}
            <AgloTabs selected={view.tab} select={tab => setView(current => current && { ...current, tab })}
              input={<AgloFields draft={agloDraft(snapshot.input)} />}
              results={<>
                {view.recalculation?.value && <AgloResults result={view.recalculation.value} title="Повторный расчёт" />}
                <AgloResults result={snapshot.result} title="Сохранённый результат" />
              </>} />
          </>}
        </section> : <div className="aglo-draft">
          <div className="aglo-draft-heading">
            <p className="aglo-source">{parent ? <>Исходный расчёт: <strong>{parent.name}</strong> · № {parent.id}</> : 'Новый расчёт'}</p>
            {(parent || calculation || editing) && <button type="button" disabled={busy} onClick={() => startDraft()}>
              {editing ? 'Отменить черновик' : 'Новый расчёт'}
            </button>}
          </div>
          {parent && parent.userId !== user.userId && <p className="aglo-source">При сохранении владельцем дочерней версии будет пользователь № {parent.userId}.</p>}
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
          <AgloTabs selected={draftTab} select={setDraftTab} resultsTab={draftResultsTab}
            input={<form ref={draftForm} onSubmit={calculate} className="aglo-editor" aria-busy={calculating}>
              <div className="aglo-actions">
                <button className="primary" disabled={busy}>{calculating ? 'Расчёт…' : 'Рассчитать'}</button>
              </div>
              {stale && <p className="aglo-stale" role="status">Результат устарел. Пересчитайте после изменения ввода.</p>}
              <AgloFields draft={draft} errors={parsed?.errors} change={changeDraft}
                chargeCatalog={{ active: active && !busy && draftTab === 'input', load: catalog.chargeComponents }}
                addRow={() => changeDraft({
                  ...draft, chargeComponents: [...draft.chargeComponents, chargeDraft(nextRow.current++)]
                })} />
            </form>}
            results={calculation ? <>
              <div className="aglo-actions">
                <button type="button" disabled={saveUnavailable || savedCalculation === calculation || unknownWrites.some(item => item.action === 'history')}
                  onClick={() => openAction('history')}>Сохранить историю</button>
                <button type="button" disabled={saveUnavailable || !materialReady || unknownWrites.some(item => item.action === 'material')}
                  onClick={() => openAction('material')}>Сохранить в справочник</button>
              </div>
              <AgloResults result={calculation.result} stale={stale} />
            </> : <p>Рассчитайте аглошихту на вкладке «Ввод».</p>} />
        </div>}
      </section>

      <dialog ref={browser} className="records-dialog aglo-browser" aria-labelledby="aglo-browser-title" onCancel={event => {
        event.preventDefault();
        closeBrowser();
      }}>
        <div className="dialog-header">
          <h2 id="aglo-browser-title" ref={browserHeading} tabIndex={-1}>
            История аглошихты{history.value ? ` (${history.value.totalCount})` : ''}
          </h2>
          <button type="button" onClick={() => closeBrowser()}>Закрыть</button>
        </div>
        {!history.value && !history.error && <p role="status">Загрузка дерева…</p>}
        {history.error && <div><p className="error" role="alert">{history.error}</p>
          <button type="button" onClick={openHistory}>Повторить</button></div>}
        {history.value && (history.value.items.length ? <AgloTree items={history.value.items} selectedId={view?.id}
          onSelect={id => {
            closeBrowser(false);
            void openSnapshot(id, allRecords.current ?? undefined);
          }} /> : <p>Сохранённых расчётов пока нет.</p>)}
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
