import { useEffect, useId, useRef, useState, type ReactNode, type Ref } from 'react';
import { applyChargeComponent, chargeFields, cokeAshFields, cokeFields, fluxFields, fluxTypes, parameterFields,
  type AgloDraft, type AgloInputErrors } from '../lib/aglo-input';
import { agloComponentColumns, agloTotals, type AgloResult } from '../lib/aglo-api';
import type { ChargeComponent } from '../lib/catalog-api';
import { workspaceRequestError } from '../lib/request-error';

export type AgloTab = 'input' | 'results';

export function AgloTabs({ selected, select, input, results, resultsTab }: {
  selected: AgloTab;
  select: (tab: AgloTab) => void;
  input: ReactNode;
  results: ReactNode;
  resultsTab?: Ref<HTMLButtonElement>;
}) {
  const id = useId();
  const tabs = [
    { key: 'input', label: 'Ввод', panel: input },
    { key: 'results', label: 'Результаты', panel: results },
  ] as const;

  return <>
    <div className="aglo-tabs" role="tablist" aria-label="Данные расчёта">
      {tabs.map(({ key, label }) => <button key={key} id={`${id}-${key}-tab`} type="button" role="tab"
        ref={key === 'results' ? resultsTab : undefined} aria-selected={selected === key}
        aria-controls={`${id}-${key}`} tabIndex={selected === key ? 0 : -1} onClick={() => select(key)}
        onKeyDown={event => {
          const next = event.key === 'Home' ? 'input' : event.key === 'End' ? 'results'
            : event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? (key === 'input' ? 'results' : 'input') : null;
          if (next === null) return;
          event.preventDefault();
          select(next);
          document.getElementById(`${id}-${next}-tab`)?.focus();
        }}>{label}</button>)}
    </div>
    {tabs.map(({ key, panel }) => <div key={key} id={`${id}-${key}`} role="tabpanel"
      aria-labelledby={`${id}-${key}-tab`} tabIndex={0} hidden={selected !== key}>{panel}</div>)}
  </>;
}

type FieldProps = {
  label: string;
  value: string;
  change?: (value: string) => void;
  numeric?: boolean;
  error?: string;
};

function AgloField({ label, value, change, numeric, error }: FieldProps) {
  const errorId = useId();
  if (!change) {
    return <div className="aglo-read-field"><dt>{label}</dt><dd>{value || '—'}</dd></div>;
  }
  return (
    <label>
      <span id={`${errorId}-label`}>{label}</span>
      <input type="text" inputMode={numeric ? 'decimal' : undefined} value={value}
        onChange={event => change(event.target.value)} aria-invalid={error ? true : undefined}
        aria-labelledby={`${errorId}-label`}
        aria-describedby={error ? errorId : undefined} />
      {error && <span className="error" id={errorId}>{error}</span>}
    </label>
  );
}

type FieldsProps<Key extends string> = {
  fields: readonly { key: Key; label: string }[];
  values: Record<Key, string>;
  prefix: string;
  errors?: AgloInputErrors;
  change?: (key: Key, value: string) => void;
};

function NumericFields<Key extends string>({ fields, values, prefix, errors, change }: FieldsProps<Key>) {
  return fields.map(({ key, label }) => (
    <AgloField key={key} numeric label={label} value={values[key]} error={errors?.[`${prefix}-${key}`]}
      change={change && (value => change(key, value))} />
  ));
}

type AgloFieldsProps = {
  draft: AgloDraft;
  errors?: AgloInputErrors;
  change?: (value: AgloDraft) => void;
  addRow?: () => void;
  chargeCatalog?: { active: boolean; load: () => Promise<ChargeComponent[]> };
};

