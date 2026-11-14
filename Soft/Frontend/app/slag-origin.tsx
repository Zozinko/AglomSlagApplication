import { useEffect, useState } from 'react';
import { displayObject, fmt } from '../../AglomSlagServer/wwwroot/state.js';
import { operationError, type SlagTab } from '../lib/slag-draft';
import { displayField } from '../lib/slag-fields';
import type { Source } from '../lib/slag-types';
import type { WorkspaceApi } from '../lib/workspace-api';

const originLabels = {
  missing: 'Нет данных',
  measured: 'Измерение',
  userInput: 'Ввод пользователя',
  legacyUnknown: 'Неизвестно (старый формат)',
  assumed: 'Допущение',
  derived: 'Вычислено'
};
const originKeys = Object.keys(originLabels) as (keyof typeof originLabels)[];
const sourceKinds: Record<string, string> = {
  import: 'Импортный отчёт', manual: 'Ручной ввод', variant: 'Сохранённый вариант',
  portable: 'Восстановленный сценарий', legacy: 'Старый формат', demo: 'Демонстрационные данные'
};
const sourceLabels: Partial<Record<keyof Source, string>> = {
  kind: 'Тип источника', sourceId: 'Источник', batchId: 'Партия', period: 'Период',
  datePrecision: 'Точность периода', templateVersion: 'Версия шаблона', fileName: 'Файл', fileSha256: 'SHA-256 файла',
  description: 'Описание', sourceVariantId: 'ID исходного варианта', sourceRevision: 'Версия источника'
};

type Report = {
  issues?: { code: string; source?: string; message: string }[];
  cellSources?: {
    field: string; origin: string; ruleId?: string;
    cells: { sheet: string; address: string; rawValue: string | null; status: string; formula?: string }[];
  }[];
};

type ReportReceipt = { months: { period: string; report: unknown }[] };
type ReportStatus = { report: Report } | { error: string };

export function SlagOrigin({ tab, api, syncUser, openVariant }: {
  tab: SlagTab; api: WorkspaceApi; syncUser: () => void; openVariant?: (id: number) => void;
}) {
  const { source, values } = tab.draftSnapshot;
  const [status, setStatus] = useState<ReportStatus | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { batchId, period } = source;
  const imported = tab.serverVariant.isImport;
  const importedCopy = !imported && source.kind === 'manual' && !!(batchId || source.sourceVariantId != null);

  useEffect(() => {
    if (!imported || !batchId) return;
    let current = true;
    api.request('/api/imports/' + encodeURIComponent(batchId))
      .then(payload => {
        const receipt = payload as ReportReceipt;
        const raw = receipt.months.find(month => month.period === period)?.report;
        if (current) setStatus(raw ? { report: displayObject(raw) as Report } : { error: 'Период в импортном отчёте не найден.' });
      })
      .catch((error: unknown) => { if (current) setStatus({ error: operationError(error) }); })
      .finally(() => { if (current) syncUser(); });
    return () => { current = false; };
  }, [api, attempt, batchId, imported, period, syncUser]);

  const shownValues = importedCopy
    ? values.filter(value => !/^sourceValues\./i.test(value.path)
      && (value.origin === 2 || String(value.origin).replaceAll('_', '').toLowerCase() === 'userinput')
      && value.reason === 'Ручной ввод')
    : values;
  const shownSource = (Object.keys(sourceLabels) as (keyof Source)[]).filter(key =>
    source[key] != null && (!importedCopy || ['kind', 'sourceVariantId', 'sourceRevision'].includes(key))
  );

  return (
    <div className="slag-results">
      <h3>Происхождение периода</h3>
      <dl className="variant-details">
        {shownSource.map(key => <div key={key}><dt>{sourceLabels[key]}</dt>
          <dd>{key === 'kind' ? sourceKinds[source.kind] ?? source.kind : fmt(source[key])}</dd></div>)}
      </dl>
      {openVariant && source.sourceVariantId != null && source.sourceVariantId !== tab.serverVariant.variantId &&
        <button type="button" onClick={() => openVariant(source.sourceVariantId!)}>Открыть исходный вариант</button>}
      {shownValues.length > 0 && <div className="table-scroll">
        <table>
          <thead><tr><th>Поле</th><th>Происхождение</th><th>Значение</th><th>Основание</th></tr></thead>
          <tbody>{shownValues.map((entry, index) => {
            const key = typeof entry.origin === 'number' ? originKeys[entry.origin]
              : originKeys.find(item => item.toLowerCase() === String(entry.origin).replaceAll('_', '').toLowerCase());
            return <tr key={`${entry.path}:${index}`}>
              <td>{displayField(entry.path, tab.draftSnapshot)}</td><td>{key ? originLabels[key] : entry.origin}</td>
              <td>{fmt(entry.value)}</td><td>{entry.reason ?? '—'}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
      {imported && batchId && !status && <p role="status">Загрузка исходного отчёта…</p>}
      {status && 'error' in status && <>
        <p className="error" role="alert">{status.error}</p>
        <button type="button" onClick={() => { setStatus(null); setAttempt(attempt + 1); }}>Загрузить отчёт снова</button>
      </>}
      {status && 'report' in status && <>
        <h3>Замечания исходного отчёта</h3>
        {status.report.issues?.length
          ? <ul>{status.report.issues.map((issue, index) => <li key={index}>{issue.source && `${issue.source} — `}{issue.message}</li>)}</ul>
          : <p className="slag-note">Замечаний нет.</p>}
        {!!status.report.cellSources?.length && <div className="table-scroll"><table>
          <thead><tr><th>Поле</th><th>Источник</th><th>Исходное значение</th><th>Состояние</th></tr></thead>
          <tbody>{status.report.cellSources.flatMap((entry, index) => (entry.cells ?? []).map((cell, cellIndex) =>
            <tr key={`${index}:${cellIndex}`}><td>{displayField(entry.field, tab.draftSnapshot)}</td>
              <td>{cell.sheet}!{cell.address}</td><td>{fmt(cell.rawValue)}</td>
              <td title={cell.formula}>{cell.status}{cell.formula && ' · формула'}</td></tr>
          ))}</tbody>
        </table></div>}
      </>}
    </div>
  );
}
