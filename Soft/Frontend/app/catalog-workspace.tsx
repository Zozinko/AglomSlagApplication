import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type Dispatch, type MouseEvent, type SetStateAction, type SubmitEvent } from 'react';
import { chargeCompositionFields, type ChargeComposition } from '../lib/aglo-input';
import { CatalogResponseError, createCatalogApi, materialComposition, materialKeys,
  type ChargeComponent, type Composition } from '../lib/catalog-api';
import { workspaceRequestError } from '../lib/request-error';
import type { SessionIdentity, WorkspaceApi } from '../lib/workspace-api';
import './catalog-workspace.css';

type Props = {
  api: WorkspaceApi;
  user: SessionIdentity;
  section: 'aglo-guide' | 'catalogs';
  active: boolean;
  signingOut: boolean;
  syncUser: () => void;
  materialsRevision: number;
  onMaterialChange: () => void;
  onFurnaceChange: () => void;
  onOpenGuide: (event: MouseEvent<HTMLAnchorElement>) => void;
};

type Entry<Key extends string> = { id: number; name: string; owner?: number; composition?: Record<Key, number> };
type Editor<Key extends string> = { entry?: Entry<Key>; delete?: boolean };
type Draft<Key extends string> = { name: string; composition: Record<Key, string> };
type Errors<Key extends string> = Partial<Record<'name' | Key, string>>;
type Column<Key extends string> = { key: Key; label: string };

type EntriesProps<Key extends string> = {
  title: string;
  addLabel: string;
  fields: readonly Column<Key>[];
  showOwner?: boolean;
  readOnlyMessage?: string;
  active: boolean;
  locked: boolean;
  canEdit: boolean;
  revision: number;
  load: () => Promise<Entry<Key>[]>;
  save: (entry: Entry<Key> | undefined, name: string, composition: Record<Key, number>) => Promise<Entry<Key> | null>;
  remove: (id: number) => Promise<boolean>;
  onChange?: () => void;
};

function emptyDraft<Key extends string>(fields: readonly Column<Key>[], entry?: Entry<Key>): Draft<Key> {
  return {
    name: entry?.name ?? '',
    composition: Object.fromEntries(fields.map(({ key }) => [key, String(entry?.composition?.[key] ?? '')])) as Record<Key, string>
  };
}

const materialFields = materialKeys.map(key => ({ key, label: materialComposition[key] }));
const chargeFields = chargeCompositionFields.map(({ key, name }) => ({ key, label: name }));

const compactNumber = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });

type NumberPopup = { id: string; source: 'hover' | 'focus' | 'pointer' };
type CatalogNumberProps = {
  value?: number | null;
  label: string;
  active: boolean;
  openNumber: NumberPopup | null;
  setOpenNumber: Dispatch<SetStateAction<NumberPopup | null>>;
};