function AgloChargePicker({ active, load, onSelect }: NonNullable<AgloFieldsProps['chargeCatalog']> & {
  onSelect: (component: ChargeComponent) => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef(0);
  const [components, setComponents] = useState<ChargeComponent[] | null>(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState('');
  const component = components?.find(item => String(item.id) === selected);

  useEffect(() => {
    if (!active) dialog.current?.close();
    return () => { request.current++; };
  }, [active]);

  async function read() {
    const current = ++request.current;
    setComponents(null);
    setError('');
    setSelected('');
    try {
      const entries = await load();
      if (current === request.current) setComponents(entries);
    } catch (error) {
      if (current === request.current) setError(workspaceRequestError(error));
    }
  }

  function close() {
    request.current++;
    dialog.current?.close();
  }

  return <>
    <button type="button" disabled={!active} onClick={() => {
      dialog.current?.showModal();
      void read();
    }}>Выбрать из справочника</button>
    <dialog className="records-dialog aglo-action-dialog" ref={dialog} aria-labelledby={id} onCancel={event => {
      event.preventDefault();
      close();
    }}>
      <h2 id={id}>Шихтовый компонент из справочника</h2>
      {!components && !error && <p role="status">Загрузка компонентов…</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {components?.length === 0 && <p>Справочник пока пуст.</p>}
      {!!components?.length && <label>Шихтовый компонент
        <select value={selected} onChange={event => setSelected(event.target.value)}>
          <option value="">Выберите компонент</option>
          {components.map(item => <option key={item.id} value={item.id}>{item.name} · № {item.id}</option>)}
        </select>
      </label>}
      <div className="aglo-actions">
        <button type="button" onClick={close}>Отмена</button>
        {error && <button type="button" onClick={() => void read()}>Повторить</button>}
        <button type="button" className="primary" disabled={!component} onClick={() => {
          if (!component) return;
          onSelect(component);
          close();
        }}>Подставить компонент</button>
      </div>
    </dialog>
  </>;
}

export function AgloFields({ draft, errors, change, addRow, chargeCatalog }: AgloFieldsProps) {
  const Grid = change ? 'div' : 'dl';
  return (
    <div className="aglo-fields">
      <fieldset>
        <legend>Параметры агломерата</legend>
        <Grid className="aglo-field-grid">
          <NumericFields fields={parameterFields} values={draft.aglomParameters} prefix="parameters" errors={errors}
            change={change && ((key, value) => change({ ...draft, aglomParameters: { ...draft.aglomParameters, [key]: value } }))} />
          {change ? (
            <label>
              Тип флюса
              <select value={draft.aglomParameters.fluxType} onChange={event => change({
                ...draft, aglomParameters: { ...draft.aglomParameters, fluxType: event.target.value as keyof typeof fluxTypes }
              })}>
                {Object.entries(fluxTypes).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
              </select>
            </label>
          ) : <AgloField label="Тип флюса" value={fluxTypes[draft.aglomParameters.fluxType]} />}
        </Grid>
      </fieldset>
      <fieldset>
        <legend>Компоненты шихты</legend>
        {errors?.charge && <p className="error" role="alert">{errors.charge}</p>}
        {draft.chargeComponents.map((component, index) => {
          function replaceRow(replacement: typeof component) {
            change?.({ ...draft, chargeComponents: draft.chargeComponents.map(row =>
              row.rowId === component.rowId ? replacement : row) });
          }

          function updateRow(key: keyof typeof component, value: string) {
            replaceRow({ ...component, [key]: value });
          }

          return (
            <fieldset className="aglo-charge" key={component.rowId}>
              <legend>Компонент {index + 1}</legend>
              <Grid className="aglo-field-grid">
                <div className="aglo-charge-name">
                  <AgloField label="Название" value={component.name} error={errors?.[`charge-${component.rowId}-name`]}
                    change={change && (value => updateRow('name', value))} />
                </div>
                <NumericFields fields={chargeFields} values={component} prefix={`charge-${component.rowId}`} errors={errors}
                  change={change && updateRow} />
              </Grid>
              {change && <div className="aglo-actions">
                {chargeCatalog && <AgloChargePicker {...chargeCatalog}
                  onSelect={selected => replaceRow(applyChargeComponent(component, selected))} />}
                <button type="button" disabled={draft.chargeComponents.length === 1}
                  aria-label={`Убрать компонент ${index + 1}`} onClick={() => change({ ...draft,
                    chargeComponents: draft.chargeComponents.filter(row => row.rowId !== component.rowId)
                  })}>Убрать компонент</button>
              </div>}
            </fieldset>
          );
        })}
        {addRow && <button type="button" onClick={addRow}>Добавить компонент</button>}
      </fieldset>
      <fieldset>
        <legend>Коксик</legend>
        <Grid className="aglo-field-grid">
          <NumericFields fields={cokeFields} values={draft.compositionOfCoke} prefix="coke" errors={errors}
            change={change && ((key, value) => change({ ...draft, compositionOfCoke: { ...draft.compositionOfCoke, [key]: value } }))} />
        </Grid>
      </fieldset>
      <fieldset>
        <legend>Зола коксика</legend>
        <Grid className="aglo-field-grid">
          <NumericFields fields={cokeAshFields} values={draft.compositionOfCokeAsh} prefix="ash" errors={errors}
            change={change && ((key, value) => change({ ...draft, compositionOfCokeAsh: { ...draft.compositionOfCokeAsh, [key]: value } }))} />
        </Grid>
      </fieldset>
      {(['limestone', 'dolomite'] as const).map((flux, index) => (
        <fieldset key={flux}>
          <legend>{index === 0 ? 'Известняк' : 'Доломит'}</legend>
          <Grid className="aglo-field-grid">
            <NumericFields fields={fluxFields} values={draft.fluxAdditions[flux]} prefix={flux} errors={errors}
              change={change && ((key, value) => change({ ...draft, fluxAdditions: {
                ...draft.fluxAdditions, [flux]: { ...draft.fluxAdditions[flux], [key]: value }
              } }))} />
          </Grid>
        </fieldset>
      ))}
    </div>
  );
}

const totalFields = Object.keys(agloTotals) as (keyof typeof agloTotals)[];
const resultColumns = Object.keys(agloComponentColumns) as (keyof typeof agloComponentColumns)[];

export function AgloResults({ result, stale = false, title = 'Результат расчёта' }: {
  result: AgloResult;
  stale?: boolean;
  title?: string;
}) {
  return (
    <section className="aglo-results">
      <h2>{title}</h2>
      <p role="status" className={stale ? 'aglo-stale' : undefined}>
        {stale ? 'Результат устарел. Пересчитайте после изменения ввода.' : result.message}
      </p>
      <dl className="aglo-field-grid">
        {totalFields.map(key => <AgloField key={key} label={agloTotals[key]} value={String(result[key])} />)}
      </dl>
      <div className="table-scroll" role="region" aria-label="Таблица результата аглошихты" tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Компонент</th>{resultColumns.map(key => (
            <th scope="col" key={key}>{agloComponentColumns[key]}</th>
          ))}</tr></thead>
          <tbody>
            {result.components.map((component, index) => (
              <tr key={index} className={component.componentName === 'Итог' ? 'aglo-total-row' : undefined}>
                <th scope="row">{component.componentName}</th>
                {resultColumns.map(key => <td key={key}>{component[key]}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
