import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { readSlagMaterials } from '../lib/slag-api';
import { fieldValue, isProject, operationError, type SlagTab } from '../lib/slag-draft';
import { baselineGroups, fieldDefinition, limitKeys, materialGroups } from '../lib/slag-fields';
import { chemistry, type ComponentGuide, type Preset } from '../lib/slag-types';
import type { WorkspaceApi } from '../lib/workspace-api';

type EditorProps = {
  tab: SlagTab;
  preset: Preset | null;
  presetError: string;
  api: WorkspaceApi;
  active?: boolean;
  syncUser: () => void;
  onPreset: () => void;
  retryPreset: () => void;
  onEdit: (path: string, value: string, kind: 'number' | 'text' | 'metadata') => void;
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
  preset?: Preset | null;
  readOnly?: boolean;
  onEdit: EditorProps['onEdit'];
};

function EditorField({ path, kind = 'number', tab, preset, readOnly, onEdit }: FieldProps) {
  const id = useId();
  const { label, unit, description } = fieldDefinition(path, tab.draftSnapshot, preset ?? undefined) ?? { label: path };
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

export function SlagEditor({ tab, preset, presetError, api, active, syncUser, onPreset, retryPreset, onEdit, onMaterial }: EditorProps) {
  const { draftSnapshot, serverVariant, previewPreset } = tab;
  const project = isProject(draftSnapshot);
  const readOnly = serverVariant.isImport || project;
  const settings = previewPreset ?? draftSnapshot;
  const settingsTab = previewPreset ? { ...tab, draftSnapshot: { ...draftSnapshot, coefficients: settings.coefficients, limits: settings.limits } } : tab;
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
        <EditorField path="variantName" kind="metadata" tab={tab} readOnly={serverVariant.isImport} onEdit={onEdit} />
        <EditorField path="baseline.name" kind="text" tab={tab} readOnly={readOnly} onEdit={onEdit} />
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
      <Section title="Коэффициенты и диагностические границы" hasErrors={hasIssues('coefficients') || hasIssues('limits')}>
        {preset
          ? <><p className="slag-note">{preset.description} · {preset.modelVersion}</p>
              <button type="button" onClick={onPreset}>Применить эталонные настройки</button></>
          : presetError
            ? <><p className="error">{presetError}</p><button type="button" onClick={retryPreset}>Загрузить настройки снова</button></>
            : <p className="slag-note">Загрузка эталонных настроек…</p>}
        {previewPreset && <p className="slag-note">Эталонные настройки используются для расчёта в этой вкладке.</p>}
        {(['coke', 'productivity'] as const).map(name => (
          <div key={name}>
            <h3>{name === 'coke' ? 'Расход кокса' : 'Производительность'}</h3>
            <div className="slag-fields">
              {settings.coefficients[name].map((item, index) => (
                <EditorField key={item.key} path={`coefficients.${name}.${index}.value`} tab={settingsTab} preset={preset} readOnly={readOnly} onEdit={onEdit} />
              ))}
              {settings.coefficients[name].length === 0 && <p className="slag-note">Коэффициенты не заданы.</p>}
            </div>
          </div>
        ))}
        <h3>Диагностические границы</h3>
        <div className="slag-fields">
          {limitKeys.map(key => <EditorField key={key} path={`limits.${key}`} tab={settingsTab} readOnly={readOnly} onEdit={onEdit} />)}
        </div>
      </Section>
      <Section title="Комментарий">
        <EditorField path="userComment" kind="metadata" tab={tab} readOnly={serverVariant.isImport} onEdit={onEdit} />
      </Section>
    </div>
  );
}
