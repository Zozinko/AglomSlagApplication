import { getKnownField, setKnownField } from '../../AglomSlagServer/wwwroot/state.js';
import type { ImportCorrection } from './import-api';

type MappedField = { path: string; sheet: string; row: number; unit: string };
export type Scalar = MappedField & { label: string; required: boolean };
export type MaterialMap = {
  rowId: string;
  name: string;
  path: 'IronOreMaterials' | 'Fluxes';
  sheet: string;
  amountUnit: string;
  amountRow: number;
  composition: { field: string; targetField: string; unit: string; row: number }[];
};
export type ImportSpecification = {
  version: string;
  templateVersion: string;
  sheets: { name: string; headerRow: number; firstMonthColumn: number; lastMonthColumn: number }[];
  template: { sheet: string; row: number; label: string; unit: string | null; labelColumn: string; unitColumn: string }[];
  scalars: Scalar[];
  materials: MaterialMap[];
  references: MappedField[];
  corrections: { maxCount: number; maxReasonLength: number };
  constants: {
    minYear: number;
    maxYear: number;
    oreRateTolerance: number;
    temperatureTolerance: number;
    slagAnalysisSumWarning: number;
    zincAtomicMass: number;
    oxygenAtomicMass: number;
    screeningsRowId: string;
    proxySourceRowIds: string[];
    reservedRows: number[];
  };
  limits: { maxFileBytes: number; maxEntries: number; maxExpandedBytes: number; maxXmlBytes: number };
};
export type SourceCell = {
  sheet: string;
  address: string;
  status: string;
  rawValue?: string | null;
  hasFormula?: boolean;
};
export type FieldSource = {
  field: string;
  rowId?: string | null;
  unit?: string;
  origin: string;
  cells: SourceCell[];
};
export type Issue = {
  severity: 'Warning' | 'Blocking';
  code: string;
  message: string;
  rowId?: string | null;
  materialName?: string;
  source?: string;
  missingFields?: string[];
};
export type Material = {
  rowId: string;
  name: string;
  amount: number | null;
  composition: Record<string, number | null>;
};
export type Report = {
  period: string;
  basePeriod: {
    name: string;
    ironOreMaterials: Material[];
    fluxes: Material[];
  };
  issues: Issue[];
  cellSources: FieldSource[];
};
export type MonthPreview = { period: string; report: Report | null; issues: Issue[] };
export type CorrectionTarget = {
  path: string;
  field: string;
  rowId?: string;
  material?: string;
  label: string;
  unit: string;
  valuePath: string;
};

const chemicalNames: Record<string, string> = {
  Fe: 'Железо (Fe)', FeO: 'Оксид железа (FeO)', Fe2O3: 'Оксид железа (Fe₂O₃)',
  SiO2: 'Диоксид кремния (SiO₂)', Al2O3: 'Оксид алюминия (Al₂O₃)', CaO: 'Оксид кальция (CaO)',
  MgO: 'Оксид магния (MgO)', MnO: 'Оксид марганца (MnO)', TiO2: 'Диоксид титана (TiO₂)',
  P: 'Фосфор (P)', S: 'Сера (S)', ZnO: 'Оксид цинка (ZnO)', Zn: 'Цинк (Zn)',
  LossOnIgnition: 'Потери при прокаливании (П.п.п.)', H2O: 'Влага (H₂O)', Cr: 'Хром (Cr)',
};

export function readSpecification(value: unknown): ImportSpecification {
  const spec = value as ImportSpecification | null;
  if (spec?.version !== 'mmk-dp1-preview.v1' || !Array.isArray(spec.scalars) || !Array.isArray(spec.materials)
    || !spec.limits || !spec.constants || !spec.corrections) {
    throw new Error('Сервер вернул неподдерживаемую карту полей отчёта.');
  }
  return spec;
}

