import { displayObject, getKnownField, setKnownField, numberInput } from '../../AglomSlagServer/wwwroot/state.js';
import { requestError, requestErrorCode } from './request-error';
import type { ComponentGuide, Material, Preset, SlagCalculation, SlagSaveInput, SlagSnapshot, SlagVariant } from './slag-types';

export type SlagView = 'input' | 'results' | 'charts' | 'origin';
export type SlagOperation = 'calculate' | 'save' | 'delete' | 'copy';
export type FieldIssue = { path?: string; message: string };

export type SlagTab = {
  key: string;
  serverVariant: SlagVariant;
  title: string;
  draftSnapshot: SlagSnapshot;
  calculation: SlagCalculation | null;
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
  notice?: string;
  previewPreset?: Preset;
};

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

export function openSlagTab(serverVariant: SlagVariant, key = localId()): SlagTab {
  const draftSnapshot = serverVariant.snapshotJson ? JSON.parse(serverVariant.snapshotJson) as SlagSnapshot : legacySnapshot(serverVariant);
  if (draftSnapshot?.schemaVersion !== 1 || !draftSnapshot.baseline) throw new Error('Не удалось прочитать снимок периода.');
  return {
    key, serverVariant, draftSnapshot, title: serverVariant.variantName, calculation: parseCalculation(serverVariant.calculation),
    dirty: false, stale: false, editSequence: 0, physicalRevision: 0, texts: {}, invalidFields: {}, issues: [], view: 'input'
  };
}

export function calculationIsCurrent(tab: SlagTab, modelVersion?: string) {
  return !!tab.calculation && !tab.stale && (!modelVersion || tab.calculation.modelVersion === modelVersion);
}

export function calculationInput(tab: SlagTab): SlagSnapshot {
  const { draftSnapshot, previewPreset } = tab;
  const snapshot = isProject(draftSnapshot)
    ? { ...draftSnapshot, periodKind: 'base', oreAmountMode: 'kgPerTHm', projectInputs: null } as const
    : draftSnapshot;
  return previewPreset ? { ...snapshot, coefficients: previewPreset.coefficients, limits: previewPreset.limits } : snapshot;
}

export function saveInput(tab: SlagTab, modelVersion?: string): SlagSaveInput & { userId: number } {
  const { bfId, calcDate } = tab.serverVariant;
  const calculation = !isProject(tab.draftSnapshot) && calculationIsCurrent(tab, modelVersion) ? tab.calculation : null;
  return {
    userId: 0, bfId, calcDate, variantName: tab.title, snapshot: tab.draftSnapshot,
    calculation: calculation ? { modelVersion: calculation.modelVersion, inputHash: calculation.inputHash, resultJson: calculation.resultJson } : undefined
  };
}

export function markEdited(tab: SlagTab, physical: boolean): SlagTab {
  return {
    ...tab, dirty: true, editSequence: tab.editSequence + 1, physicalRevision: tab.physicalRevision + Number(physical),
    stale: tab.stale || (physical && !!tab.calculation), notice: undefined
  };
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
      material.composition = {
        fe: guide.feContent, siO2: guide.siO2Content, al2O3: guide.al2O3Content, caO: guide.caOContent,
        mgO: guide.mgOContent, s: guide.sContent, mnO: guide.mnOContent, tiO2: guide.tiO2Content
      };
      for (const [oxide, value] of Object.entries(material.composition)) {
        draftSnapshot.values.push({
          path: `baseline.ironOreMaterials[${material.rowId}].composition.${oxide}`,
          origin: 'userInput', value, reason: `Материал из справочника №${guide.componentId}`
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

export function applyPreset(tab: SlagTab, preset: Preset): SlagTab {
  if (tab.serverVariant.isImport || isProject(tab.draftSnapshot)) {
    return { ...tab, previewPreset: preset, physicalRevision: tab.physicalRevision + 1, stale: !!tab.calculation,
      issues: [], notice: 'Эталонные настройки применены к расчёту в этой вкладке.' };
  }
  const { coefficients, limits } = preset;
  const isSetting = (path: string) => /^(coefficients|limits)\./.test(path);
  const clearSettings = (fields: Record<string, string>) => Object.fromEntries(Object.entries(fields).filter(([path]) => !isSetting(path)));
  return {
    ...markEdited(tab, true), draftSnapshot: { ...tab.draftSnapshot, coefficients, limits },
    texts: clearSettings(tab.texts), invalidFields: clearSettings(tab.invalidFields), issues: []
  };
}

export function operationError(error: unknown) {
  const code = requestErrorCode(error);
  if (code === 'FORBIDDEN' || code === 'AUTH_NOT_AUTHORIZED') return 'У вашей учётной записи нет прав на эту операцию.';
  if (code === 'INTERNAL_ERROR' || code === 'REQUEST_FAILED') return 'Сервер не смог выполнить операцию. Повторите попытку.';
  return requestError(error);
}
