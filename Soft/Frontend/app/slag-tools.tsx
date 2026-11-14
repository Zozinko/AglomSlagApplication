'use client';

import { useEffect, useId, useRef, useState, type ReactNode, type SubmitEvent } from 'react';
import { csv, reportRows, scenarioDocument, xlsx } from '../../AglomSlagServer/wwwroot/export-formats.js';
import { ImportWorkspace } from './import-workspace';
import { SlagOrigin } from './slag-origin';
import { SlagResults } from './slag-results';
import type { SlagActionsContext, SlagRecordsContext } from './slag-workspace';
import { operationError, type SlagTab } from '../lib/slag-draft';
import { displayField } from '../lib/slag-fields';
import { requestErrorCode } from '../lib/request-error';
import {
  archiveInputRows, basePrintRows, exportPair, historyTab, readScenarioFile, readVariantHistory,
  restoreScenarios, variantTree, type ExportKind, type ExportMode, type HistoryEntry,
} from '../lib/slag-tools-data';
import type { VariantQueryFilters, WorkspaceApi } from '../lib/workspace-api';
import './slag-tools.css';

const noop = () => {};

function Modal({ title, visible, onDismiss, children, full = false, locked = false, print = false }: {
  title: string; visible: boolean; onDismiss: () => void; children: ReactNode; full?: boolean; locked?: boolean; print?: boolean;
}) {
  const label = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const restore = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (visible && !element.open) {
      restore.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      element.showModal();
    }
    if (!visible && element.open) {
      element.close();
      restore.current?.focus();
    }
  }, [visible]);
  useEffect(() => {
    const element = dialog.current;
    return () => { if (element?.open) element.close(); };
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby={label}
      className={`records-dialog slag-tools-dialog${full ? ' slag-tools-full' : ''}${print ? ' slag-tools-print' : ''}`}
      onCancel={event => { event.preventDefault(); if (!locked) onDismiss(); }}>
      <div className="slag-tools-heading">
        <h2 id={label}>{title}</h2>
        <button className="slag-tools-close" type="button" onClick={onDismiss} disabled={locked}>Закрыть</button>
      </div>
      {children}
    </dialog>
  );
}

type RecordProps = SlagRecordsContext & { active?: boolean; filters?: VariantQueryFilters };

