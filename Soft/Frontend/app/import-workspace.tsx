'use client';

import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type SubmitEvent, type SyntheticEvent } from 'react';
import { numberInput, unitLabel } from '../../AglomSlagServer/wwwroot/state.js';
import { importDiagnostics, importForm, readImportReceipt, type ImportCorrection, type ImportDiagnostic, type ImportReceipt, type ImportRequest } from '../lib/import-api';
import {
  correctionTargets, fieldValue, issueTargets, physicalValue, readSpecification, sourceAddress, sourceFor,
  type CorrectionTarget, type ImportSpecification, type Issue, type MonthPreview, type Report,
} from '../lib/import-preview';
import { readReportFile, validateMonth } from '../lib/import-validation';
import { requestError } from '../lib/request-error';
import './import-workspace.css';

type Props = {
  request: ImportRequest;
  furnaces: readonly { bfId: number; bfName: string }[];
  disabled?: boolean;
  onCancel: () => void;
  onImported: (receipt: ImportReceipt) => void;
  onOpenVariants?: (ids: number[]) => void;
};
type LoadedFile = Awaited<ReturnType<typeof readReportFile>> & { file: File; spec: ImportSpecification };
type DraftField = {
  target: CorrectionTarget; required: boolean; value: string; initialValue: string; reason: string; initialReason: string;
};
type Edit = { period: string; needsSource: boolean; fields: DraftField[] };
type Failure = { message: string; details: ImportDiagnostic[] };
type Pending = 'read' | 'send' | null;

const formatNumber = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 17, useGrouping: false });
const showNumber = (value: number | null) => value === null ? '—' : formatNumber.format(value);
const issueCount = (issues: Issue[]) => issues.filter(issue => issue.severity === 'Blocking').length;
const groupLabel = (target: CorrectionTarget) => [target.material, target.label].filter(Boolean).join(' · ');
const matches = (correction: ImportCorrection, target: CorrectionTarget) => correction.field === target.field && correction.rowId === target.rowId;
const sourceIssues = new Set(['MissingProvenance', 'MissingFormulaCache', 'ExcelCellError', 'InvalidNumericCell']);
const templates = {
  xlsx: '/import-templates/monthly-control.xlsx',
  json: '/import-templates/monthly-2008-01.json',
};

function RequiredMark() {
  return <span className="import-required" aria-hidden="true"> *</span>;
}

