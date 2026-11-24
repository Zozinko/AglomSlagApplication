import { useEffect, useRef, useState, type ReactNode, type SubmitEvent } from 'react';
import { loadVariants, variantFilters, type VariantList } from '../lib/variants';
import { requestError, requestErrorCode } from '../lib/request-error';
import { addSlagVariant, createManualBaseVariant, readSlagVariant } from '../lib/slag-api';
import {
  calculationInput, calculationIsCurrent, copySlagTab, draftInput, editDraftMetadata, editField, editMaterials, fillBaseSettings,
  isCopySlagTab, isProject, isSavedSlagTab, newSlagTab, openSlagTab, operationError, parseCalculation, saveInput, slagTabTitle,
  type SavedSlagTab, type SlagOperation, type SlagTab, type SlagView
} from '../lib/slag-draft';
import { displayField, hasStoredReferenceSettings, slagOperationIssues, validateSlag } from '../lib/slag-fields';
import type { Preset, SlagVariant } from '../lib/slag-types';
import { SlagEditor } from './slag-editor';
import { SlagCharts, SlagResults } from './slag-results';
import { SlagOrigin } from './slag-origin';
import './slag-workspace.css';
import type { Furnace, SessionIdentity, Variant, VariantQueryFilters, WorkspaceApi } from '../lib/workspace-api';

const dayFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeZone: 'UTC' });
const timeFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' });

type FurnaceNames = ReadonlyMap<number, string>;
type SelectVariant = (variant: Variant) => void;

function FurnaceName({ bfId, furnaceNames }: { bfId: number; furnaceNames: FurnaceNames }) {
  return furnaceNames.get(bfId) ?? `Печь №${bfId}`;
}

function RecordType({ variant }: { variant: Variant }) {
  return <span className={`badge${variant.isImport ? '' : ' dim'}`}>{variant.isImport ? 'Импорт' : 'Ручная запись'}</span>;
}

type VariantFiltersProps = {
  furnaces: Furnace[] | null;
  isAdmin: boolean;
  onApply: (filters: VariantQueryFilters) => void;
};