function CatalogNumber({ value, label, active, openNumber, setOpenNumber }: CatalogNumberProps) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const exactInput = useRef<HTMLInputElement>(null);
  const hideTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [copyStatus, setCopyStatus] = useState('');
  const valid = typeof value === 'number' && Number.isFinite(value);
  const expanded = active && openNumber?.id === id && valid;
  const exact = Object.is(value, -0) ? '-0' : String(value);
  const close = useCallback(() => setOpenNumber(current => current?.id === id ? null : current), [id, setOpenNumber]);

  useEffect(() => {
    return () => {
      clearTimeout(hideTimeout.current);
      close();
    };
  }, [active, close, valid]);

  useLayoutEffect(() => {
    const anchor = trigger.current;
    const panel = popup.current;
    if (!expanded || !anchor || !panel) return;
    panel.showPopover();

    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !anchor?.contains(event.target) && !panel?.contains(event.target)) {
        close();
      }
    }

    function position() {
      if (!anchor || !panel) return;
      const rect = anchor.getBoundingClientRect();
      const viewportWidth = document.documentElement.clientWidth;
      const viewportHeight = document.documentElement.clientHeight;
      const table = anchor.closest('.table-scroll')?.getBoundingClientRect();
      if (rect.bottom <= 0 || rect.top >= viewportHeight || (table && (rect.right <= table.left ||
        rect.left >= table.right || rect.bottom <= table.top || rect.top >= table.bottom))) {
        close();
        return;
      }
      const { offsetWidth, offsetHeight } = panel;
      const left = Math.max(8, Math.min(rect.left, viewportWidth - offsetWidth - 8));
      const top = rect.bottom + offsetHeight + 12 <= viewportHeight ? rect.bottom + 4 : rect.top - offsetHeight - 4;
      panel.style.left = `${left}px`;
      panel.style.top = `${Math.max(8, top)}px`;
    }

    position();
    const observer = new ResizeObserver(position);
    observer.observe(panel);
    document.addEventListener('pointerdown', closeOutside);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      observer.disconnect();
      panel.hidePopover();
      document.removeEventListener('pointerdown', closeOutside);
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [close, expanded]);

  function reveal(source: NumberPopup['source']) {
    clearTimeout(hideTimeout.current);
    if (!expanded) setCopyStatus('');
    setOpenNumber(current => source === 'hover' && current?.source === 'focus' ? current : { id, source });
  }

  function scheduleHide() {
    clearTimeout(hideTimeout.current);
    hideTimeout.current = setTimeout(() => {
      const focused = document.activeElement;
      if (focused !== trigger.current && !popup.current?.contains(focused)) close();
    }, 200);
  }

  async function copy() {
    try {
      if (!navigator.clipboard) throw new Error();
      await navigator.clipboard.writeText(exact);
      setCopyStatus('Скопировано.');
      return;
    } catch {
      const field = exactInput.current;
      if (!field) return;
      field.focus();
      field.select();
      let copied = false;
      try {
        copied = document.execCommand('copy');
      } catch {
        // The selection is available for manual copying.
      }
      setCopyStatus(copied ? 'Скопировано.' : 'Скопируйте выделенное значение вручную.');
    }
  }

  if (!valid) return '—';
  const compact = compactNumber.format(value);

  return <div className="catalog-number" onFocus={event => {
    const anchor = trigger.current;
    reveal(anchor && event.nativeEvent.target === anchor && !anchor.matches(':focus-visible') ? 'pointer' : 'focus');
  }} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) close();
  }} onKeyDown={event => {
    if (event.key === 'Escape' && expanded) {
      event.preventDefault();
      event.stopPropagation();
      trigger.current?.focus();
      close();
    }
  }}>
    <button className="catalog-number-trigger" type="button" ref={trigger} aria-expanded={expanded}
      aria-controls={expanded ? id : undefined} aria-label={`${label}, ${compact}`}
      onPointerEnter={event => { if (event.pointerType !== 'touch') reveal('hover'); }}
      onPointerLeave={event => { if (event.pointerType !== 'touch') scheduleHide(); }}
      onClick={event => reveal(event.detail === 0 && event.currentTarget.matches(':focus-visible') ? 'focus' : 'pointer')}>{compact}</button>
    {expanded && <div className="catalog-number-popup" id={id} ref={popup} popover="manual"
      role="group" aria-label={label} onPointerEnter={() => clearTimeout(hideTimeout.current)} onPointerLeave={scheduleHide}>
      <label>Полное значение, %
        <input ref={exactInput} type="text" readOnly value={exact} />
      </label>
      <button type="button" onClick={() => void copy()}>Копировать</button>
      {copyStatus && <p role="status">{copyStatus}</p>}
    </div>}
  </div>;
}

