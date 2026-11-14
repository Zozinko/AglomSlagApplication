import { pairFromTab, reportRows, validateDocument } from '../../AglomSlagServer/wwwroot/export-formats.js';
import { openSlagTab, type SlagTab } from './slag-draft';
import type { SlagVariant } from './slag-types';
import type { Variant, WorkspaceApi } from './workspace-api';

type TreeRow = { variant: Variant; depth: number; externalParent: number | null };

export function variantTree(items: Variant[]): TreeRow[] {
  const ids = new Set(items.map(item => item.variantId));
  const children = new Map<number, Variant[]>();
  const roots: Variant[] = [];
  for (const item of items) {
    if (item.parentId === null || !ids.has(item.parentId)) roots.push(item);
    else {
      const branch = children.get(item.parentId) ?? [];
      branch.push(item);
      children.set(item.parentId, branch);
    }
  }
  const result: TreeRow[] = [];
  const visited = new Set<number>();
  function append(root: Variant) {
    const stack = [{ variant: root, depth: 0 }];
    while (stack.length) {
      const { variant, depth } = stack.pop()!;
      if (visited.has(variant.variantId)) continue;
      visited.add(variant.variantId);
      const externalParent = variant.parentId != null && !ids.has(variant.parentId) ? variant.parentId : null;
      result.push({ variant, depth, externalParent });
      const branch = children.get(variant.variantId) ?? [];
      for (let index = branch.length - 1; index >= 0; index--) stack.push({ variant: branch[index], depth: depth + 1 });
    }
  }
  roots.forEach(append);
  // Metadata with an unexpected cyclic relation remains visible.
  items.forEach(append);
  return result;
}

export type HistoryEntry = {
  variantId: number;
  revision: number;
  changedAt: string;
  operation: string;
  metadataJson: string;
  snapshotJson: string | null;
  componentsJson: string;
  calculation: SlagVariant['calculation'];
};

export async function readVariantHistory(api: WorkspaceApi, id: number) {
  const query = 'query($id:Int!){variantHistory(variantId:$id){variantId revision changedAt operation metadataJson snapshotJson componentsJson calculation{modelVersion inputHash resultJson}}}';
  const result = await api.request('/graphql', { method: 'POST', body: { query, variables: { id } } }) as {
    data?: { variantHistory?: HistoryEntry[] };
  } | null;
  if (!Array.isArray(result?.data?.variantHistory)) throw new Error('Сервер вернул неполную историю.');
  return result.data.variantHistory;
}

export function historyTab(entry: HistoryEntry, record: SlagVariant): SlagTab {
  const raw = JSON.parse(entry.metadataJson);
  const components = JSON.parse(entry.componentsJson);
  if (!raw || typeof raw !== 'object' || !Array.isArray(components)) throw new Error('Не удалось прочитать архивный снимок.');
  // MetadataJson is written by System.Text.Json with PascalCase property names.
  const variantName = raw.VariantName ?? raw.variantName ?? record.variantName;
  return openSlagTab({
    ...Object.fromEntries(Object.entries(raw).map(([key, value]) => [key[0].toLowerCase() + key.slice(1), value])),
    variantId: entry.variantId, revision: entry.revision, variantName,
    userId: raw.UserId ?? raw.userId ?? record.userId,
    bfId: raw.BfId ?? raw.bfId ?? record.bfId,
    calcDate: raw.CalcDate ?? raw.calcDate ?? record.calcDate,
    isImport: raw.IsImport ?? raw.isImport ?? false,
    saveTime: raw.SaveTime ?? raw.saveTime ?? null,
    parentId: raw.ParentId ?? raw.parentId ?? null,
    calculation: entry.calculation, snapshotJson: entry.snapshotJson,
    parent: null, children: [], blastFurnace: null,
    componentVariants: components.map(component => Object.fromEntries(Object.entries(component)
      .map(([key, value]) => [key[0].toLowerCase() + key.slice(1), value]))) as SlagVariant['componentVariants'],
  }, `archive:${entry.variantId}:${entry.revision}`);
}

export type ExportKind = 'csv' | 'xlsx' | 'json' | 'set' | 'print';
export type ExportMode = 'saved' | 'draft';

export function exportPair(tab: SlagTab, mode: ExportMode) {
  if (mode === 'draft' && Object.keys(tab.invalidFields).length) throw new Error('Исправьте неверные поля черновика перед экспортом.');
  if (mode === 'saved' && !tab.serverVariant.snapshotJson) throw new Error('Для этой записи нет сохранённого полного снимка.');
  // An independent read preserves both canonical server strings even when a
  // different, unsaved calculation exists in the working tab.
  const title = mode === 'saved' ? tab.serverVariant.variantName : tab.title;
  return pairFromTab({ ...tab, title, stale: false }, mode === 'draft');
}

export function basePrintRows(pair: ReturnType<typeof exportPair>): unknown[][] {
  return reportRows(pair).flatMap((row, index) => {
    if (index === 0) return [['Раздел', 'Поле / путь', 'Значение', 'Единица']];
    const [section, path, ...values] = row;
    if (section === 'Сравнение'
      || /^(?:project|projectinputs|calculatedproject|deltas)(?:\.|\[|$)/i.test(String(path))
      || /^source\.comparisonbase/i.test(String(path))) return [];
    if (section === 'Легенда') return [[section, path, 'Пустая ячейка означает отсутствие значения.']];
    return [[section, path, ...values.slice(0, 2)]];
  });
}

export function archiveInputRows(tab: SlagTab) {
  const pair = exportPair(tab, 'draft');
  return basePrintRows(pair).filter(([section, path]) => section === 'Ввод'
    && /^(baseline|coefficients|limits|usercomment)(?:\.|$)/i.test(String(path)));
}

export async function readScenarioFile(file: File) {
  if (file.size === 0 || file.size > 32 * 1024 * 1024) throw new Error('JSON-файл пуст или превышает 32 МиБ.');
  const document = validateDocument(JSON.parse(await file.text()));
  return { fileName: file.name, document, count: document.pairs.length };
}

export async function restoreScenarios(api: WorkspaceApi, bfId: number, document: unknown) {
  const receipt = await api.request('/api/scenarios/import', { method: 'POST', body: { bfId, document } }) as {
    pairs?: { baselineId: number; projectId: number | null }[];
  } | null;
  if (!Array.isArray(receipt?.pairs) || receipt.pairs.some(pair => !Number.isInteger(pair?.baselineId)
    || (pair.projectId != null && !Number.isInteger(pair.projectId)))) {
    throw new Error('Сервер вернул неполный отчёт о восстановлении.');
  }
  return receipt.pairs;
}
