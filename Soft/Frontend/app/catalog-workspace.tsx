import { useCallback, useEffect, useId, useMemo, useRef, useState,
  type MouseEvent, type SubmitEvent } from 'react';
import { chargeCompositionFields, type ChargeComposition } from '../lib/aglo-input';
import { CatalogResponseError, createCatalogApi, materialComposition, materialKeys,
  type ChargeComponent, type Composition } from '../lib/catalog-api';
import { workspaceRequestError } from '../lib/request-error';
import type { SessionIdentity, WorkspaceApi } from '../lib/workspace-api';
import { CatalogNumber, type NumberPopup } from './catalog-number';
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

type Entry<Key extends string> = { id: number; name: string; owner?: number; composition?: Record<Key, number | null> };
type Editor<Key extends string> = { entry?: Entry<Key>; delete?: boolean };
type Draft<Key extends string> = { name: string; composition: Record<Key, string> };
type Errors<Key extends string> = Partial<Record<'name' | Key, string>>;
type Column<Key extends string> = { key: Key; label: string };
type CompositionInput<Key extends string, Optional extends Key> =
  Record<Exclude<Key, Optional>, number> & Partial<Record<Optional, number>>;

type EntriesProps<Key extends string, Optional extends Key> = {
  title: string;
  addLabel: string;
  fields: readonly Column<Key>[];
  optionalField?: Optional;
  showOwner?: boolean;
  readOnlyMessage?: string;
  active: boolean;
  locked: boolean;
  canEdit: boolean;
  revision: number;
  load: () => Promise<Entry<Key>[]>;
  save: (entry: Entry<Key> | undefined, name: string, composition: CompositionInput<Key, NoInfer<Optional>>) => Promise<Entry<Key> | null>;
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

function CatalogEntries<Key extends string, Optional extends Key = never>({ title, addLabel, fields, optionalField, showOwner,
  readOnlyMessage, active, locked, canEdit, revision, load, save, remove, onChange }: EntriesProps<Key, Optional>) {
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
    const composition: Partial<Record<Key, number>> = {};
    if (!editor.delete) {
      for (const { key } of fields) {
        const value = draft.composition[key].trim().replace(',', '.');
        if (key === optionalField && !value) continue;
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
        const saved = await save(editor.entry, name, composition as CompositionInput<Key, Optional>);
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
              {optionalField && <p>Если содержание FeO неизвестно, оставьте поле пустым. При редактировании пустое поле сохраняет прежнее значение.</p>}
              <div className="aglo-field-grid">{fields.map(({ key, label }) => (
                <label key={key}>
                  <span id={`${id}-${key}-label`}>{label}</span>
                  <input type="text" inputMode="decimal" value={draft.composition[key]} disabled={writing}
                    placeholder={key === optionalField ? 'нет данных' : undefined}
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
        save: async (entry: Entry<keyof Composition> | undefined, name: string,
          composition: CompositionInput<keyof Composition, 'feOContent'>) => {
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
          <CatalogEntries title="Материалы шлакового режима" fields={materialFields} optionalField="feOContent" showOwner addLabel="Добавить материал"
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
