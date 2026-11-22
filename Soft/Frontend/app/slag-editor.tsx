import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { readSlagMaterials } from '../lib/slag-api';
import { fieldValue, isNewSlagTab, isProject, operationError, type NewSlagTab, type SlagTab } from '../lib/slag-draft';
import { baselineGroups, fieldDefinition, materialGroups } from '../lib/slag-fields';
import { chemistry, type ComponentGuide } from '../lib/slag-types';
import type { Furnace, WorkspaceApi } from '../lib/workspace-api';

type EditorProps = {
  tab: SlagTab;
  furnaces: Furnace[] | null;
  api: WorkspaceApi;
  active?: boolean;
  syncUser: () => void;
  onEdit: (path: string, value: string, kind: 'number' | 'text' | 'metadata') => void;
  onMetadata: (field: 'bfId' | 'calcDate', value: string) => void;
  onMaterial: (group: 'ironOreMaterials' | 'fluxes', index?: number, guide?: ComponentGuide) => void;
};

function Section({ title, children, initiallyOpen, hasErrors }: {
  title: string; children: ReactNode; initiallyOpen?: boolean; hasErrors?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen ?? false);

  return (
    <details className="slag-section" open={open || hasErrors} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>{title}</summary>
      <div className="slag-section-body">{children}</div>
    </details>
  );
}

type FieldProps = {
  path: string;
  kind?: 'number' | 'text' | 'metadata';
  tab: SlagTab;
  readOnly?: boolean;
  onEdit: EditorProps['onEdit'];
};

function EditorField({ path, kind = 'number', tab, readOnly, onEdit }: FieldProps) {
  const id = useId();
  const { label, unit, description } = fieldDefinition(path) ?? { label: path };
  const value = path === 'variantName' ? tab.title : fieldValue(tab.draftSnapshot, path);
  const issue = tab.invalidFields[path] ?? tab.issues.find(item => item.path === path)?.message;
  const attrs = {
    id, name: path, readOnly, 'aria-labelledby': id + '-label', 'aria-invalid': issue ? true : undefined,
    'aria-describedby': [unit && id + '-unit', issue && id + '-issue', description && id + '-desc'].filter(Boolean).join(' ') || undefined
  };

  return (
    <label className="slag-field">
      <span id={id + '-label'}>{label}</span>
      {unit && <small id={id + '-unit'}>{unit}</small>}
      {path === 'userComment'
        ? <textarea {...attrs} value={value ?? ''} onChange={event => onEdit(path, event.target.value, kind)} />
        : <input {...attrs} type="text" value={tab.texts[path] ?? value ?? ''}
          inputMode={kind === 'number' ? 'decimal' : undefined} placeholder={kind === 'number' ? 'нет данных' : undefined}
          onChange={event => onEdit(path, event.target.value, kind)} />}
      {issue && <span id={id + '-issue'} className="error">{issue}</span>}
      {description && <small id={id + '-desc'}>{description}</small>}
    </label>
  );
}

function NewVariantMetadata({ tab, furnaces, onMetadata }: {
  tab: NewSlagTab; furnaces: Furnace[] | null; onMetadata: EditorProps['onMetadata'];
}) {
  const id = useId();
  const furnaceIssue = tab.issues.find(issue => issue.path === 'bfId')?.message;
  const dateIssue = tab.issues.find(issue => issue.path === 'calcDate')?.message;
  const saving = tab.pending === 'save';
  return <>
    <label className="slag-field"><span id={`${id}-bf-label`}>Доменная печь</span>
      <select name="bfId" disabled={!furnaces || saving} value={tab.draft.bfId ?? ''}
        aria-labelledby={`${id}-bf-label`} aria-invalid={furnaceIssue ? true : undefined} aria-describedby={furnaceIssue ? `${id}-bf` : undefined}
        onChange={event => onMetadata('bfId', event.target.value)}>
        <option value="">Выберите печь</option>
        {furnaces?.map(furnace => <option key={furnace.bfId} value={furnace.bfId}>{furnace.bfName}</option>)}
      </select>
      {furnaceIssue && <span className="error" id={`${id}-bf`}>{furnaceIssue}</span>}
    </label>
    <label className="slag-field"><span id={`${id}-date-label`}>Дата расчёта, UTC</span>
      <input name="calcDate" type="date" min="0001-01-01" max="9999-12-31" value={tab.draft.date} disabled={saving}
        aria-labelledby={`${id}-date-label`} aria-invalid={dateIssue ? true : undefined} aria-describedby={dateIssue ? `${id}-date` : undefined}
        onChange={event => onMetadata('calcDate', event.target.value)} />
      {dateIssue && <span className="error" id={`${id}-date`}>{dateIssue}</span>}
    </label>
  </>;
}

