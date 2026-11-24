import { displayObject, getKnownField, setKnownField, numberInput } from '../../AglomSlagServer/wwwroot/state.js';
import { requestError, requestErrorCode } from './request-error';
import { oreChemistry, type Coefficient, type ComponentGuide, type Material, type Preset, type SlagCalculation,
  type SlagSaveInput, type SlagSnapshot, type SlagVariant } from './slag-types';

export type SlagView = 'input' | 'results' | 'charts' | 'origin';
export type SlagOperation = 'calculate' | 'save' | 'delete';
export type FieldIssue = { path?: string; message: string };

type SlagTabFields = {
  key: string;
  title: string;
  draftSnapshot: SlagSnapshot;
  calculation: SlagCalculation | null;
  calculatedHere?: boolean;
  dirty: boolean;
  stale: boolean;
  editSequence: number;
  physicalRevision: number;
  texts: Record<string, string>;
  invalidFields: Record<string, string>;
  issues: FieldIssue[];
  view: SlagView;
  pending?: SlagOperation;
  conflict?: boolean;
  saveUnconfirmed?: boolean;
  notice?: string;
};

export type SavedSlagTab = SlagTabFields & { serverVariant: SlagVariant; draft?: undefined };
export type NewSlagTab = SlagTabFields & { serverVariant: null; draft: { kind: 'new'; bfId: number | null; date: string } };
type CopySlagTab = SlagTabFields & { serverVariant: null; draft: {
  kind: 'copy'; sourceVariantId: number; sourceRevision: number; bfId: number; calcDate: string;
} };
export type SlagTab = SavedSlagTab | NewSlagTab | CopySlagTab;

export function isSavedSlagTab(tab: SlagTab): tab is SavedSlagTab { return tab.serverVariant !== null; }
export function isNewSlagTab(tab: SlagTab): tab is NewSlagTab { return tab.draft?.kind === 'new'; }
export function isCopySlagTab(tab: SlagTab): tab is CopySlagTab { return tab.draft?.kind === 'copy'; }

export function slagTabTitle(tab: SlagTab) {
  return tab.title.trim() ? tab.title : tab.serverVariant?.variantName ?? (tab.draft?.kind === 'copy' ? 'Копия варианта' : 'Новый вариант');
}

export { getKnownField as fieldValue };

export function isProject(snapshot: SlagSnapshot) {
  return snapshot.periodKind === 1 || String(snapshot.periodKind).toLowerCase() === 'project';
}

function legacySnapshot(v: SlagVariant): SlagSnapshot {
  return {
    schemaVersion: 1, periodKind: 'base', oreAmountMode: 'kgPerTHm',
    baseline: {
      name: v.variantName, hotMetalTemperatureC: v.ciTemperature, blast: {}, topGas: {},
      hotMetal: { si: v.ciSiContent, s: v.ciSContent, mn: v.ciMnContent, c: v.ciCContent, ti: v.ciTiContent, cr: v.ciCrContent },
      slag: { caO: v.slagCaOContent, siO2: v.slagSiO2Content, al2O3: v.slagAl2O3Content, mgO: v.slagMgOContent, s: v.slagSContent, tiO2: v.slagTiO2Content },
      coke: {
        rateKgPerTHm: v.cokeConsumption, sulfurPct: v.cokeSContent, ashPct: v.cokeAshAmount,
        ashComposition: { caO: v.cokeAshCaOContent, siO2: v.cokeAshSiO2Content, al2O3: v.cokeAshAl2O3Content, mgO: v.cokeAshMgOContent }
      },
      ironOreMaterials: (v.componentVariants ?? []).map(m => ({
        rowId: `legacy:${m.componentId}`, componentGuideId: m.componentId, name: m.componentName, amount: m.consumption,
        composition: { fe: m.feContent, caO: m.caOContent, siO2: m.siO2Content, al2O3: m.al2O3Content,
          mgO: m.mgOContent, s: m.sContent, mnO: m.mnOContent, tiO2: m.tiO2Content }
      })),
      fluxes: []
    },
    coefficients: { coke: [], productivity: [] }, limits: {},
    source: { kind: 'legacy', sourceVariantId: v.variantId },
    values: [{ path: 'baseline', origin: 'legacyUnknown', reason: 'Старый формат. Сохранившиеся значения имеют неизвестное происхождение.' }]
  };
}