function CatalogEntries<Key extends string>({ title, addLabel, fields, showOwner, readOnlyMessage, active, locked,
  canEdit, revision, load, save, remove, onChange }: EntriesProps<Key>) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const writeLock = useRef(false);
  const [entries, setEntries] = useState<Entry<Key>[] | null>(null);
  const [openNumber, setOpenNumber] = useState<NumberPopup | null>(null);
  const [listError, setListError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [editor, setEditor] = useState<Editor<Key> | null>(null);
  const [draft, setDraft] = useState(() => emptyDraft(fields));
  const [errors, setErrors] = useState<Errors<Key>>({});
  const [actionError, setActionError] = useState('');
  const [status, setStatus] = useState('');
  const [writing, setWriting] = useState(false);
  const [editingVisible, setEditingVisible] = useState(false);
  const [uncertainAdd, setUncertainAdd] = useState<Draft<Key> | null>(null);
  const formHeading = editor?.delete ? 'Удалить запись' : editor?.entry ? 'Изменить запись' : 'Добавить запись';

  useEffect(() => {
    if (!active || locked) return;
    let current = true;
    load().then(items => {
      if (current) {
        setEntries(items);
        setListError('');
      }
    }, error => {
      if (current) setListError(workspaceRequestError(error));
    });
    return () => { current = false; };
  }, [active, load, locked, refresh, revision]);

  useEffect(() => {
    if (!active) {
      setEditingVisible(false);
      dialog.current?.close();
    } else if (editor && editingVisible && !dialog.current?.open) {
      dialog.current?.showModal();
    }
  }, [active, editor, editingVisible]);

  function start(next: Editor<Key>) {
    setDraft(emptyDraft(fields, next.entry));
    setErrors({});
    setActionError('');
    setStatus('');
    setEditor(next);
    setEditingVisible(true);
  }

  function reload() {
    setListError('');
    setRefresh(value => value + 1);
  }

  function closeEditor() {
    setEditor(null);
    setEditingVisible(false);
    dialog.current?.close();
  }

  async function apply(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || !canEdit || locked || writeLock.current || (uncertainAdd && !editor.entry)) return;
    const name = draft.name.trim();
    const invalid: Errors<Key> = {};
    if (!editor.delete && !name) invalid.name = 'Укажите название.';
    const composition = {} as Record<Key, number>;
    if (!editor.delete) {
      for (const { key } of fields) {
        const value = draft.composition[key].trim().replace(',', '.');
        const number = value ? Number(value) : NaN;
        if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) || !Number.isFinite(number) || number < 0 || number > 100) {
          invalid[key] = 'Введите число от 0 до 100.';
        }
        composition[key] = number;
      }
    }
    setErrors(invalid);
    setActionError('');
    if (Object.keys(invalid).length) return;
    setWriting(true);
    writeLock.current = true;
    try {
      if (editor.delete && editor.entry) {
        if (!await remove(editor.entry.id)) throw new Error('Запись удалена или недоступна.');
        setStatus(`Запись «${editor.entry.name}» удалена.`);
      } else {
        const saved = await save(editor.entry, name, composition);
        if (!saved) throw new Error('Запись удалена или недоступна.');
        setStatus(`Запись «${saved.name}» сохранена.`);
      }
      onChange?.();
      reload();
      closeEditor();
    } catch (error) {
      if (!editor.entry && (error instanceof TypeError || error instanceof CatalogResponseError)) {
        setUncertainAdd(draft);
        onChange?.();
        reload();
        closeEditor();
      } else {
        setActionError(workspaceRequestError(error));
      }
    } finally {
      setWriting(false);
      writeLock.current = false;
    }
  }

  return (
    <section className="catalog-entries" aria-label={title}>
      {status && <p role="status">{status}</p>}
      {!entries && !listError && active && <p role="status">Загрузка…</p>}
      {listError && <div className="catalog-notice"><p className="error" role="alert">{listError}</p>
        <button type="button" onClick={reload}>Обновить список</button></div>}
      {uncertainAdd && <div className="catalog-notice"><p className="error" role="alert">
        Сервер не подтвердил добавление. Проверьте список перед повторной попыткой.</p>
        <div className="aglo-actions">
          <button type="button" onClick={() => {
            start({});
            setDraft(uncertainAdd);
            setUncertainAdd(null);
          }}>Список проверен, продолжить ввод</button>
          <button type="button" onClick={() => setUncertainAdd(null)}>Отменить добавление</button>
        </div></div>}
      {editor && !editingVisible && <div className="catalog-notice">
        <p role="status">{writing ? 'Запись…' : 'Есть незавершённое действие в справочнике.'}</p>
        {actionError && <p className="error" role="alert">{actionError}</p>}
        <div className="aglo-actions">
          <button type="button" disabled={locked || writing} onClick={() => setEditingVisible(true)}>Продолжить</button>
          <button type="button" disabled={writing} onClick={closeEditor}>Отменить</button>
        </div>
      </div>}
      {canEdit && <button type="button" className="primary" disabled={locked || writing || !!uncertainAdd || !!editor}
        onClick={() => start({})}>{addLabel}</button>}
      {!canEdit && readOnlyMessage && <p>{readOnlyMessage}</p>}
      {entries && (entries.length ? (
        <div className="table-scroll" role="region" aria-label={title} tabIndex={0}>
          <table>
            <thead><tr><th scope="col">ID</th><th scope="col">Название</th>
              {showOwner && <th scope="col">Владелец</th>}
              {fields.map(({ key, label }) => <th scope="col" key={key}>{label}, %</th>)}
              {canEdit && <th scope="col">Действия</th>}
            </tr></thead>
            <tbody>{entries.map(entry => (
              <tr key={entry.id}>
                <td>{entry.id}</td><th scope="row">{entry.name}</th>
                {showOwner && <td>{entry.owner ?? '—'}</td>}
                {fields.map(({ key, label }) => <td key={key}>
                  <CatalogNumber value={entry.composition?.[key]} label={`${entry.name}, ${label}`} active={active}
                    openNumber={openNumber} setOpenNumber={setOpenNumber} />
                </td>)}
                {canEdit && <td><div className="aglo-actions">
                  <button type="button" disabled={locked || writing || !!editor} onClick={() => start({ entry })}
                    aria-label={`Изменить «${entry.name}»`}>Изменить</button>
                  <button type="button" className="aglo-delete" disabled={locked || writing || !!editor} onClick={() => start({ entry, delete: true })}
                    aria-label={`Удалить «${entry.name}»`}>Удалить</button>
                </div></td>}
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : <p>Справочник пока пуст.</p>)}

      <dialog ref={dialog} className="records-dialog catalog-dialog" aria-labelledby={`${id}-title`}
        onCancel={event => {
          event.preventDefault();
          if (!writeLock.current) closeEditor();
        }}>
        <h2 id={`${id}-title`}>{formHeading}</h2>
        <p>{title}{editor?.entry && ` · «${editor.entry.name}» · № ${editor.entry.id}`}</p>
        <form onSubmit={apply} aria-busy={writing}>
          {editor?.delete ? <p>Удалить запись из справочника?</p> : <>
            <label>
              <span id={`${id}-name-label`}>Название</span>
              <input value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })}
                disabled={writing} autoFocus aria-invalid={errors.name ? true : undefined}
                aria-labelledby={`${id}-name-label`}
                aria-describedby={errors.name ? `${id}-name` : undefined} />
              {errors.name && <span className="error" id={`${id}-name`}>{errors.name}</span>}
            </label>
            {fields.length > 0 && <fieldset className="catalog-composition">
              <legend>Химический состав, %</legend>
              <div className="aglo-field-grid">{fields.map(({ key, label }) => (
                <label key={key}>
                  <span id={`${id}-${key}-label`}>{label}</span>
                  <input type="text" inputMode="decimal" value={draft.composition[key]} disabled={writing}
                    onChange={event => setDraft({ ...draft, composition: { ...draft.composition, [key]: event.target.value } })}
                    aria-labelledby={`${id}-${key}-label`}
                    aria-invalid={errors[key] ? true : undefined} aria-describedby={errors[key] ? `${id}-${key}` : undefined} />
                  {errors[key] && <span className="error" id={`${id}-${key}`}>{errors[key]}</span>}
                </label>
              ))}</div>
            </fieldset>}
          </>}
          {actionError && <p className="error" role="alert">{actionError}</p>}
          <div className="aglo-actions">
            <button type="button" disabled={writing} onClick={closeEditor}>Отмена</button>
            <button className={editor?.delete ? 'aglo-delete' : 'primary'} disabled={writing || locked}>
              {writing ? 'Запись…' : editor?.delete ? 'Удалить запись' : 'Сохранить'}
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}

export function CatalogWorkspace({ api, user, section, active, signingOut, syncUser, materialsRevision,
  onMaterialChange, onFurnaceChange, onOpenGuide }: Props) {
  const [furnacesOpen, setFurnacesOpen] = useState(false);
  const [agloOpen, setAgloOpen] = useState(false);
  const catalogApi = useMemo(() => createCatalogApi(api, syncUser), [api, syncUser]);
  const actions = useMemo(() => {
    function furnace(row: { bfId: number; bfName: string }): Entry<never> {
      return { id: row.bfId, name: row.bfName };
    }

    function material({ componentId, componentName, userId, ...composition }: Composition & {
      componentId: number; componentName: string; userId: number;
    }): Entry<keyof Composition> {
      return { id: componentId, name: componentName, owner: userId, composition };
    }

    function charge({ id, name, ...composition }: ChargeComponent): Entry<keyof ChargeComposition> {
      return { id, name, composition };
    }

    return {
      furnaces: {
        load: async () => (await catalogApi.furnaces()).map(furnace),
        save: async (entry: Entry<never> | undefined, name: string) => {
          const row = entry ? await catalogApi.updateFurnace(entry.id, name) : await catalogApi.addFurnace(name);
          return row && furnace(row);
        },
        remove: catalogApi.deleteFurnace
      },
      materials: {
        load: async () => (await catalogApi.materials()).map(material),
        save: async (entry: Entry<keyof Composition> | undefined, name: string, composition: Composition) => {
          const input = { componentName: name, userId: entry?.owner ?? user.userId, ...composition };
          const row = entry ? await catalogApi.updateMaterial(entry.id, input) : await catalogApi.addMaterial(input);
          return row && material(row);
        },
        remove: catalogApi.deleteMaterial
      },
      chargeComponents: {
        load: async () => (await catalogApi.chargeComponents()).map(charge),
        save: async (entry: Entry<keyof ChargeComposition> | undefined, name: string, composition: ChargeComposition) => {
          const input = { name, ...composition };
          const row = entry ? await catalogApi.updateChargeComponent(entry.id, input) : await catalogApi.addChargeComponent(input);
          return row && charge(row);
        },
        remove: catalogApi.deleteChargeComponent
      }
    };
  }, [catalogApi, user.userId]);

  return (
    <main className="catalog-layout">
      <div className="card">
        {section === 'aglo-guide' ? <>
          <h1>Справочник аглошихты</h1>
          <p>Материалы этого справочника доступны для выбора в расчёте шлакового режима.</p>
          <CatalogEntries title="Материалы шлакового режима" fields={materialFields} showOwner addLabel="Добавить материал"
            active={active} locked={signingOut}
            canEdit revision={materialsRevision} onChange={onMaterialChange} {...actions.materials} />
        </> : <>
          <h1>Справочники</h1>
          <details className="catalog-group" onToggle={event => setFurnacesOpen(event.currentTarget.open)}>
            <summary>Шлаковый режим</summary>
            <h2>Доменные печи</h2>
            <CatalogEntries title="Доменные печи" fields={[]} addLabel="Добавить печь" active={active && furnacesOpen}
              readOnlyMessage="Добавлять, изменять и удалять печи может администратор."
              locked={signingOut} canEdit={user.admin} revision={0} onChange={onFurnaceChange} {...actions.furnaces} />
          </details>
          <details className="catalog-group" onToggle={event => setAgloOpen(event.currentTarget.open)}>
            <summary>Аглошихта</summary>
            <h2>Шихтовые компоненты</h2>
            <CatalogEntries title="Шихтовые компоненты" fields={chargeFields} addLabel="Добавить компонент"
              readOnlyMessage="Изменять справочник шихтовых компонентов может администратор."
              active={active && agloOpen} locked={signingOut} canEdit={user.admin} revision={0}
              {...actions.chargeComponents} />
            <p>Итоговый химсостав агломерата сохраняется в общем справочнике материалов.</p>
            <a className="link-button" href="/?section=aglo-guide" onClick={onOpenGuide}>Открыть справочник аглошихты</a>
          </details>
        </>}
      </div>
    </main>
  );
}