export function correctionTargets(spec: ImportSpecification): CorrectionTarget[] {
  return [
    ...spec.scalars.map(field => ({ ...field, field: field.path, valuePath: field.path })),
    ...spec.materials.flatMap(material => {
      const prefix = `${material.path}[${material.rowId}]`;
      const common = { rowId: material.rowId, material: material.name };
      return [
        { ...common, field: 'Amount', path: prefix + '.Amount', valuePath: 'Amount', label: 'Расход', unit: material.amountUnit },
        ...material.composition.map(field => ({
          ...common,
          field: 'Composition.' + field.field,
          path: prefix + '.Composition.' + field.field,
          valuePath: 'Composition.' + field.targetField,
          label: chemicalNames[field.field] ?? field.field,
          unit: field.unit,
        })),
      ];
    }),
  ];
}

export function sourceFor(report: Report, target: CorrectionTarget) {
  return report.cellSources.find(source => source.field === target.path)
    ?? report.cellSources.find(source => source.rowId === target.rowId && source.field.endsWith('].' + target.valuePath));
}

export function sourceAddress(source: FieldSource | undefined) {
  return source?.cells.map(cell => `${cell.sheet}!${cell.address}`).join(', ') ?? '';
}

function owner(report: Report, target: CorrectionTarget) {
  return target.rowId
    ? [...report.basePeriod.ironOreMaterials, ...report.basePeriod.fluxes].find(material => material.rowId === target.rowId)
    : report.basePeriod;
}

export function physicalValue(report: Report, target: CorrectionTarget): number | null {
  return getKnownField(owner(report, target), target.valuePath) ?? null;
}

export function fieldValue(report: Report, target: CorrectionTarget, spec: ImportSpecification): number | null {
  const value = physicalValue(report, target);
  if (!target.field.endsWith('.ZnO')) return value;
  const cell = report.cellSources.find(source => source.field === target.path)?.cells[0];
  if (cell?.status === 'number' && cell.rawValue && Number.isFinite(Number(cell.rawValue))) return Number(cell.rawValue);
  return value === null ? null : value * (spec.constants.zincAtomicMass + spec.constants.oxygenAtomicMass) / spec.constants.zincAtomicMass;
}

const editableIssues = new Set([
  'MissingValue', 'MissingChemicalAnalysis', 'MissingProvenance', 'MissingFormulaCache',
  'ExcelCellError', 'InvalidNumericCell', 'InvalidNumericRange', 'OreRateMismatch',
]);

export function issueTargets(issue: Issue, report: Report, targets: CorrectionTarget[]): CorrectionTarget[] {
  if (!editableIssues.has(issue.code)) return [];
  const fields = issue.missingFields ?? [];
  return targets.filter(target => {
    const suffix = target.field.replace(/^Composition\./, '');
    const names = [target.path, target.field, suffix];
    if (target.field === 'Composition.ZnO') names.push('Zn', target.path.slice(0, -3) + 'Zn');
    if (target.field === 'Composition.LossOnIgnition') names.push('Пмпп');
    if (issue.rowId && target.rowId !== issue.rowId) return false;
    if (fields.some(field => field === target.path || (suffix === 'ZnO' && field === target.path.slice(0, -3) + 'Zn')
      || (issue.rowId && names.includes(field)))) return true;
    if (issue.rowId && issue.code === 'MissingChemicalAnalysis' && fields.includes('IronAnalysis')) {
      return ['Fe', 'FeO', 'Fe2O3'].includes(suffix);
    }
    if (issue.rowId && issue.code === 'MissingChemicalAnalysis' && fields.includes('CompleteAnalysis')) {
      return target.field.startsWith('Composition.');
    }
    if (issue.code === 'OreRateMismatch') return target.field === 'Amount' && target.path.startsWith('IronOreMaterials');
    return Boolean(issue.source && sourceFor(report, target)?.cells.some(cell => issue.source === `${cell.sheet}!${cell.address}`));
  });
}

export function blocking(code: string, message: string, extra: Partial<Issue> = {}): Issue {
  return { severity: 'Blocking', code, message, ...extra };
}

export function setCorrection(report: Report, target: CorrectionTarget, correction: ImportCorrection, spec: ImportSpecification) {
  const { zincAtomicMass, oxygenAtomicMass } = spec.constants;
  const value = target.field.endsWith('.ZnO')
    ? correction.value * zincAtomicMass / (zincAtomicMass + oxygenAtomicMass)
    : correction.value;
  setKnownField(owner(report, target), target.valuePath, value);
}