export function parseCalculation(calculation: SlagVariant['calculation']): SlagCalculation | null {
  if (!calculation) return null;
  try {
    const result = displayObject(JSON.parse(calculation.resultJson)) as SlagCalculation;
    return result?.base ? { ...result, ...calculation } : null;
  } catch {
    return null;
  }
}

function localId() {
  // getRandomValues is also available when the application is served over HTTP.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('');
}

function tabFields(draftSnapshot: SlagSnapshot, title: string, calculation: SlagCalculation | null, key: string): SlagTabFields {
  return { key, draftSnapshot, title, calculation, dirty: false, stale: false, editSequence: 0, physicalRevision: 0,
    texts: {}, invalidFields: {}, issues: [], view: 'input' };
}

export function openSlagTab(serverVariant: SlagVariant, key = localId()): SavedSlagTab {
  const draftSnapshot = serverVariant.snapshotJson ? JSON.parse(serverVariant.snapshotJson) as SlagSnapshot : legacySnapshot(serverVariant);
  if (draftSnapshot?.schemaVersion !== 1 || !draftSnapshot.baseline) throw new Error('Не удалось прочитать снимок периода.');
  return { ...tabFields(draftSnapshot, serverVariant.variantName, parseCalculation(serverVariant.calculation), key), serverVariant };
}

export function newSlagTab(): NewSlagTab {
  const snapshot: SlagSnapshot = {
    schemaVersion: 1, periodKind: 'base', oreAmountMode: 'kgPerTHm',
    baseline: { name: '', blast: {}, topGas: {}, hotMetal: {}, slag: {}, coke: { ashComposition: {} }, ironOreMaterials: [], fluxes: [] },
    coefficients: { coke: [], productivity: [] }, limits: {}, source: { kind: 'manual' }, values: []
  };
  return { ...tabFields(snapshot, '', null, localId()), serverVariant: null, draft: { kind: 'new', bfId: null, date: '' } };
}

export function copySlagTab(source: SlagVariant): CopySlagTab {
  const original = openSlagTab(source);
  const snapshot = original.draftSnapshot;
  snapshot.source = { ...snapshot.source, kind: 'manual', sourceVariantId: source.variantId, sourceRevision: source.revision,
    comparisonBaseVariantId: null, comparisonBaseRevision: null };
  return {
    ...original, title: `${source.variantName} · копия`, serverVariant: null,
    draft: { kind: 'copy', sourceVariantId: source.variantId, sourceRevision: source.revision, bfId: source.bfId, calcDate: source.calcDate }
  };
}

export function calculationIsCurrent(tab: SlagTab, modelVersion?: string) {
  return !!tab.calculation && !tab.stale && (!modelVersion || tab.calculation.modelVersion === modelVersion);
}

export function calculationInput(tab: SlagTab, preset?: Preset): SlagSnapshot {
  const { draftSnapshot } = tab;
  if (!isProject(draftSnapshot)) return draftSnapshot;
  const baseline: SlagSnapshot = { ...draftSnapshot, periodKind: 'base', oreAmountMode: 'kgPerTHm', projectInputs: null };
  return preset ? withReferenceSettings(baseline, preset) : baseline;
}

export function draftInput(tab: SlagTab, modelVersion?: string) {
  // Without a model lookup, the server can retain an inherited result itself.
  const calculation = (modelVersion || tab.calculatedHere) && !isProject(tab.draftSnapshot) && calculationIsCurrent(tab, modelVersion)
    ? tab.calculation : null;
  return {
    variantName: tab.title, snapshot: tab.draftSnapshot,
    calculation: calculation ? { modelVersion: calculation.modelVersion, inputHash: calculation.inputHash, resultJson: calculation.resultJson } : undefined
  };
}

export function draftCalcDate(date: string) {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const value = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(value.getTime())) return null;
  const iso = value.toISOString();
  return iso.slice(0, 10) === date ? iso : null;
}