function ValuesTable({ report, spec, targets, original, corrections }: {
  report: Report; spec: ImportSpecification; targets: CorrectionTarget[]; original: Report; corrections: ImportCorrection[];
}) {
  return (
    <div className="table-scroll">
      <table className="import-values">
        <thead><tr><th>Показатель</th><th>Значение</th><th>Единица</th><th>Источник</th></tr></thead>
        <tbody>
          {targets.map(target => {
            const edited = corrections.find(correction => matches(correction, target));
            const source = sourceFor(report, target);
            const zinc = target.field === 'Composition.ZnO';
            const derivedSource = zinc ? report.cellSources.find(trace => trace.field === target.path.slice(0, -3) + 'Zn') : undefined;
            const coordinate = sourceAddress(derivedSource?.origin === 'assumption' ? derivedSource : source);
            return (
              <tr key={target.path}>
                <th scope="row">{target.label}</th>
                <td>
                  {showNumber(edited?.value ?? fieldValue(report, target, spec))}
                  {zinc && <div className="import-value-note">Цинк (Zn) · {showNumber(physicalValue(report, target))}</div>}
                </td>
                <td>{unitLabel(target.unit)}</td>
                <td>
                  {coordinate || 'Адрес не указан'}
                  {edited && (
                    <div className="import-value-note">
                      Исправлено пользователем. Исходное значение {showNumber(fieldValue(original, target, spec))}. {edited.reason}
                    </div>
                  )}
                  {(source?.origin === 'assumption' || derivedSource?.origin === 'assumption') && <div className="import-value-note">Расчётное допущение</div>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function PreviewValues({ report, spec, targets, original, corrections }: {
  report: Report; spec: ImportSpecification; targets: CorrectionTarget[]; original: Report; corrections: ImportCorrection[];
}) {
  const [showScalars, setShowScalars] = useState(false);
  const [openMaterials, setOpenMaterials] = useState<string[]>([]);
  const materials = [...report.basePeriod.ironOreMaterials, ...report.basePeriod.fluxes];
  function toggleMaterial(event: SyntheticEvent<HTMLDetailsElement>, rowId: string) {
    const open = event.currentTarget.open;
    setOpenMaterials(current => open ? [...current.filter(id => id !== rowId), rowId] : current.filter(id => id !== rowId));
  }
  return (
    <>
      <details className="import-values-details" onToggle={event => setShowScalars(event.currentTarget.open)}>
        <summary>Показатели периода</summary>
        {showScalars && <ValuesTable {...{ report, spec, original, corrections }} targets={targets.filter(target => !target.rowId)} />}
      </details>
      <div className="import-materials">
        <h4>Материалы</h4>
        {materials.map(material => (
          <details key={material.rowId} className="import-values-details" onToggle={event => toggleMaterial(event, material.rowId)}>
            <summary>{material.name} · {showNumber(material.amount)} кг/т чугуна</summary>
            {openMaterials.includes(material.rowId) && (
              <ValuesTable {...{ report, spec, original, corrections }} targets={targets.filter(target => target.rowId === material.rowId)} />
            )}
          </details>
        ))}
      </div>
    </>
  );
}

function IssueList({ issues, report, targets, onEdit, disabled }: {
  issues: Issue[]; report: Report | null; targets: CorrectionTarget[];
  onEdit: (targets: CorrectionTarget[], issue: Issue) => void; disabled: boolean;
}) {
  if (!issues.length) return null;
  return (
    <ul className="issue-list import-issues">
      {issues.map((issue, index) => {
        const editable = issue.severity === 'Blocking' && report ? issueTargets(issue, report, targets) : [];
        const material = issue.materialName || targets.find(target => target.rowId === issue.rowId && target.material)?.material;
        return (
          <li key={index}>
            <strong>{issue.severity === 'Blocking' ? 'Блокировка' : 'Предупреждение'}</strong>
            {material && <span> · {material}</span>}
            <div>{issue.message}</div>
            {issue.source && <div className="import-source">{issue.source}</div>}
            {editable.length > 0 && (
              <>
                <div className="import-source">{editable.map(target => target.label).join(', ')}</div>
                <button type="button" disabled={disabled} onClick={() => onEdit(editable, issue)}>
                  {editable.length === 1 ? `Исправить «${editable[0].label}»` : 'Исправить поля'}
                </button>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function ImportWorkspace({ request, furnaces, disabled = false, onCancel, onImported, onOpenVariants }: Props) {
  const [loaded, setLoaded] = useState<LoadedFile | null>(null);
  const [readingName, setReadingName] = useState('');
  const [pending, setPending] = useState<Pending>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [bfId, setBfId] = useState<number | null>(null);
  const [proxy, setProxy] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [corrections, setCorrections] = useState<ImportCorrection[]>([]);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [editError, setEditError] = useState('');
  const [receipt, setReceipt] = useState<ImportReceipt | null>(null);
  const [openPeriods, setOpenPeriods] = useState<string[]>([]);
  const operation = useRef<AbortController | null>(null);
  const sending = useRef(false);
  const editor = useRef<HTMLFormElement>(null);
  const requiredHintId = useId();
  const editHintId = useId();
  const locked = disabled || pending === 'send';

  useEffect(() => () => {
    operation.current?.abort();
    operation.current = null;
  }, []);
  const editFocus = edit ? `${edit.period}:${edit.fields[0]?.target.path}` : '';
  useEffect(() => {
    if (editFocus) editor.current?.querySelector('input')?.focus();
  }, [editFocus]);

  const targets = useMemo(() => loaded ? correctionTargets(loaded.spec) : [], [loaded]);
  const previews = useMemo(() => loaded?.months.map(month => validateMonth(
    month, loaded.spec, corrections.filter(correction => correction.period === month.period), proxy, loaded.format,
  )) ?? [], [loaded, corrections, proxy]);
  const allowed = previews.filter(month => !issueCount(month.issues)).map(month => month.period);
  const periods = allowed.filter(period => selected.includes(period));
  const selectedBlocked = selected.filter(period => !allowed.includes(period));
  const canConfirm = !locked && !pending && bfId !== null && furnaces.some(furnace => furnace.bfId === bfId)
    && periods.length > 0 && !selectedBlocked.length && !edit;

  function invalidate() {
    setConfirmed(false);
    setReceipt(null);
    setFailure(null);
  }

  function beginOperation() {
    operation.current?.abort();
    const current = new AbortController();
    operation.current = current;
    return current;
  }

  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    const current = beginOperation();
    setLoaded(null);
    setSelected([]);
    setCorrections([]);
    setEdit(null);
    setEditError('');
    setOpenPeriods([]);
    invalidate();
    setReadingName(file?.name ?? '');
    setPending(file ? 'read' : null);
    if (!file) return;
    try {
      const spec = readSpecification(await request('/api/imports/specification', { signal: current.signal }));
      if (current.signal.aborted) return;
      const parsed = await readReportFile(file, spec);
      if (current.signal.aborted) return;
      setLoaded({ file, spec, ...parsed });
      if (parsed.months.length === 1) setOpenPeriods([parsed.months[0].period]);
    } catch (error) {
      if (!current.signal.aborted) {
        input.value = '';
        setFailure({ message: requestError(error), details: importDiagnostics(error) });
      }
    } finally {
      if (!current.signal.aborted) setPending(null);
    }
  }

  function startEdit(month: MonthPreview, editTargets: CorrectionTarget[], issue?: Issue) {
    if (!loaded || !month.report) return;
    const original = month.report;
    const spec = loaded.spec;
    let requiredTargets = editTargets;
    if (issue?.code === 'OreRateMismatch') requiredTargets = [];
    if (issue?.code === 'MissingChemicalAnalysis') {
      // A missing individual reading needs a value. Analysis-wide checks allow a choice of readings.
      const missingFields = issue.missingFields?.filter(field => field !== 'IronAnalysis' && field !== 'CompleteAnalysis');
      const namedTargets = issueTargets({ ...issue, missingFields, source: '' }, original, editTargets);
      requiredTargets = editTargets.filter(target => namedTargets.includes(target) || fieldValue(original, target, spec) === null);
    }
    setConfirmed(false);
    setEditError('');
    setEdit({
      period: month.period,
      needsSource: Boolean(issue && sourceIssues.has(issue.code)),
      fields: editTargets.map(target => {
        const previous = corrections.find(correction => correction.period === month.period && matches(correction, target));
        const value = previous?.value ?? fieldValue(original, target, spec);
        const initialValue = value === null ? '' : String(value);
        const initialReason = previous?.reason ?? '';
        const required = requiredTargets.includes(target);
        return { target, required, value: initialValue, initialValue, reason: initialReason, initialReason };
      }),
    });
  }

  function checkEdits(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!loaded || !edit || locked) return;
    try {
      const edited = edit.fields.flatMap(({ target, value, initialValue, reason, initialReason }): ImportCorrection[] => {
        const trimmedReason = reason.trim();
        if (value.trim() === initialValue && trimmedReason === initialReason && !(edit.needsSource && initialValue)) return [];
        const parsed = numberInput(value);
        if (parsed === null || parsed < 0 || target.unit.endsWith('%') && parsed > 100) {
          throw new Error(`${target.label}: ${target.unit.endsWith('%') ? 'введите число от 0 до 100.' : 'введите неотрицательное число.'}`);
        }
        if (trimmedReason && reason.length > loaded.spec.corrections.maxReasonLength) {
          throw new Error(`${target.label}: причина исправления должна содержать не более ${loaded.spec.corrections.maxReasonLength} символов.`);
        }
        return [{
          period: edit.period, field: target.field, ...(target.rowId ? { rowId: target.rowId } : {}), value: parsed,
          ...(trimmedReason ? { reason: trimmedReason } : {}),
        }];
      });
      if (!edited.length) throw new Error('Введите значение хотя бы одного исправления.');
      const next = corrections.filter(correction => correction.period !== edit.period || !edited.some(item =>
        item.field === correction.field && item.rowId === correction.rowId)).concat(edited);
      if (next.filter(item => item.period === edit.period).length > loaded.spec.corrections.maxCount) {
        throw new Error('Превышено допустимое количество исправлений.');
      }
      setCorrections(next);
      setEdit(null);
      setEditError('');
      invalidate();
    } catch (error) {
      setEditError(requestError(error));
    }
  }

  function removeCorrection(correction: ImportCorrection) {
    setCorrections(current => current.filter(item => item !== correction));
    setEdit(null);
    invalidate();
  }

  function setAssumption(value: boolean) {
    if (!value && loaded && periods.length) {
      const newlyBlocked = loaded.months.filter(month => periods.includes(month.period) && issueCount(validateMonth(
        month, loaded.spec, corrections.filter(correction => correction.period === month.period), false, loaded.format,
      ).issues)).map(month => month.period);
      setOpenPeriods(current => [...new Set([...current, ...newlyBlocked])]);
    }
    setProxy(value);
    invalidate();
  }

  async function submit() {
    if (!loaded || bfId === null || !canConfirm || !confirmed || sending.current) return;
    const selectedCorrections = corrections.filter(correction => periods.includes(correction.period));
    if (selectedCorrections.length > loaded.spec.corrections.maxCount
      || new TextEncoder().encode(JSON.stringify(selectedCorrections)).length > 64 * 1024) {
      setFailure({ message: 'Исправления превышают допустимый размер запроса. Импортируйте меньшие наборы периодов.', details: [] });
      setConfirmed(false);
      return;
    }
    const current = beginOperation();
    sending.current = true;
    setPending('send');
    setFailure(null);
    let result: ImportReceipt | null = null;
    try {
      const body = importForm(loaded.file, bfId, periods, proxy, selectedCorrections);
      result = readImportReceipt(await request('/api/imports', { method: 'POST', body, signal: current.signal }));
      if (current.signal.aborted) return;
      setReceipt(result);
    } catch (error) {
      if (!current.signal.aborted) setFailure({ message: requestError(error), details: importDiagnostics(error) });
    } finally {
      sending.current = false;
      if (!current.signal.aborted) {
        setPending(null);
        setConfirmed(false);
      }
    }
    if (result && !current.signal.aborted) onImported(result);
  }

  function cancel() {
    operation.current?.abort();
    onCancel();
  }

  function togglePeriod(event: SyntheticEvent<HTMLDetailsElement>, period: string) {
    const open = event.currentTarget.open;
    setOpenPeriods(current => open ? [...current.filter(value => value !== period), period] : current.filter(value => value !== period));
  }

  return (
    <section className="card import-workspace" aria-labelledby="report-import-title">
      <h2 id="report-import-title">Импорт месячного отчёта</h2>
      <div className="import-toolbar import-templates">
        <a href={templates.xlsx} download>Скачать шаблон XLSX</a>
        <a href={templates.json} download>Скачать шаблон JSON</a>
      </div>
      <p className="muted">Шаблоны содержат заполненные отчёты ДП-1 ММК. Для их импорта примите допущение о составе отсева.</p>
      <p className="muted" id={requiredHintId}>Знаком * отмечены обязательные поля.</p>
      <fieldset disabled={locked} className="import-controls">
        <div className="import-fields">
          <label>
            <span>Исходный файл XLSX или месячный JSON<RequiredMark /></span>
            <input type="file" accept=".xlsx,.json" required aria-describedby={requiredHintId} onChange={chooseFile} />
          </label>
          <label>
            <span>Доменная печь<RequiredMark /></span>
            <select value={bfId ?? ''} required aria-describedby={requiredHintId} onChange={event => {
              setBfId(event.target.value === '' ? null : Number(event.target.value));
              invalidate();
            }}>
              <option value="">Выберите печь</option>
              {furnaces.map(furnace => <option key={furnace.bfId} value={furnace.bfId}>{furnace.bfName}</option>)}
            </select>
          </label>
        </div>
        <label className="import-checkbox import-assumption">
          <input type="checkbox" checked={proxy} onChange={event => setAssumption(event.target.checked)} />
          <span>Принять допущение о средневзвешенном составе отсева агломерата</span>
        </label>
      </fieldset>
      {!loaded && pending !== 'read' && <p className="note">До подтверждения файл остаётся в браузере. Для Excel используются сохранённые результаты формул.</p>}
      {pending === 'read' && <p role="status">Читаем файл «{readingName}»…</p>}
      {loaded && (
        <>
          <p className="note">{loaded.file.name} · {loaded.format === 'xlsx' ? 'XLSX' : 'месячный JSON'} · {loaded.file.size.toLocaleString('ru-RU')} байт</p>
          <div className="toolbar import-toolbar">
            <button type="button" disabled={locked || !allowed.length || periods.length === allowed.length}
              onClick={() => { setSelected([...allowed, ...selectedBlocked]); invalidate(); }}>Выбрать все</button>
            <button type="button" disabled={locked || !selected.length}
              onClick={() => { setSelected([]); invalidate(); }}>Снять выбор</button>
            <span role="status">
              Выбрано {periods.length} из {allowed.length} доступных. Заблокировано {previews.length - allowed.length}.
              {selectedBlocked.length > 0 && ` Среди выбранных заблокировано ${selectedBlocked.length}. Исправьте данные или снимите выбор.`}
            </span>
          </div>
          <ul className="import-periods">
            {previews.map((month, index) => {
              const blocked = issueCount(month.issues);
              const checked = selected.includes(month.period);
              const monthCorrections = corrections.filter(correction => correction.period === month.period);
              const original = loaded.months[index].report;
              return (
                <li key={month.period} className="import-period">
                  <label className="import-checkbox">
                    <input type="checkbox" checked={checked} disabled={locked || (blocked > 0 && !checked)}
                      onChange={event => {
                        setSelected(event.target.checked ? [...selected, month.period] : selected.filter(period => period !== month.period));
                        invalidate();
                      }} />
                    {month.period}
                    <span className={blocked ? 'import-blocked' : 'muted'}>
                      {blocked ? `Блокировки · ${blocked}` : 'Готов к выбору'}
                    </span>
                  </label>
                  <details open={openPeriods.includes(month.period)} onToggle={event => togglePeriod(event, month.period)}>
                    <summary>Предпросмотр {month.period} · замечаний {month.issues.length}</summary>
                    {openPeriods.includes(month.period) && (
                      <div className="import-period-details">
                        <IssueList issues={month.issues} report={month.report} targets={targets}
                          onEdit={(editTargets, issue) => startEdit(month, editTargets, issue)} disabled={locked} />
                        {monthCorrections.length > 0 && (
                          <div>
                            <h4>Исправления</h4>
                            {!checked && <p className="muted">Исправления этого периода будут отправлены после его выбора.</p>}
                            <ul className="import-corrections">
                              {monthCorrections.map(correction => {
                                const target = targets.find(item => matches(correction, item))!;
                                return (
                                  <li key={target.path}>
                                    <span>{groupLabel(target)} · {showNumber(correction.value)} {unitLabel(target.unit)}
                                      {correction.reason && ` · ${correction.reason}`}
                                    </span>
                                    <button type="button" disabled={locked} onClick={() => startEdit(month, [target])}>Изменить</button>
                                    <button type="button" disabled={locked} onClick={() => removeCorrection(correction)}>Удалить исправление</button>
                                  </li>
                                );
                              })}
                            </ul>
                          </div>
                        )}
                        {month.report && original && (
                          <PreviewValues report={month.report} original={original} spec={loaded.spec} targets={targets} corrections={monthCorrections} />
                        )}
                      </div>
                    )}
                  </details>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {loaded && edit && (
        <form ref={editor} className="import-edit" onSubmit={checkEdits} aria-label={`Исправления за ${edit.period}`}>
          <h3>Исправления за {edit.period}</h3>
          <p className="muted" id={editHintId}>Значения со знаком * обязательны для импорта. Причину указывать необязательно.</p>
          {edit.fields.map(({ target, required, value, reason }, index) => {
            const original = loaded.months.find(month => month.period === edit.period)?.report;
            const coordinate = original ? sourceAddress(sourceFor(original, target)) : '';
            const update = (field: 'value' | 'reason', next: string) => setEdit(current => current && ({
              ...current, fields: current.fields.map((item, itemIndex) => itemIndex === index ? { ...item, [field]: next } : item),
            }));
            return (
              <fieldset key={target.path} className="import-edit-field" disabled={locked}>
                <legend>{groupLabel(target)} · {unitLabel(target.unit)}</legend>
                <p className="import-source">{coordinate || 'Адрес исходной ячейки не указан'}</p>
                <label>
                  <span>Значение{required && <RequiredMark />}</span>
                  <input inputMode="decimal" value={value} aria-required={required} aria-describedby={required ? editHintId : undefined}
                    onChange={event => update('value', event.target.value)} />
                </label>
                <label>Причина исправления<input value={reason} maxLength={loaded.spec.corrections.maxReasonLength}
                  onChange={event => update('reason', event.target.value)} /></label>
              </fieldset>
            );
          })}
          {editError && <p className="error" role="alert">{editError}</p>}
          <div className="toolbar import-toolbar">
            <button type="submit" className="primary" disabled={locked}>Проверить исправления</button>
            <button type="button" disabled={locked} onClick={() => setEdit(null)}>Отменить редактирование</button>
          </div>
        </form>
      )}
      {loaded && (
        <label className="import-checkbox import-confirm">
          <input type="checkbox" checked={confirmed && canConfirm} disabled={!canConfirm} required aria-describedby={requiredHintId}
            onChange={event => setConfirmed(event.target.checked)} />
          <span>Подтверждаю выбранные периоды, печь и допущения. Отправить исходный файл и исправления на сервер для проверки и сохранения.<RequiredMark /></span>
        </label>
      )}
      <div className="toolbar import-toolbar">
        {loaded && <button type="button" className="primary" disabled={!canConfirm || !confirmed}
          onClick={submit}>{pending === 'send' ? 'Импортируем…' : 'Импортировать выбранные периоды'}</button>}
        <button type="button" disabled={locked} onClick={cancel}>{receipt ? 'Закрыть импорт' : 'Отмена'}</button>
      </div>
      {failure && (
        <div className="error import-failure" role="alert">
          <strong>{failure.message}</strong>
          {failure.details.length > 0 && (
            <ul className="issue-list">
              {failure.details.map((detail, index) => {
                const month = previews.find(item => item.period === detail.period);
                const issue: Issue = {
                  ...detail, source: detail.source ?? undefined, missingFields: detail.missingFields ?? undefined, severity: 'Blocking',
                };
                const editable = month?.report ? issueTargets(issue, month.report, targets) : [];
                return (
                  <li key={index}>
                    {[detail.period, detail.source, detail.message].filter(Boolean).join(' · ')}
                    {month && editable.length > 0 && <button type="button" disabled={locked} onClick={() => startEdit(month, editable, issue)}>Исправить поля</button>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
      {receipt && (
        <div className="status import-receipt" role="status">
          <h3>Сервер принял набор</h3>
          <p>Пакет {receipt.batchId} · {receipt.source.fileName}</p>
          <ul>
            {receipt.months.map(month => (
              <li key={month.period}>{month.period} · ID {month.variantId} · {month.repeated ? 'Ранее сохранён' : 'Новая запись'}</li>
            ))}
          </ul>
          {onOpenVariants && <button type="button" disabled={locked}
            onClick={() => onOpenVariants(receipt.months.map(month => month.variantId))}>Открыть принятые периоды</button>}
        </div>
      )}
    </section>
  );
}