function VariantFilters({ furnaces, isAdmin, onApply }: VariantFiltersProps) {
  const [error, setError] = useState('');

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values = {
      bfId: String(form.get('bfId') ?? ''),
      kind: String(form.get('kind') ?? ''),
      from: String(form.get('from') ?? ''),
      to: String(form.get('to') ?? ''),
      userId: String(form.get('userId') ?? '')
    };

    try {
      onApply(variantFilters(values, isAdmin));
      setError('');
    } catch (error) {
      setError(requestError(error));
    }
  }

  return (
    <form className="filters" onSubmit={submit}>
      <label>
        Доменная печь
        <select name="bfId" disabled={!furnaces}>
          <option value="">Все печи</option>
          {furnaces?.map(furnace => <option key={furnace.bfId} value={furnace.bfId}>{furnace.bfName}</option>)}
        </select>
      </label>
      <label>
        Тип записи
        <select name="kind">
          <option value="">Все записи</option>
          <option value="import">Импортные</option>
          <option value="manual">Ручные</option>
        </select>
      </label>
      <fieldset className="period">
        <legend>Дата расчёта, UTC</legend>
        <label>
          С даты
          <input name="from" type="date" min="0001-01-01" max="9999-12-31" />
        </label>
        <label>
          До даты (не включая)
          <input name="to" type="date" min="0001-01-01" max="9999-12-31" />
        </label>
      </fieldset>
      {isAdmin && (
        <label>
          ID владельца
          <input name="userId" type="number" step="1" min="-2147483648" max="2147483647" placeholder="Все владельцы" />
        </label>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary">Показать</button>
    </form>
  );
}

type RecentRecordsProps = {
  items: Variant[];
  selected: Variant | null;
  furnaceNames: FurnaceNames;
  onSelect: SelectVariant;
};

function RecentRecords({ items, selected, furnaceNames, onSelect }: RecentRecordsProps) {
  return (
    <ul className="record-list">
      {items.slice(0, 5).map(variant => (
        <li key={variant.variantId}>
          <button type="button" className="record" aria-current={selected?.variantId === variant.variantId ? 'true' : undefined}
            onClick={() => onSelect(variant)}>
            <RecordType variant={variant} />
            <strong>{variant.variantName}</strong>
            <small>
              <time dateTime={variant.calcDate}>{dayFormat.format(new Date(variant.calcDate))}</time>
              {' · '}<FurnaceName bfId={variant.bfId} furnaceNames={furnaceNames} />
              {' · '}Владелец {variant.userId}
              {variant.parentId != null && ` · Родитель ${variant.parentId}`}
            </small>
          </button>
        </li>
      ))}
    </ul>
  );
}

function VariantSummary({ variant, title, furnaceNames }: { variant: Variant; title: string; furnaceNames: FurnaceNames }) {
  return (
    <div className="slag-variant-summary">
      <h2 id="variant-title">{title || variant.variantName}</h2>
      <RecordType variant={variant} />
      <dl className="variant-details">
        <div><dt>ID варианта</dt><dd>{variant.variantId}</dd></div>
        <div><dt>Ревизия</dt><dd>{variant.revision}</dd></div>
        <div><dt>Доменная печь</dt><dd><FurnaceName bfId={variant.bfId} furnaceNames={furnaceNames} /></dd></div>
        <div><dt>ID владельца</dt><dd>{variant.userId}</dd></div>
        <div><dt>Дата расчёта, UTC</dt><dd><time dateTime={variant.calcDate}>{dayFormat.format(new Date(variant.calcDate))}</time></dd></div>
        <div><dt>Дата сохранения, UTC</dt><dd>{variant.saveTime
          ? <time dateTime={variant.saveTime}>{timeFormat.format(new Date(variant.saveTime))}</time> : '—'}</dd></div>
        <div><dt>ID родителя</dt><dd>{variant.parentId ?? '—'}</dd></div>
      </dl>
    </div>
  );
}

function DraftSummary({ tab, furnaceNames }: { tab: SlagTab; furnaceNames: FurnaceNames }) {
  const copy = tab.draft?.kind === 'copy' ? tab.draft : null;
  return <div className="slag-variant-summary">
    <h2 id="variant-title">{slagTabTitle(tab)}</h2>
    {copy && <dl className="variant-details">
      <div><dt>Доменная печь</dt><dd><FurnaceName bfId={copy.bfId} furnaceNames={furnaceNames} /></dd></div>
      <div><dt>Дата расчёта, UTC</dt><dd><time dateTime={copy.calcDate}>{dayFormat.format(new Date(copy.calcDate))}</time></dd></div>
      <div><dt>Исходный вариант</dt><dd>{copy.sourceVariantId} · версия {copy.sourceRevision}</dd></div>
    </dl>}
  </div>;
}

export type SlagActionsContext = {
  activeTab: SavedSlagTab | undefined;
  tabs: SavedSlagTab[];
  furnaces: readonly Furnace[];
  modelVersion?: string;
  openVariant: (id: number) => void;
  openVariants: (ids: number[]) => void;
  refreshVariants: () => void;
};

export type SlagRecordsContext = {
  result: VariantList;
  furnaceNames: FurnaceNames;
  filters: VariantQueryFilters;
  openVariant: (id: number) => void;
};

type SlagWorkspaceProps = {
  api: WorkspaceApi;
  user: SessionIdentity;
  syncUser: () => void;
  signingOut: boolean;
  active?: boolean;
  furnacesRevision?: number;
  renderActions?: (context: SlagActionsContext) => ReactNode;
  renderAllRecords?: (context: SlagRecordsContext) => ReactNode;
};

type LoadedList = { query: VariantQueryFilters } & (
  { result: VariantList; error?: never } | { error: string; result?: never }
);

const views: [SlagView, string][] = [
  ['input', 'Исходные данные'], ['results', 'Результаты'], ['charts', 'Политермы'], ['origin', 'Происхождение']
];
type OpenStatus = { id: number; error?: string; latest: boolean };
const pendingLabels: Record<SlagOperation, string> = {
  calculate: 'Выполняется расчёт…', save: 'Сохранение…', delete: 'Удаление…'
};

export function SlagWorkspace({
  api, user, syncUser, signingOut, active: workspaceActive = true, furnacesRevision, renderActions, renderAllRecords
}: SlagWorkspaceProps) {
  const [query, setQuery] = useState<VariantQueryFilters>({});
  const [loaded, setLoaded] = useState<LoadedList | null>(null);
  const [furnaces, setFurnaces] = useState<Furnace[] | null>(null);
  const [furnaceError, setFurnaceError] = useState('');
  const [furnaceAttempt, setFurnaceAttempt] = useState(0);
  const [preset, setPreset] = useState<Preset | null>(null);
  const [presetError, setPresetError] = useState('');
  const [needsPreset, setNeedsPreset] = useState(false);
  const [presetAttempt, setPresetAttempt] = useState(0);
  const [tabs, setTabs] = useState<SlagTab[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [openStatus, setOpenStatus] = useState<OpenStatus | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<SavedSlagTab | null>(null);
  const [workspaceNotice, setWorkspaceNotice] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const mounted = useRef(false);
  const selection = useRef(0);
  const inFlight = useRef(new Map<string, Promise<SavedSlagTab>>());
  const tabOperations = useRef(new Set<string>());
  const presetRef = useRef<Preset | null>(null);
  const savedDrafts = useRef(new Set<string>());

  const list = loaded?.query === query ? loaded : null;
  const result = list?.result;
  const furnaceNames = new Map(furnaces?.map(furnace => [furnace.bfId, furnace.bfName]));
  const active = tabs.find(tab => tab.key === activeKey) ?? tabs.at(-1);
  const hasUnsavedTabs = tabs.some(tab => tab.dirty);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; selection.current++; };
  }, []);

  useEffect(() => {
    if (!workspaceActive && dialog.current?.open) dialog.current.close();
  }, [workspaceActive]);

  useEffect(() => {
    if (!hasUnsavedTabs) return;
    const preventLoss = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', preventLoss);
    return () => window.removeEventListener('beforeunload', preventLoss);
  }, [hasUnsavedTabs]);

  useEffect(() => {
    let current = true;
    api.furnaces()
      .then(data => { if (current) { setFurnaces(data); setFurnaceError(''); } })
      .catch((error: unknown) => { if (current && requestErrorCode(error) !== 'ACCOUNT_CHANGED') setFurnaceError(requestError(error)); })
      .finally(() => { if (current) syncUser(); });
    return () => { current = false; };
  }, [api, furnaceAttempt, furnacesRevision, syncUser]);

  useEffect(() => {
    if (!needsPreset || presetRef.current) return;
    let current = true;
    api.preset()
      .then(data => {
        if (!current) return;
        if (!data?.modelVersion || !Array.isArray(data.coefficients?.coke) || !Array.isArray(data.coefficients?.productivity) || !data.limits)
          throw new Error('Сервер вернул неполные эталонные настройки.');
        presetRef.current = data;
        setPreset(data);
        setPresetError('');
        setTabs(tabs => tabs.map(tab => fillBaseSettings(tab, data)));
      })
      .catch((error: unknown) => { if (current && requestErrorCode(error) !== 'ACCOUNT_CHANGED') setPresetError(operationError(error)); })
      .finally(() => { if (current) syncUser(); });
    return () => { current = false; };
  }, [api, needsPreset, presetAttempt, syncUser]);

  useEffect(() => {
    let current = true;
    loadVariants(api, query, () => current)
      .then(result => { if (current && result) setLoaded({ query, result }); })
      .catch((error: unknown) => { if (current && requestErrorCode(error) !== 'ACCOUNT_CHANGED') setLoaded({ query, error: requestError(error) }); })
      .finally(() => { if (current) syncUser(); });
    return () => { current = false; };
  }, [api, query, syncUser]);

  function changeTab(key: string, update: (tab: SlagTab) => SlagTab) {
    setTabs(current => current.map(tab => tab.key === key ? update(tab) : tab));
  }

  function selectTab(key: string) {
    selection.current++;
    setOpenStatus(null);
    setActiveKey(key);
  }

  function prepareTab<T extends SlagTab>(tab: T): T {
    return presetRef.current ? fillBaseSettings(tab, presetRef.current) : tab;
  }

  function openDraft(tab: SlagTab) {
    setNeedsPreset(true);
    const prepared = prepareTab(tab);
    setTabs(current => [...current, prepared]);
    setWorkspaceNotice('');
    selectTab(prepared.key);
  }

  async function open(id: number, latest = false) {
    setNeedsPreset(true);
    const existing = !latest && [...tabs].reverse().find(tab => tab.serverVariant?.variantId === id);
    if (existing) {
      selectTab(existing.key);
      return;
    }

    const intent = ++selection.current;
    setOpenStatus({ id, latest });
    const requestKey = `${id}:${latest}`;
    let pending = inFlight.current.get(requestKey);
    if (!pending) {
      pending = readSlagVariant(api, id).then(variant => openSlagTab(variant));
      inFlight.current.set(requestKey, pending);
    }
    try {
      const opened = await pending;
      if (!mounted.current) return;
      const prepared = prepareTab(opened);
      setTabs(current => current.some(tab => tab.key === opened.key) ? current : [...current, prepared]);
      if (selection.current === intent) {
        setActiveKey(opened.key);
        setOpenStatus(null);
      }
    } catch (error) {
      if (mounted.current && selection.current === intent && requestErrorCode(error) !== 'ACCOUNT_CHANGED') {
        setOpenStatus({ id, latest, error: operationError(error) });
      }
    } finally {
      inFlight.current.delete(requestKey);
      if (mounted.current) syncUser();
    }
  }

  function refreshVariants() { setQuery(current => ({ ...current })); }

  function closeTab(tab: SlagTab) {
    if (tabOperations.current.has(tab.key)) return;
    if (tab.dirty && !window.confirm(`Закрыть «${slagTabTitle(tab)}» и отменить несохранённые изменения?`)) return;
    savedDrafts.current.delete(tab.key);
    setTabs(current => current.filter(item => item.key !== tab.key));
    if (active?.key === tab.key) {
      const index = tabs.findIndex(item => item.key === tab.key);
      setActiveKey(tabs[index + 1]?.key ?? tabs[index - 1]?.key ?? null);
    }
  }

  async function runTab(tab: SlagTab, operation: SlagOperation, work: () => Promise<void>) {
    if (tabOperations.current.has(tab.key)) return;
    tabOperations.current.add(tab.key);
    changeTab(tab.key, current => ({ ...current, pending: operation, issues: [], notice: undefined }));
    try {
      await work();
    } catch (error) {
      if (!mounted.current || requestErrorCode(error) === 'ACCOUNT_CHANGED') return;
        const code = requestErrorCode(error);
        const conflict = code === 'VERSION_CONFLICT' || (operation === 'save' && tab.draft?.kind === 'copy' && code === 'REFERENCE_NOT_FOUND');
      changeTab(tab.key, current => {
        if (conflict) return { ...current, conflict: true };
        const issues = slagOperationIssues(error, tab.draftSnapshot);
        const sentOlderInput = operation === 'save' ? current.editSequence !== tab.editSequence : current.physicalRevision !== tab.physicalRevision;
        if (sentOlderInput) return {
          ...current, issues: [{ message: 'Сервер отклонил предыдущий ввод. Проверьте текущие данные и повторите действие.' }]
        };
        return { ...current, issues, view: issues.some(issue => issue.path) ? 'input' : current.view };
      });
    } finally {
      tabOperations.current.delete(tab.key);
      if (mounted.current) {
        changeTab(tab.key, current => ({ ...current, pending: undefined }));
        syncUser();
      }
    }
  }

  function validate(tab: SlagTab, input: SlagTab['draftSnapshot'], operation: 'calculate' | 'save') {
    const issues = validateSlag(tab, input, operation);
    if (!issues.length) return true;
    changeTab(tab.key, current => ({ ...current, issues, notice: undefined, view: 'input' }));
    return false;
  }

  function settingsReady(tab: SlagTab) {
    return !!preset || (tab.draft?.kind !== 'new' && hasStoredReferenceSettings(tab.draftSnapshot));
  }

  function calculate(tab: SlagTab) {
    if (!settingsReady(tab)) return;
    const snapshot = calculationInput(tab, preset ?? undefined);
    if (!validate(tab, snapshot, 'calculate')) return;
    void runTab(tab, 'calculate', async () => {
      const result = parseCalculation(await api.calculate(snapshot));
      if (!result) throw new Error('Не удалось прочитать результат расчёта.');
      if (!mounted.current) return;
      changeTab(tab.key, current => {
        const stale = current.physicalRevision !== tab.physicalRevision;
        const canSaveCalculation = !current.serverVariant?.isImport && !isProject(current.draftSnapshot);
        return {
          ...current, calculation: result, calculatedHere: true, stale, dirty: current.dirty || (!stale && canSaveCalculation),
          view: stale ? current.view : 'results',
          notice: stale ? 'Получен результат для предыдущего ввода.' : 'Расчёт выполнен.'
        };
      });
    });
  }

  function save(tab: SlagTab) {
    const record = tab.serverVariant;
    const copy = isCopySlagTab(tab) ? tab.draft : undefined;
    if (!settingsReady(tab) || record?.isImport || ((record || copy) && !tab.dirty) || (!record && savedDrafts.current.has(tab.key))
      || tab.conflict || tab.saveUnconfirmed || !validate(tab, tab.draftSnapshot, 'save')) return;
    void runTab(tab, 'save', async () => {
      let persisted: SavedSlagTab;
      try {
        let updated: SlagVariant | null;
        if (isCopySlagTab(tab)) {
          updated = await createManualBaseVariant(api, tab.draft.sourceVariantId, tab.draft.sourceRevision, draftInput(tab, preset?.modelVersion));
        } else {
          const input = saveInput(tab, preset?.modelVersion);
          if (!input) throw new Error('Выберите доменную печь и дату расчёта.');
          updated = record ? await api.save(record.variantId, input, record.revision) : await addSlagVariant(api, input);
        }
        if (!updated) throw new Error('Запись недоступна или удалена.');
        if (!record && (!Number.isInteger(updated.variantId) || !updated.snapshotJson))
          throw new Error('Сервер вернул неполный снимок сохранённого варианта.');
        persisted = openSlagTab(updated, tab.key);
      } catch (error) {
        const code = requestErrorCode(error);
        if (!record && mounted.current && (!code || ['INTERNAL_ERROR', 'REQUEST_FAILED'].includes(code))) {
          changeTab(tab.key, current => ({ ...current, saveUnconfirmed: true }));
          refreshVariants();
          return;
        }
        throw error;
      }
      if (!mounted.current) return;
      if (!record) savedDrafts.current.add(tab.key);
      const { serverVariant: savedRecord, draftSnapshot: savedSnapshot, calculation: savedCalculation } = persisted;
      setTabs(current => current.map(item => {
        if (item.key !== tab.key) {
          const parent = item.serverVariant;
          if (!copy || !parent || parent.variantId !== copy.sourceVariantId || parent.children.some(child => child.variantId === savedRecord.variantId)) return item;
          return { ...item, serverVariant: { ...parent, children: [...parent.children, savedRecord] }, draft: undefined };
        }
        const edited = item.editSequence !== tab.editSequence;
        const saved: SavedSlagTab = {
          ...item, serverVariant: savedRecord, draft: undefined, dirty: edited, conflict: false, calculatedHere: false,
          draftSnapshot: edited ? { ...item.draftSnapshot, source: savedSnapshot.source } : savedSnapshot,
          notice: edited ? 'Отправленные изменения сохранены. В этой вкладке есть более новые правки.' : 'Изменения сохранены.'
        };
        // Later edits stay on the same tab. A project's calculation is a local base preview.
        if (isProject(item.draftSnapshot)) return saved;
        if (!savedCalculation) return { ...saved, stale: !!saved.calculation };
        return edited ? saved : { ...saved, calculation: savedCalculation, stale: false };
      }));
      refreshVariants();
    });
  }

  function requestDelete(tab: SavedSlagTab) {
    setConfirmDelete(tab);
    dialog.current?.showModal();
  }

  function deleteVariant(tab: SavedSlagTab) {
    const id = tab.serverVariant.variantId;
    void runTab(tab, 'delete', async () => {
      if (!await api.delete(id, tab.serverVariant.revision)) throw new Error('Запись недоступна или уже удалена.');
      if (!mounted.current) return;
      setTabs(current => current.filter(item => item.serverVariant?.variantId !== id).map(item => {
        if (!isSavedSlagTab(item) || !item.serverVariant.children?.some(child => child.variantId === id)) return item;
        const children = item.serverVariant.children.filter(child => child.variantId !== id);
        return { ...item, serverVariant: { ...item.serverVariant, children } };
      }));
      setWorkspaceNotice(`Запись «${tab.serverVariant.variantName}» удалена.`);
      refreshVariants();
    });
  }

  function retryPreset() { setPresetError(''); setPresetAttempt(current => current + 1); }

  const variant = active?.serverVariant;
  const isImported = variant?.isImport;
  const project = !!active && isProject(active.draftSnapshot);
  const modelVersion = preset?.modelVersion;
  const savedActive = active && isSavedSlagTab(active) ? active : undefined;
  const conflictId = active?.draft?.kind === 'copy' ? active.draft.sourceVariantId : variant?.variantId;
  const deleteReason = !variant ? '' : variant.isImport
    ? 'Удаление импортного оригинала запрещено.'
    : !!variant.children?.length ? 'Удалите дочерние варианты перед удалением этой записи.'
      : !user.admin && variant.userId !== user.userId ? 'У вашей учётной записи нет прав на удаление.' : '';
  const otherPending = !!variant && tabs.some(tab => tab.key !== active?.key && tab.serverVariant?.variantId === variant.variantId && tab.pending);

  return (
    <main className="layout" inert={signingOut}>
      <aside className="sidebar card" aria-labelledby="recent-title">
        <h2 id="recent-title">Последние сохранённые</h2>
        <VariantFilters furnaces={furnaces} isAdmin={user.admin} onApply={filters => setQuery({ ...filters })} />
        {furnaceError && (
          <div className="list-status">
            <p className="error" role="alert">Не удалось загрузить печи. {furnaceError}</p>
            <button type="button" onClick={() => { setFurnaceError(''); setFurnaceAttempt(current => current + 1); }}>Загрузить печи снова</button>
          </div>
        )}
        {!list && <p className="list-status" role="status">Загрузка вариантов…</p>}
        {list?.error && (
          <div className="list-status">
            <p className="error" role="alert">{list.error}</p>
            <button type="button" onClick={refreshVariants}>Обновить список</button>
          </div>
        )}
        {result?.totalCount === 0 && <p className="list-status" role="status">Доступных записей нет.</p>}
        {result && result.totalCount > 0 && (
          <RecentRecords items={result.items} selected={variant ?? null} furnaceNames={furnaceNames} onSelect={item => void open(item.variantId)} />
        )}
        {result && renderAllRecords?.({ result, furnaceNames, filters: query, openVariant: id => void open(id) })}
      </aside>
      <section className="content" aria-labelledby="workspace-title">
        <h1 id="workspace-title">Шлаковый режим</h1>
        <div className="toolbar">
          <button type="button" className="primary" onClick={() => openDraft(newSlagTab())}>Создать вариант</button>
        </div>
        {renderActions?.({ activeTab: savedActive, tabs: tabs.filter(isSavedSlagTab), furnaces: furnaces ?? [], openVariant: id => void open(id),
          openVariants: ids => { ids.forEach(id => void open(id)); }, refreshVariants, modelVersion })}
        {tabs.length > 0 && <nav className="slag-tabs" aria-label="Открытые варианты">
          {tabs.map(tab => <div key={tab.key} className={tab.key === active?.key ? 'current' : undefined}>
            <button type="button" onClick={() => selectTab(tab.key)} aria-current={tab.key === active?.key ? 'true' : undefined}>
              {tab.dirty && <span aria-label="Несохранённые изменения">● </span>}{slagTabTitle(tab)}
              {tab.serverVariant && tabs.some(item => item.key !== tab.key && item.serverVariant?.variantId === tab.serverVariant.variantId)
                && ` · v${tab.serverVariant.revision}`}
            </button>
            <button type="button" className="slag-close" disabled={!!tab.pending} aria-label={`Закрыть вкладку «${slagTabTitle(tab)}»`} onClick={() => closeTab(tab)}>×</button>
          </div>)}
        </nav>}
        {openStatus && (openStatus.error
          ? <div className="card slag-notice"><p className="error" role="alert">{openStatus.error}</p>
              <button type="button" onClick={() => void open(openStatus.id, openStatus.latest)}>Повторить загрузку варианта</button>
              <button type="button" onClick={() => setOpenStatus(null)}>Закрыть сообщение</button></div>
          : <p className="slag-notice" role="status">Загрузка снимка периода…</p>)}
        {workspaceNotice && <p className="slag-notice" role="status">{workspaceNotice}</p>}
        {!active && result && result.totalCount > 0 && !openStatus && <section className="card empty"><p>Выберите сохранённый вариант в списке слева.</p></section>}
        {active && <section className="card slag-panel" aria-labelledby="variant-title" key={active.key}>
          {variant ? <VariantSummary variant={variant} title={active.title} furnaceNames={furnaceNames} />
            : <DraftSummary tab={active} furnaceNames={furnaceNames} />}
          <div className="slag-toolbar">
            <button type="button" className="primary" disabled={!settingsReady(active) || !!active.pending} onClick={() => calculate(active)}>Рассчитать</button>
            <button type="button" disabled={!settingsReady(active) || isImported || ((!!variant || active.draft?.kind === 'copy') && !active.dirty)
              || !!active.pending || !!active.conflict || !!active.saveUnconfirmed || otherPending}
              aria-describedby={isImported ? 'slag-original' : undefined} onClick={() => save(active)}>Сохранить</button>
            {savedActive && <button type="button" className="slag-danger" disabled={!!deleteReason || !!active.pending || !!active.conflict || otherPending}
              aria-describedby={deleteReason ? 'slag-delete-reason' : undefined} onClick={() => requestDelete(savedActive)}>Удалить</button>}
            {variant && !project && <button type="button" disabled={!!active.pending || !!active.conflict || otherPending}
              onClick={() => openDraft(copySlagTab(variant))}>Редактировать копию</button>}
            {!variant && <button type="button" disabled={!!active.pending} onClick={() => closeTab(active)}>Отменить черновик</button>}
          </div>
          {deleteReason && <p className="slag-note" id="slag-delete-reason">{deleteReason}</p>}
          {isImported && <p className="slag-note" id="slag-original">Импортный оригинал доступен для просмотра и расчёта. Чтобы внести правки, откройте копию.</p>}
          {!preset && (presetError ? <div className="slag-warning">
            <p role="alert">Не удалось загрузить эталонные настройки. {presetError}</p>
            <button type="button" onClick={retryPreset}>Загрузить настройки снова</button>
          </div> : <p className="slag-note" role="status">Загрузка эталонных настроек…</p>)}
          {project && <p className="slag-note">Сохранённый проект. Здесь доступны просмотр и расчёт его базовой части.</p>}
          {variant && !variant.snapshotJson && <p className="slag-note">Запись старого формата. Для расчёта могут потребоваться дополнительные данные.</p>}
          <div className="slag-status" aria-live="polite">
            <span className={`badge${!variant || active.dirty ? ' slag-badge-warning' : ''}`}>{!variant || active.dirty ? 'Не сохранено' : 'Сохранено'}</span>
            {active.calculation && <span className={`badge${calculationIsCurrent(active, modelVersion) ? '' : ' slag-badge-warning'}`}>
              {calculationIsCurrent(active, modelVersion) ? 'Расчёт актуален' : 'Расчёт устарел'}</span>}
            {active.pending && <span>{pendingLabels[active.pending]}</span>}
          </div>
          {active.notice && <p className="slag-notice" role="status">{active.notice}</p>}
          {active.saveUnconfirmed && <div className="slag-warning">
            <p role="alert">Сервер не подтвердил сохранение. Проверьте, появилась ли запись в списке сохранённых вариантов.</p>
            <button type="button" disabled={!result} onClick={() => changeTab(active.key, current => ({ ...current, saveUnconfirmed: false }))}>
              Записи нет, разрешить повторное сохранение
            </button>
          </div>}
          {active.conflict && <div className="slag-warning">
            <p role="alert">{active.draft?.kind === 'copy' ? 'Исходная запись изменилась или стала недоступна.' : 'Запись изменилась или была удалена.'} Введённые данные остались в этой вкладке.</p>
            {conflictId != null && <button type="button" onClick={() => void open(conflictId, true)}>Открыть актуальную версию отдельно</button>}
          </div>}
          {active.issues.length > 0 && <div className="slag-warning" role="alert">
            <ul>
              {[...new Set(active.issues.map(issue => issue.path
                ? `${displayField(issue.path, active.draftSnapshot, preset ?? undefined)} — ${issue.message}` : issue.message))]
                .map(message => <li key={message}>{message}</li>)}
            </ul>
          </div>}
          <nav className="slag-views" aria-label="Разделы варианта">
            {views.map(([key, title]) => <button key={key} type="button" aria-current={key === active.view ? 'true' : undefined}
              onClick={() => changeTab(active.key, current => ({ ...current, view: key }))}>{title}</button>)}
          </nav>
          {active.view === 'input' && <SlagEditor tab={active} furnaces={furnaces} api={api} syncUser={syncUser} active={workspaceActive && !signingOut}
            onEdit={(path, value, kind) => changeTab(active.key, current => editField(current, path, value, kind))}
            onMetadata={(field, value) => changeTab(active.key, current => current.pending === 'save' ? current : editDraftMetadata(current, field, value))}
            onMaterial={(group, index, guide) => changeTab(active.key, current => editMaterials(current, group, index, guide))} />}
          {active.view === 'results' && <SlagResults tab={active} modelVersion={modelVersion} />}
          {active.view === 'charts' && <SlagCharts tabs={tabs} modelVersion={modelVersion} />}
          {active.view === 'origin' && <SlagOrigin tab={active} api={api} syncUser={syncUser} openVariant={id => void open(id)} />}
        </section>}
      </section>
      <dialog className="records-dialog slag-dialog" ref={dialog} aria-labelledby="slag-confirm-title" onClose={() => setConfirmDelete(null)}>
        {confirmDelete && <form onSubmit={event => {
          event.preventDefault();
          deleteVariant(confirmDelete);
          dialog.current?.close();
        }}>
          <h2 id="slag-confirm-title">Удалить запись?</h2>
          <p>Будет удалена запись «{confirmDelete.serverVariant.variantName}».</p>
          {tabs.some(tab => tab.serverVariant?.variantId === confirmDelete.serverVariant.variantId && tab.dirty) &&
            <p>Несохранённые изменения этой записи будут потеряны.</p>}
          <div className="slag-toolbar">
            <button type="button" onClick={() => dialog.current?.close()}>Отмена</button>
            <button type="submit" className="slag-danger">Удалить запись</button>
          </div>
        </form>}
      </dialog>
    </main>
  );
}
