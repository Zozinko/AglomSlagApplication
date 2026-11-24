import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { workspaceRequestError } from '../lib/request-error';
import { CatalogNumber, type NumberPopup } from './catalog-number';
import './catalog-picker.css';

type PickerProps<Item> = {
  active?: boolean;
  load: () => Promise<Item[]>;
  title: string;
  empty: string;
  applyLabel: string;
  describe: (item: Item) => { id: number; name: string; owner?: number };
  columns: readonly { key: keyof Item & string; label: string }[];
  onSelect: (item: Item) => void;
};

function matches(name: string, query: string) {
  return name.toLocaleLowerCase('ru-RU').includes(query.trim().toLocaleLowerCase('ru-RU'));
}

export function CatalogPicker<Item>({ active = true, load, title, empty, applyLabel, describe, columns, onSelect }: PickerProps<Item>) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const [list, setList] = useState<{ items?: Item[]; error?: string }>({});
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  const [openNumber, setOpenNumber] = useState<NumberPopup | null>(null);
  const visible = list.items?.map(item => ({ item, ...describe(item) })).filter(row => matches(row.name, query));
  const candidate = visible?.find(row => row.id === selected);

  const close = useCallback(() => {
    request.current++;
    dialog.current?.close();
    setList({});
    setQuery('');
    setSelected(null);
    setOpenNumber(null);
  }, []);

  useEffect(() => {
    if (!active) close();
    return () => { request.current++; };
  }, [active, close]);

  async function read() {
    const current = ++request.current;
    setList({});
    try {
      const items = await load();
      if (!Array.isArray(items)) throw new Error('Сервер вернул неполный ответ.');
      if (current === request.current) setList({ items });
    } catch (error) {
      if (current === request.current) setList({ error: workspaceRequestError(error) });
    }
  }

  return <>
    <button type="button" disabled={!active} onClick={() => {
      dialog.current?.showModal();
      search.current?.focus();
      void read();
    }}>Выбрать из справочника</button>
    <dialog className="records-dialog catalog-picker" ref={dialog} aria-labelledby={id}
      onKeyDown={event => {
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault();
      }} onCancel={event => {
        event.preventDefault();
        close();
      }}>
      <h2 id={id}>{title}</h2>
      <p>При подстановке отсутствующие показатели заполняются нулями.</p>
      <label className="catalog-picker-search">Поиск по названию
        <input ref={search} type="search" value={query} onChange={event => {
          const value = event.target.value;
          setQuery(value);
          if (candidate && !matches(candidate.name, value)) setSelected(null);
        }} />
      </label>
      {!list.items && !list.error && <p role="status">Загрузка справочника…</p>}
      {list.error && <p className="error" role="alert">{list.error}</p>}
      {list.items?.length === 0 && <p role="status">{empty}</p>}
      {!!list.items?.length && visible?.length === 0 && <p role="status">По этому названию ничего не найдено.</p>}
      <div className="catalog-picker-actions">
        <button type="button" onClick={close}>Отмена</button>
        {list.error && <button type="button" onClick={() => {
          search.current?.focus();
          void read();
        }}>Повторить</button>}
        <button type="button" className="primary" disabled={!candidate} onClick={() => {
          if (!candidate) return;
          onSelect(candidate.item);
          close();
        }}>{applyLabel}</button>
      </div>
      {!!visible?.length && <div className="table-scroll" role="region" aria-label="Составы из справочника" tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Название</th>
            {columns.map(column => <th key={column.key} scope="col">{column.label}</th>)}
          </tr></thead>
          <tbody>{visible.map(({ id: rowId, name, owner, item }) => (
            <tr key={rowId} className={selected === rowId ? 'catalog-picker-selected' : undefined}>
              <th scope="row">
                <label className="catalog-picker-option">
                  <input type="radio" name={`${id}-item`} checked={selected === rowId} onChange={() => setSelected(rowId)} />
                  <span>{name}<small>№ {rowId}{owner !== undefined && ` · владелец ${owner}`}</small></span>
                </label>
              </th>
              {columns.map(({ key, label }) => {
                const value = item[key];
                return <td key={key}>{value == null || (typeof value === 'number' && Number.isFinite(value))
                  ? <CatalogNumber value={typeof value === 'number' ? value : null} label={`${name}, ${label}`}
                    active={active} openNumber={openNumber} setOpenNumber={setOpenNumber} />
                  : 'Некорректное значение'}</td>;
              })}
            </tr>
          ))}</tbody>
        </table>
      </div>}
    </dialog>
  </>;
}
