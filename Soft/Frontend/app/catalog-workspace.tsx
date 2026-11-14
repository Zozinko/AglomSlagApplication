import { useEffect, useId, useMemo, useRef, useState, type MouseEvent, type SubmitEvent } from 'react';
import { CatalogResponseError, createCatalogApi, materialComposition, materialKeys,
  type Composition, type CompositionDraft } from '../lib/catalog-api';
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

type Entry = { id: number; name: string; owner?: number; composition?: Composition };
type Editor = { entry?: Entry; delete?: boolean };
type Draft = { name: string; composition: CompositionDraft };
type Errors = Partial<Record<'name' | keyof Composition, string>>;

type EntriesProps = {
  title: string;
  material: boolean;
  active: boolean;
  locked: boolean;
  canEdit: boolean;
  revision: number;
  load: () => Promise<Entry[]>;
  save: (entry: Entry | undefined, name: string, composition: Composition) => Promise<Entry | null>;
  remove: (id: number) => Promise<boolean>;
  onChange: () => void;
};

function emptyDraft(entry?: Entry): Draft {
  return {
    name: entry?.name ?? '',
    composition: Object.fromEntries(materialKeys.map(key => [key, entry?.composition ? String(entry.composition[key]) : ''])) as CompositionDraft
  };
}

function CatalogEntries({ title, material, active, locked, canEdit, revision, load, save, remove, onChange }: EntriesProps) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const writeLock = useRef(false);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [listError, setListError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [draft, setDraft] = useState(emptyDraft);
  const [errors, setErrors] = useState<Errors>({});
  const [actionError, setActionError] = useState('');
  const [status, setStatus] = useState('');
  const [writing, setWriting] = useState(false);
  const [editingVisible, setEditingVisible] = useState(false);
  const [uncertainAdd, setUncertainAdd] = useState<Draft | null>(null);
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

  function start(next: Editor) {
    setDraft(emptyDraft(next.entry));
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
    const invalid: Errors = {};
    if (!editor.delete && !name) invalid.name = 'Укажите название.';
    const composition = {} as Composition;
    if (material && !editor.delete) {
      for (const key of materialKeys) {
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
      onChange();
      reload();
      closeEditor();
    } catch (error) {
      if (!editor.entry && (error instanceof TypeError || error instanceof CatalogResponseError)) {
        setUncertainAdd(draft);
        onChange();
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
        onClick={() => start({})}>{material ? 'Добавить материал' : 'Добавить печь'}</button>}
      {!canEdit && <p>Добавлять, изменять и удалять печи может администратор.</p>}
      {entries && (entries.length ? (
        <div className="table-scroll" role="region" aria-label={title} tabIndex={0}>
          <table>
            <thead><tr><th scope="col">ID</th><th scope="col">Название</th>
              {material && <><th scope="col">Владелец</th>{materialKeys.map(key => <th scope="col" key={key}>{materialComposition[key]}, %</th>)}</>}
              {canEdit && <th scope="col">Действия</th>}
            </tr></thead>
            <tbody>{entries.map(entry => (
              <tr key={entry.id}>
                <td>{entry.id}</td><th scope="row">{entry.name}</th>
                {entry.composition && <><td>{entry.owner}</td>{materialKeys.map(key => <td key={key}>{entry.composition?.[key]}</td>)}</>}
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
            {material && <fieldset className="catalog-composition">
              <legend>Химический состав, %</legend>
              <div className="aglo-field-grid">{materialKeys.map(key => (
                <label key={key}>
                  <span id={`${id}-${key}-label`}>{materialComposition[key]}</span>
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
  const catalogApi = useMemo(() => createCatalogApi(api, syncUser), [api, syncUser]);
  const actions = useMemo(() => {
    function furnace(row: { bfId: number; bfName: string }): Entry {
      return { id: row.bfId, name: row.bfName };
    }

    function material({ componentId, componentName, userId, ...composition }: Composition & {
      componentId: number; componentName: string; userId: number;
    }): Entry {
      return { id: componentId, name: componentName, owner: userId, composition };
    }

    return {
      furnaces: {
        load: async () => (await catalogApi.furnaces()).map(furnace),
        save: async (entry: Entry | undefined, name: string) => {
          const row = entry ? await catalogApi.updateFurnace(entry.id, name) : await catalogApi.addFurnace(name);
          return row && furnace(row);
        },
        remove: catalogApi.deleteFurnace
      },
      materials: {
        load: async () => (await catalogApi.materials()).map(material),
        save: async (entry: Entry | undefined, name: string, composition: Composition) => {
          const input = { componentName: name, userId: entry?.owner ?? user.userId, ...composition };
          const row = entry ? await catalogApi.updateMaterial(entry.id, input) : await catalogApi.addMaterial(input);
          return row && material(row);
        },
        remove: catalogApi.deleteMaterial
      }
    };
  }, [catalogApi, user.userId]);

  return (
    <main className="catalog-layout">
      <div className="card">
        {section === 'aglo-guide' ? <>
          <h1>Справочник аглошихты</h1>
          <p>Материалы этого справочника доступны для выбора в расчёте шлакового режима.</p>
          <CatalogEntries title="Материалы шлакового режима" material active={active} locked={signingOut}
            canEdit revision={materialsRevision} onChange={onMaterialChange} {...actions.materials} />
        </> : <>
          <h1>Справочники</h1>
          <details className="catalog-group" onToggle={event => setFurnacesOpen(event.currentTarget.open)}>
            <summary>Шлаковый режим</summary>
            <h2>Доменные печи</h2>
            <CatalogEntries title="Доменные печи" material={false} active={active && furnacesOpen} locked={signingOut}
              canEdit={user.admin} revision={0} onChange={onFurnaceChange} {...actions.furnaces} />
          </details>
          <details className="catalog-group">
            <summary>Аглошихта</summary>
            <p>Итоговый химсостав агломерата сохраняется в общем справочнике материалов.</p>
            <a className="link-button" href="/?section=aglo-guide" onClick={onOpenGuide}>Открыть справочник аглошихты</a>
          </details>
        </>}
      </div>
    </main>
  );
}
