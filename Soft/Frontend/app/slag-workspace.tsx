import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { loadVariants, variantFilters, type VariantList } from '../lib/variants';
import { requestError, requestErrorCode } from '../lib/request-error';
import type { Furnace, SessionIdentity, Variant, VariantQueryFilters, WorkspaceApi } from '../lib/workspace-api';

const pageSize = 20;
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

type AllRecordsProps = {
  result: VariantList;
  furnaceNames: FurnaceNames;
  onSelect: SelectVariant;
};

function AllRecords({ result, furnaceNames, onSelect }: AllRecordsProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [page, setPage] = useState(1);
  const pageCount = Math.ceil(result.totalCount / pageSize);
  const start = (page - 1) * pageSize;

  function select(variant: Variant) {
    onSelect(variant);
    dialog.current?.close();
  }

  return (
    <>
      <button type="button" className="all-records" onClick={() => dialog.current?.showModal()}>
        Посмотреть всё ({result.totalCount})
      </button>
      <dialog ref={dialog} className="records-dialog" aria-labelledby="records-title">
        <div className="dialog-header">
          <h2 id="records-title">Сохранённые варианты ({result.totalCount})</h2>
          <form method="dialog"><button>Закрыть</button></form>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr><th>Вариант</th><th>Дата расчёта, UTC</th><th>Печь</th><th>Владелец</th><th>Тип</th><th>Родитель</th></tr>
            </thead>
            <tbody>
              {result.items.slice(start, start + pageSize).map(variant => (
                <tr key={variant.variantId}>
                  <td><button type="button" className="link-button" onClick={() => select(variant)}>{variant.variantName}</button></td>
                  <td><time dateTime={variant.calcDate}>{dayFormat.format(new Date(variant.calcDate))}</time></td>
                  <td><FurnaceName bfId={variant.bfId} furnaceNames={furnaceNames} /></td>
                  <td>{variant.userId}</td>
                  <td><RecordType variant={variant} /></td>
                  <td>{variant.parentId ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pageCount > 1 && (
          <nav className="pagination" aria-label="Страницы вариантов">
            <button type="button" onClick={() => setPage(page - 1)} disabled={page === 1}>Назад</button>
            <span role="status">Страница {page} из {pageCount}</span>
            <button type="button" onClick={() => setPage(page + 1)} disabled={page === pageCount}>Далее</button>
          </nav>
        )}
      </dialog>
    </>
  );
}

function VariantSummary({ variant, furnaceNames }: { variant: Variant | null; furnaceNames: FurnaceNames }) {
  if (!variant) {
    return <section className="card empty"><p>Выберите сохранённый вариант в списке слева.</p></section>;
  }

  return (
    <section className="card" aria-labelledby="variant-title">
      <h2 id="variant-title">{variant.variantName}</h2>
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
    </section>
  );
}

type SlagWorkspaceProps = {
  api: WorkspaceApi;
  user: SessionIdentity;
  syncUser: () => void;
  signingOut: boolean;
};

type LoadedList = { query: VariantQueryFilters } & (
  { result: VariantList; error?: never } | { error: string; result?: never }
);

export function SlagWorkspace({ api, user, syncUser, signingOut }: SlagWorkspaceProps) {
  const [query, setQuery] = useState<VariantQueryFilters>({});
  const [loaded, setLoaded] = useState<LoadedList | null>(null);
  const [furnaces, setFurnaces] = useState<Furnace[] | null>(null);
  const [furnaceError, setFurnaceError] = useState('');
  const [furnaceAttempt, setFurnaceAttempt] = useState(0);
  const [selected, setSelected] = useState<Variant | null>(null);

  const list = loaded?.query === query ? loaded : null;
  const result = list?.result;
  const furnaceNames = new Map(furnaces?.map(furnace => [furnace.bfId, furnace.bfName]));

  useEffect(() => {
    let current = true;

    api.furnaces()
      .then(data => { if (current) setFurnaces(data); })
      .catch((error: unknown) => { if (current && requestErrorCode(error) !== 'ACCOUNT_CHANGED') setFurnaceError(requestError(error)); })
      .finally(() => { if (current) syncUser(); });

    return () => { current = false; };
  }, [api, furnaceAttempt, syncUser]);

  useEffect(() => {
    let current = true;

    loadVariants(api, query, () => current)
      .then(result => { if (current && result) setLoaded({ query, result }); })
      .catch((error: unknown) => { if (current && requestErrorCode(error) !== 'ACCOUNT_CHANGED') setLoaded({ query, error: requestError(error) }); })
      .finally(() => { if (current) syncUser(); });

    return () => { current = false; };
  }, [api, query, syncUser]);

  function applyFilters(filters: VariantQueryFilters) {
    setSelected(null);
    setQuery({ ...filters });
  }

  function retryFurnaces() {
    setFurnaceError('');
    setFurnaceAttempt(furnaceAttempt + 1);
  }

  return (
    <main className="layout" inert={signingOut}>
      <aside className="sidebar card" aria-labelledby="recent-title">
        <h2 id="recent-title">Последние сохранённые</h2>
        <VariantFilters furnaces={furnaces} isAdmin={user.admin} onApply={applyFilters} />
        {furnaceError && (
          <div className="list-status">
            <p className="error" role="alert">Не удалось загрузить печи. {furnaceError}</p>
            <button type="button" onClick={retryFurnaces}>Загрузить печи снова</button>
          </div>
        )}
        {!list && <p className="list-status" role="status">Загрузка вариантов…</p>}
        {list?.error && (
          <div className="list-status">
            <p className="error" role="alert">{list.error}</p>
            <button type="button" onClick={() => applyFilters(query)}>Обновить список</button>
          </div>
        )}
        {result?.totalCount === 0 && <p className="list-status" role="status">Доступных записей нет.</p>}
        {result && result.totalCount > 0 && (
          <>
            <RecentRecords items={result.items} selected={selected} furnaceNames={furnaceNames} onSelect={setSelected} />
            <AllRecords result={result} furnaceNames={furnaceNames} onSelect={setSelected} />
          </>
        )}
      </aside>
      <section className="content" aria-labelledby="workspace-title">
        <h1 id="workspace-title">Шлаковый режим</h1>
        {result && result.totalCount > 0 && <VariantSummary variant={selected} furnaceNames={furnaceNames} />}
      </section>
    </main>
  );
}