export function saveInput(tab: SavedSlagTab | NewSlagTab, modelVersion?: string): (SlagSaveInput & { userId: number }) | null {
  const bfId = tab.serverVariant ? tab.serverVariant.bfId : tab.draft.bfId;
  const calcDate = tab.serverVariant ? tab.serverVariant.calcDate : draftCalcDate(tab.draft.date);
  return bfId == null || calcDate === null ? null : { ...draftInput(tab, modelVersion), userId: 0, bfId, calcDate };
}

export function markEdited<T extends SlagTab>(tab: T, physical: boolean): T {
  return {
    ...tab, dirty: true, editSequence: tab.editSequence + 1, physicalRevision: tab.physicalRevision + Number(physical),
    stale: tab.stale || (physical && !!tab.calculation), notice: undefined
  };
}

export function editDraftMetadata(tab: SlagTab, field: 'bfId' | 'calcDate', value: string): SlagTab {
  if (!isNewSlagTab(tab)) return tab;
  const draft = field === 'bfId' ? { ...tab.draft, bfId: value === '' ? null : Number(value) } : { ...tab.draft, date: value };
  return { ...markEdited(tab, false), draft, issues: tab.issues.filter(issue => issue.path !== field) };
}

function provenancePath(snapshot: SlagSnapshot, path: string) {
  return path.replace(/(ironOreMaterials|fluxes)\.(\d+)/, (_, group: 'ironOreMaterials' | 'fluxes', index: string) =>
    `${group}[${snapshot.baseline[group][Number(index)].rowId}]`
  );
}

export function editField(tab: SlagTab, path: string, text: string, kind: 'number' | 'text' | 'metadata') {
  const physical = kind !== 'metadata';
  const edited = markEdited(tab, physical);
  const issues = tab.issues.filter(issue => issue.path !== path);
  const invalidFields = { ...tab.invalidFields };
  const texts = kind === 'number' ? { ...tab.texts, [path]: text } : tab.texts;
  if (path === 'variantName') return { ...edited, title: text, issues };

  let value: number | string | null = text;
  if (kind === 'number') {
    try {
      value = numberInput(text);
      delete invalidFields[path];
    } catch (error) {
      invalidFields[path] = requestError(error);
      return { ...edited, texts, invalidFields, issues };
    }
  }

  const draftSnapshot = structuredClone(tab.draftSnapshot);
  const previous = getKnownField(draftSnapshot, path);
  setKnownField(draftSnapshot, path, value);
  if (kind === 'number' && path.startsWith('baseline.') && (previous ?? null) !== value) {
    const sourcePath = provenancePath(draftSnapshot, path);
    const original = draftSnapshot.values.find(entry => entry.path.toLowerCase() === sourcePath.toLowerCase());
    if (original) {
      // Keep the original reading available even after a copied input is edited.
      const originalPath = `sourceValues.${original.path.replace(/^baseline\./i, '')}`;
      if (!draftSnapshot.values.some(entry => entry.path.toLowerCase() === originalPath.toLowerCase())) {
        draftSnapshot.values.push({ ...original, path: originalPath });
      }
      Object.assign(original, { origin: value == null ? 'missing' : 'userInput', value, reason: 'Ручной ввод' });
    } else {
      draftSnapshot.values.push({ path: sourcePath, origin: value == null ? 'missing' : 'userInput', value: value as number | null, reason: 'Ручной ввод' });
    }
  }

  return { ...edited, draftSnapshot, texts, invalidFields, issues };
}

function shiftRowPath(field: string, prefix: string, index: number): string | null {
  if (!field.startsWith(prefix + '.')) return field;
  const suffix = field.slice(prefix.length + 1);
  const dot = suffix.indexOf('.');
  if (dot < 0) return field;
  const row = Number(suffix.slice(0, dot));
  if (row === index) return null;
  return row > index ? `${prefix}.${row - 1}${suffix.slice(dot)}` : field;
}

function shiftRowFields(fields: Record<string, string>, path: string, index: number) {
  return Object.fromEntries(Object.entries(fields).flatMap(([key, value]) => {
    const shifted = shiftRowPath(key, path, index);
    return shifted ? [[shifted, value]] : [];
  }));
}