export function SlagAllRecords({ result, furnaceNames, openVariant, active = true, filters }: RecordProps) {
  const [open, setOpen] = useState(false);
  const rows = open ? variantTree(result.items) : [];
  const filterText = filters && [
    filters.bfId != null && (furnaceNames.get(filters.bfId) ?? `Печь ${filters.bfId}`),
    filters.isImport != null && (filters.isImport ? 'Импортные оригиналы' : 'Ручные записи'),
    filters.dateFrom && `с ${filters.dateFrom.slice(0, 10)}`,
    filters.dateTo && `до ${filters.dateTo.slice(0, 10)}`,
    filters.userId != null && `Владелец ${filters.userId}`,
  ].filter(Boolean).join(' · ');
  return (
    <>
      <button type="button" className="all-records-button" onClick={() => setOpen(true)}>Посмотреть всё ({result.totalCount})</button>
      <Modal title="Все сохранённые записи" full visible={open && active} onDismiss={() => setOpen(false)}>
        {open && <>
          {filterText && <p className="slag-note">{filterText}</p>}
          {rows.length === 0 ? <p>Сохранённых записей по выбранным фильтрам нет.</p> : (
            <ul className="slag-tools-tree" aria-label="Дерево вариантов">
              {rows.map(({ variant, depth, externalParent }) => (
                <li key={variant.variantId} style={{ paddingInlineStart: `min(${Math.min(depth, 12)}rem, ${depth * 2}vw)` }}>
                  <button type="button" className="record" onClick={() => { setOpen(false); openVariant(variant.variantId); }}>
                    <strong>{variant.variantName}</strong>
                    <small>{furnaceNames.get(variant.bfId) ?? `Печь ${variant.bfId}`} · {variant.calcDate.slice(0, 10)}
                      {' · '}ID {variant.variantId} · версия {variant.revision} · владелец {variant.userId}
                      {' · '}{variant.isImport ? 'Импортный оригинал' : 'Ручная запись'}</small>
                    {depth > 0 && <small>Родитель {variant.parentId}</small>}
                    {externalParent != null && <small>Родитель {externalParent} вне текущего списка</small>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>}
      </Modal>
    </>
  );
}

function ReadOnlyRows({ rows, tab }: { rows: unknown[][]; tab?: SlagTab }) {
  return (
    <div className="table-scroll">
      <table>
        <thead><tr>{tab ? <><th>Показатель</th><th>Значение</th><th>Единица</th></>
          : rows[0]?.map((column, index) => <th key={index}>{String(column)}</th>)}</tr></thead>
        <tbody>{(tab ? rows : rows.slice(1)).map((row, index) => {
          const cells = tab ? [displayField(String(row[1]), tab.draftSnapshot), row[2], row[3]] : row;
          return <tr key={index}>{cells.map((value, column) => <td key={column}>{value == null ? '—' : String(value)}</td>)}</tr>;
        })}</tbody>
      </table>
    </div>
  );
}

function HistoryView({ variant, api }: {
  variant: SlagTab['serverVariant']; api: WorkspaceApi;
}) {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [snapshot, setSnapshot] = useState<SlagTab | null>(null);
  const [view, setView] = useState<'input' | 'origin' | 'result'>('input');
  useEffect(() => {
    let current = true;
    readVariantHistory(api, variant.variantId)
      .then(rows => { if (current) setEntries(rows); })
      .catch((error: unknown) => { if (current) setError(operationError(error)); });
    return () => { current = false; };
  }, [api, variant.variantId, attempt]);

  if (snapshot) {
    return (
      <>
        <h3>{snapshot.title} · версия {snapshot.serverVariant.revision}</h3>
        <p className="slag-note">Архивная версия доступна для чтения.</p>
        <div className="toolbar slag-tools-actions">
          <button type="button" onClick={() => setSnapshot(null)}>К списку версий</button>
          <button type="button" aria-pressed={view === 'input'} onClick={() => setView('input')}>Архивный ввод</button>
          <button type="button" aria-pressed={view === 'origin'} onClick={() => setView('origin')}>Происхождение</button>
          <button type="button" aria-pressed={view === 'result'} onClick={() => setView('result')}>Сохранённый результат</button>
        </div>
        {view === 'input' && <ReadOnlyRows tab={snapshot} rows={archiveInputRows(snapshot)} />}
        {view === 'origin' && <SlagOrigin tab={snapshot} api={api} syncUser={noop} />}
        {view === 'result' && (snapshot.calculation
          ? <><p className="slag-note">Версия модели {snapshot.calculation.modelVersion}</p><SlagResults tab={snapshot} /></>
          : <p>В этой версии нет сохранённого результата.</p>)}
      </>
    );
  }

  return (
    <>
      <p className="slag-note">Текущая версия {variant.revision}. Архивные версии содержат ввод и сохранённый на тот момент результат.</p>
      {!entries && !error && <p role="status">Загрузка истории…</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {!entries && error && <button type="button" onClick={() => { setError(''); setAttempt(attempt + 1); }}>Загрузить снова</button>}
      {entries?.length === 0 && <p>Предыдущих версий пока нет.</p>}
      {!!entries?.length && <ul className="slag-tools-tree">
        {entries.map(entry => (
          <li key={entry.revision}>
            <button type="button" className="record" onClick={() => {
              try {
                setSnapshot(historyTab(entry, variant));
                setView('input');
                setError('');
              } catch (error) { setError(operationError(error)); }
            }}>
              <strong>Версия {entry.revision}</strong>
              <small>{entry.changedAt} · {entry.operation === 'deleted' ? 'Удаление' : 'Изменение'}</small>
            </button>
          </li>
        ))}
      </ul>}
    </>
  );
}

function download(data: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type ActionProps = SlagActionsContext & {
  api: WorkspaceApi; active?: boolean; signingOut?: boolean; openVariants?: (ids: number[]) => void;
};
type Panel = 'import' | 'history' | 'export' | 'print' | 'restore' | 'help' | null;
type ExportSelection = { kind: ExportKind; tabs: SlagTab[] };

const labels: Record<ExportKind, string> = {
  csv: 'CSV', xlsx: 'XLSX', json: 'JSON сценария', set: 'JSON всех вкладок', print: 'Печать',
};

export function SlagActions({
  api, activeTab, tabs, furnaces, modelVersion, openVariant, refreshVariants,
  openVariants, active = true, signingOut = false,
}: ActionProps) {
  const [panel, setPanel] = useState<Panel>(null);
  const [history, setHistory] = useState<SlagTab['serverVariant'] | null>(null);
  const [selection, setSelection] = useState<ExportSelection | null>(null);
  const [printRows, setPrintRows] = useState<unknown[][]>([]);
  const [error, setError] = useState('');
  const [file, setFile] = useState<Awaited<ReturnType<typeof readScenarioFile>> | null>(null);
  const [furnace, setFurnace] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [restoreUncertain, setRestoreUncertain] = useState(false);
  const [restoreSuspended, setRestoreSuspended] = useState(false);
  const [reviewedRestore, setReviewedRestore] = useState(false);
  const [restored, setRestored] = useState<Awaited<ReturnType<typeof restoreScenarios>> | null>(null);
  const generation = useRef(0);
  const writing = useRef(false);
  useEffect(() => () => { generation.current++; }, []);

  function dismiss() {
    generation.current++;
    setPanel(null);
    setError('');
    setSelection(null);
    setHistory(null);
    setPrintRows([]);
    setFile(null);
    setFurnace('');
    setRestored(null);
    setRestoreUncertain(false);
    setRestoreSuspended(false);
    setReviewedRestore(false);
  }

  function show(next: Panel) {
    setError('');
    setPanel(next);
  }

  function exportSelection({ kind, tabs }: ExportSelection, choice: 'saved' | 'draft') {
    try {
      const modes: ExportMode[] = tabs.map(tab => choice === 'draft' && (tab.dirty || !tab.serverVariant.snapshotJson) ? 'draft' : 'saved');
      const pairs = tabs.map((tab, index) => exportPair(tab, modes[index]));
      if (kind === 'json' || kind === 'set') {
        const filename = kind === 'set' ? 'набор-сценариев.json' : 'сценарий.json';
        download(JSON.stringify(scenarioDocument(pairs), null, 2), filename, 'application/json');
      } else if (kind === 'print') {
        setPrintRows(basePrintRows(pairs[0]));
        show('print');
        return;
      } else {
        const rows = reportRows(pairs[0]);
        if (kind === 'csv') download(csv(rows), 'сценарий.csv', 'text/csv;charset=utf-8');
        else download(xlsx(rows), 'сценарий.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      }
      dismiss();
    } catch (error) { setError(operationError(error)); }
  }

  function startExport(kind: ExportKind) {
    const selectedTabs = kind === 'set' ? tabs : activeTab ? [activeTab] : [];
    if (kind !== 'set' && selectedTabs.length === 0) return;
    const plan = { kind, tabs: selectedTabs };
    if (selectedTabs.some(tab => tab.dirty || tab.stale || !tab.serverVariant.snapshotJson
      || (!!tab.serverVariant.calculation && modelVersion && tab.serverVariant.calculation.modelVersion !== modelVersion))) {
      setSelection(plan);
      show('export');
    } else {
      setError('');
      exportSelection(plan, 'saved');
    }
  }

  function openAccepted(ids: number[]) {
    dismiss();
    if (openVariants) openVariants(ids);
    else if (ids.length) openVariant(ids[0]);
  }

  async function chooseScenario(input: HTMLInputElement) {
    const chosen = input.files?.[0];
    const current = ++generation.current;
    setFile(null);
    setRestored(null);
    setReviewedRestore(false);
    setError('');
    if (!chosen) return;
    try {
      const parsed = await readScenarioFile(chosen);
      if (generation.current === current) setFile(parsed);
    } catch (error) {
      if (generation.current === current) {
        input.value = '';
        setError(operationError(error));
      }
    }
  }

  async function confirmRestore(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || furnace === '' || writing.current || signingOut || restored
      || (restoreUncertain && !reviewedRestore) || !furnaces.some(item => String(item.bfId) === furnace)) return;
    const current = ++generation.current;
    writing.current = true;
    setRestoring(true);
    setError('');
    try {
      const receipt = await restoreScenarios(api, Number(furnace), file.document);
      if (generation.current !== current) return;
      setRestored(receipt);
      setRestoreUncertain(false);
      refreshVariants();
    } catch (error) {
      if (generation.current !== current) return;
      const code = requestErrorCode(error);
      if (!code || ['INTERNAL_ERROR', 'REQUEST_FAILED'].includes(code)) {
        setRestoreUncertain(true);
        setReviewedRestore(false);
        setError('Сервер не подтвердил восстановление. Проверьте список записей перед повторной отправкой.');
        refreshVariants();
      } else {
        setError(operationError(error));
      }
    } finally {
      writing.current = false;
      if (generation.current === current) setRestoring(false);
    }
  }

  return (
    <>
      <div className="toolbar slag-tools-actions">
        <button type="button" disabled={signingOut} onClick={() => show('import')}>Импорт отчёта</button>
        <button type="button" disabled={signingOut} onClick={() => {
          if (restoreSuspended) { setPanel('restore'); setRestoreSuspended(false); }
          else show('restore');
        }}>{restoreSuspended ? 'Вернуться к восстановлению' : 'Восстановить JSON'}</button>
        <button type="button" disabled={signingOut} onClick={() => startExport('set')}>JSON всех вкладок</button>
        <button type="button" disabled={signingOut} onClick={() => show('help')}>Единицы и справка</button>
      </div>
      {activeTab && <div className="toolbar slag-tools-actions">
        <button type="button" disabled={signingOut} onClick={() => { setHistory(activeTab.serverVariant); show('history'); }}>История версий</button>
        {(['xlsx', 'csv', 'json', 'print'] as const).map(kind =>
          <button key={kind} type="button" disabled={signingOut} onClick={() => startExport(kind)}>{labels[kind]}</button>)}
      </div>}
      {error && !panel && <p className="error" role="alert">{error}</p>}
      <div hidden={panel !== 'import' || !active}>
        {panel === 'import' && <ImportWorkspace request={api.request} furnaces={furnaces} disabled={signingOut}
          onCancel={dismiss} onImported={refreshVariants} onOpenVariants={openAccepted} />}
      </div>
      <Modal title={history ? `История версий · ${history.variantName}` : 'История версий'}
        visible={active && panel === 'history'} onDismiss={dismiss} full>
        {history && <HistoryView key={`${history.variantId}:${history.revision}`} variant={history} api={api} />}
      </Modal>
      <Modal title={selection ? `Экспорт · ${labels[selection.kind]}` : 'Экспорт'}
        visible={active && panel === 'export'} onDismiss={dismiss}>
        {selection && <>
          <p>Проверьте, какой ввод попадёт в файл. Сохранённые результаты остаются привязаны к своим снимкам и версиям модели.</p>
          <ul>
            {selection.tabs.map(tab => (
              <li key={tab.key}>{tab.title}
                {tab.dirty && ' · несохранённые изменения'}
                {tab.stale && ' · результат текущей вкладки устарел'}
                {tab.serverVariant.calculation && modelVersion && tab.serverVariant.calculation.modelVersion !== modelVersion && ' · сохранённый результат рассчитан предыдущей версией модели'}
                {!tab.serverVariant.snapshotJson && ' · полного сохранённого снимка нет'}
              </li>
            ))}
          </ul>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="toolbar slag-tools-actions">
            <button type="button" disabled={selection.tabs.some(tab => !tab.serverVariant.snapshotJson)}
              onClick={() => exportSelection(selection, 'saved')}>Экспортировать сохранённые версии</button>
            {selection.tabs.some(tab => tab.dirty || !tab.serverVariant.snapshotJson) &&
              <button type="button" onClick={() => exportSelection(selection, 'draft')}>Экспортировать с черновиками без их результатов</button>}
          </div>
        </>}
      </Modal>
      <Modal title="Отчёт для печати" visible={active && panel === 'print'} onDismiss={dismiss} full print>
        {printRows.length > 0 && <>
          <button type="button" className="slag-tools-print-button" onClick={() => window.print()}>Печать отчёта</button>
          <ReadOnlyRows rows={printRows} />
        </>}
      </Modal>
      <Modal title="Восстановить сценарии из JSON" visible={active && panel === 'restore'} onDismiss={dismiss} locked={restoring}>
        {panel === 'restore' && <>
          <p>Выберите файл сценариев. Сервер создаст новые ручные записи для выбранной печи под текущей учётной записью.</p>
          <form className="slag-tools-restore" onSubmit={confirmRestore}>
            <fieldset disabled={restoring || signingOut}>
              <label>JSON сценариев <input type="file" accept=".json,application/json" onChange={event => void chooseScenario(event.currentTarget)} /></label>
              <label>Печь для новых записей
                <select value={furnace} onChange={event => { setFurnace(event.target.value); setRestored(null); setReviewedRestore(false); setError(''); }}>
                  <option value="">Выберите печь</option>
                  {furnaces.map(item => <option key={item.bfId} value={item.bfId}>{item.bfName}</option>)}
                </select>
              </label>
            </fieldset>
            {file && <p>{file.fileName} · сценариев {file.count}</p>}
            {restoreUncertain && (
              <div className="slag-tools-review">
                <button type="button" onClick={() => { setRestoreSuspended(true); setPanel(null); }}>К списку записей</button>
                <label className="slag-tools-checkbox">
                  <input type="checkbox" checked={reviewedRestore} onChange={event => setReviewedRestore(event.target.checked)} />
                  Я проверил список и подтверждаю повторную отправку
                </label>
              </div>
            )}
            <button type="submit" className="primary" disabled={!file || furnace === '' || restoring || signingOut || !!restored
              || (restoreUncertain && !reviewedRestore)}>
              {restoring ? 'Восстановление…' : 'Восстановить'}
            </button>
          </form>
          {error && <p className="error" role="alert">{error}</p>}
          {restored && <div role="status">
            <p>Восстановлено сценариев {restored.length}.</p>
            {restored.length > 0 && <button type="button" onClick={() => openAccepted(restored.flatMap(pair =>
              pair.projectId == null ? [pair.baselineId] : [pair.baselineId, pair.projectId]))}>Открыть восстановленные записи</button>}
          </div>}
        </>}
      </Modal>
      <Modal title="Единицы и порядок работы" visible={active && panel === 'help'} onDismiss={dismiss}>
        <ul className="slag-tools-help">
          <li>Расходы материалов указаны в кг/т чугуна. Анализы составов используют массовые проценты. Газ и кислород дутья используют объёмные проценты.</li>
          <li>Температура измеряется в °C, вязкость — в пуазах. Пустое поле означает пропуск, ноль — известное значение.</li>
          <li>«Рассчитать» выполняет расчёт. «Сохранить» записывает текущий ввод и актуальный результат. Физические правки требуют нового расчёта.</li>
          <li>Импортный оригинал доступен для чтения. Для эксперимента создайте ручную копию.</li>
          <li>Excel и месячный JSON проверяются в браузере. Сервер получает исходный файл и исправления после подтверждения.</li>
        </ul>
      </Modal>
    </>
  );
}