function MaterialPicker({ api, active, syncUser, onSelect }: { api: WorkspaceApi; active?: boolean; syncUser: () => void; onSelect: (guide: ComponentGuide) => void }) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const sequence = useRef(0);
  const [materials, setMaterials] = useState<ComponentGuide[] | null>(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState('');

  useEffect(() => {
    if (active === false && dialog.current?.open) dialog.current.close();
  }, [active]);

  async function show() {
    dialog.current?.showModal();
    const current = ++sequence.current;
    setMaterials(null);
    setSelected('');
    setError('');
    try {
      const result = await readSlagMaterials(api);
      if (current === sequence.current) setMaterials(result);
    } catch (error) {
      if (current === sequence.current) setError(operationError(error));
    } finally {
      syncUser();
    }
  }

  function add() {
    const guide = materials?.find(item => String(item.componentId) === selected);
    if (!guide) return;
    onSelect(guide);
    dialog.current?.close();
  }

  return (
    <>
      <button type="button" onClick={show}>Выбрать из справочника</button>
      <dialog className="records-dialog slag-dialog" ref={dialog} aria-labelledby={id} onClose={() => { sequence.current++; }}>
        <h2 id={id}>Железорудный материал из справочника</h2>
        {!materials && !error && <p role="status">Загрузка материалов…</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {materials?.length === 0 && <p>В справочнике пока нет доступных материалов.</p>}
        {!!materials?.length && (
          <label>Материал
            <select value={selected} onChange={event => setSelected(event.target.value)}>
              <option value="">Выберите материал</option>
              {materials.map(item => <option key={item.componentId} value={item.componentId}>{item.componentName} · ID {item.componentId} · владелец {item.userId}</option>)}
            </select>
          </label>
        )}
        <div className="slag-toolbar">
          <button className="primary" type="button" onClick={add} disabled={selected === ''}>Добавить материал</button>
          <form method="dialog"><button>Отмена</button></form>
        </div>
      </dialog>
    </>
  );
}

export function SlagEditor({ tab, furnaces, api, active, syncUser, onEdit, onMetadata, onMaterial }: EditorProps) {
  const { draftSnapshot, serverVariant } = tab;
  const readOnly = !!serverVariant?.isImport || isProject(draftSnapshot);
  const pathsWithIssues = [...Object.keys(tab.invalidFields), ...tab.issues.map(issue => issue.path ?? '')];
  const hasIssues = (prefix: string) => pathsWithIssues.some(path => path === prefix || path.startsWith(prefix + '.'));
  const group = (prefix: string, keys: readonly string[]) => (
    <div className="slag-fields">
      {keys.map(key => <EditorField key={key} path={`${prefix}.${key}`} tab={tab} readOnly={readOnly} onEdit={onEdit} />)}
    </div>
  );

  return (
    <div className="slag-editor">
      <div className="slag-fields slag-name">
        <EditorField path="variantName" kind="metadata" tab={tab} readOnly={serverVariant?.isImport} onEdit={onEdit} />
        <EditorField path="baseline.name" kind="text" tab={tab} readOnly={readOnly} onEdit={onEdit} />
        {isNewSlagTab(tab) && <NewVariantMetadata tab={tab} furnaces={furnaces} onMetadata={onMetadata} />}
      </div>
      <p className="slag-note">Пустое поле означает отсутствие данных. 0 означает известное нулевое значение.</p>
      <Section title="Основные показатели" initiallyOpen hasErrors={baselineGroups.baseline.some(key => hasIssues('baseline.' + key))}>
        {group('baseline', baselineGroups['baseline'])}
      </Section>
      <Section title="Дутьё и природный газ" hasErrors={hasIssues('baseline.blast')}>
        {group('baseline.blast', baselineGroups['baseline.blast'])}
      </Section>
      <Section title="Колошниковый газ" hasErrors={hasIssues('baseline.topGas')}>
        {group('baseline.topGas', baselineGroups['baseline.topGas'])}
      </Section>
      <Section title="Чугун" hasErrors={hasIssues('baseline.hotMetal')}>
        {group('baseline.hotMetal', baselineGroups['baseline.hotMetal'])}
      </Section>
      <Section title="Конечный шлак · исходный анализ" hasErrors={hasIssues('baseline.slag')}>
        {group('baseline.slag', baselineGroups['baseline.slag'])}
      </Section>
      <Section title="Кокс и его зола" hasErrors={hasIssues('baseline.coke')}>
        {group('baseline.coke', baselineGroups['baseline.coke'])}
        <h3>Химический состав золы</h3>
        {group('baseline.coke.ashComposition', chemistry)}
      </Section>
      {(['ironOreMaterials', 'fluxes'] as const).map(materialGroup => (
        <Section key={materialGroup} title={materialGroups[materialGroup]} initiallyOpen={materialGroup === 'ironOreMaterials'} hasErrors={hasIssues('baseline.' + materialGroup)}>
          {draftSnapshot.baseline[materialGroup].length === 0 && <p className="slag-note">Материалы не заданы.</p>}
          {draftSnapshot.baseline[materialGroup].map((row, index) => {
            const path = `baseline.${materialGroup}.${index}`;
            return (
              <fieldset className="slag-material" key={row.rowId}>
                <legend>{row.name || `Материал ${index + 1}`}</legend>
                <div className="slag-material-main">
                  <EditorField path={path + '.name'} kind="text" tab={tab} readOnly={readOnly} onEdit={onEdit} />
                  {['amount', 'moisturePct', 'reducibility'].map(key => <EditorField key={key} path={`${path}.${key}`} tab={tab} readOnly={readOnly} onEdit={onEdit} />)}
                  {!readOnly && <button className="slag-danger" type="button" onClick={() => onMaterial(materialGroup, index)} aria-label={`Убрать материал ${row.name || index + 1}`}>Убрать</button>}
                </div>
                <div className="slag-material-chemistry">
                  {chemistry.map(key => <EditorField key={key} path={`${path}.composition.${key}`} tab={tab} readOnly={readOnly} onEdit={onEdit} />)}
                </div>
              </fieldset>
            );
          })}
          {!readOnly && <div className="slag-toolbar">
            <button type="button" onClick={() => onMaterial(materialGroup)}>Добавить материал</button>
            {materialGroup === 'ironOreMaterials' && <MaterialPicker api={api} active={active} syncUser={syncUser} onSelect={guide => onMaterial(materialGroup, undefined, guide)} />}
          </div>}
        </Section>
      ))}
      <Section title="Комментарий">
        <EditorField path="userComment" kind="metadata" tab={tab} readOnly={serverVariant?.isImport} onEdit={onEdit} />
      </Section>
    </div>
  );
}