export function editMaterials(tab: SlagTab, group: 'ironOreMaterials' | 'fluxes', index?: number, guide?: ComponentGuide): SlagTab {
  const draftSnapshot = structuredClone(tab.draftSnapshot);
  const rows = draftSnapshot.baseline[group];
  if (index === undefined) {
    const material: Material = { rowId: `manual.${localId()}`, name: 'Новый материал', composition: {} };
    if (guide) {
      material.componentGuideId = guide.componentId;
      material.name = guide.componentName;
      for (const oxide of oreChemistry) {
        const value = guide[`${oxide}Content`];
        const effective = value ?? 0;
        material.composition[oxide] = effective;
        draftSnapshot.values.push({
          path: `baseline.${group}[${material.rowId}].composition.${oxide}`,
          origin: value == null ? 'assumed' : 'userInput', value: effective,
          reason: value == null ? `В материале из справочника №${guide.componentId} показатель отсутствует. Принято 0.`
            : `Материал из справочника №${guide.componentId}`
        });
      }
    }
    rows.push(material);
    return { ...markEdited(tab, true), draftSnapshot };
  }
  const [removed] = rows.splice(index, 1);
  if (removed) {
    const prefix = `baseline.${group}[${removed.rowId}].`.toLowerCase();
    draftSnapshot.values = draftSnapshot.values.map(entry => entry.path.toLowerCase().startsWith(prefix)
      ? { ...entry, path: entry.path.replace(/^baseline\./i, 'sourceValues.') } : entry);
  }
  const path = `baseline.${group}`;
  const issues = tab.issues.flatMap(issue => {
    const shifted = issue.path ? shiftRowPath(issue.path, path, index) : undefined;
    return shifted === null ? [] : [{ ...issue, path: shifted }];
  });
  return { ...markEdited(tab, true), draftSnapshot, texts: shiftRowFields(tab.texts, path, index),
    invalidFields: shiftRowFields(tab.invalidFields, path, index), issues };
}

function fillCoefficients(saved: Coefficient[], incoming: Coefficient[]) {
  const missing = new Map(incoming.map(row => [row.key.toLowerCase(), row]));
  let changed = false;
  const merged = saved.map(row => {
    const key = row.key.toLowerCase();
    const fallback = missing.get(key);
    missing.delete(key);
    if (row.value != null || fallback?.value == null) return row;
    changed = true;
    return { ...row, value: fallback.value };
  });
  return changed || missing.size ? [...merged, ...missing.values()] : saved;
}

function withReferenceSettings(snapshot: SlagSnapshot, preset: Preset): SlagSnapshot {
  const { coefficients, limits } = snapshot;
  const coke = fillCoefficients(coefficients.coke, preset.coefficients.coke);
  const productivity = fillCoefficients(coefficients.productivity, preset.coefficients.productivity);
  const missingLimits = Object.entries(preset.limits).filter(([key, fallback]) => fallback != null && getKnownField(limits, key) == null);
  if (coke === coefficients.coke && productivity === coefficients.productivity && missingLimits.length === 0) return snapshot;
  const filledLimits = { ...limits };
  for (const [key, value] of missingLimits) setKnownField(filledLimits, key, value);
  return { ...snapshot, coefficients: { ...coefficients, version: coefficients.version ?? preset.coefficients.version, coke, productivity }, limits: filledLimits };
}

export function fillBaseSettings<T extends SlagTab>(tab: T, preset: Preset): T {
  if (isProject(tab.draftSnapshot)) return tab;
  const draftSnapshot = withReferenceSettings(tab.draftSnapshot, preset);
  if (draftSnapshot === tab.draftSnapshot) return tab;
  return { ...tab, draftSnapshot, physicalRevision: tab.physicalRevision + 1, stale: !!tab.calculation };
}

export function operationError(error: unknown) {
  const code = requestErrorCode(error);
  if (code === 'FORBIDDEN' || code === 'AUTH_NOT_AUTHORIZED') return 'У вашей учётной записи нет прав на эту операцию.';
  if (code === 'INTERNAL_ERROR' || code === 'REQUEST_FAILED') return 'Сервер не смог выполнить операцию. Повторите попытку.';
  return requestError(error);
}
