import { getKnownField } from '../../AglomSlagServer/wwwroot/state.js';
import {
  blocking, correctionTargets, physicalValue,
  type FieldSource, type ImportSpecification, type Issue, type Material, type Report, type SourceCell,
} from './import-preview';

type JsonObject = Record<string, unknown>;
const invalid = (message: string): never => { throw new Error('Месячный JSON: ' + message); };

function object(value: unknown, field: string): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid(`требуется раздел «${field}».`);
  return value as JsonObject;
}

function array(value: unknown, field: string): unknown[] {
  return Array.isArray(value) ? value : invalid(`требуется массив «${field}».`);
}

function string(value: unknown, field: string, optional = false): string {
  if (optional && value == null) return '';
  return typeof value === 'string' ? value : invalid(`«${field}» должно быть строкой.`);
}

function number(value: unknown, field: string): number | null {
  if (value == null) return null;
  return typeof value === 'number' && Number.isFinite(value) ? value : invalid(`«${field}» должно быть конечным числом или null.`);
}

function nullableString(value: unknown, field: string) {
  return value == null ? null : string(value, field);
}

function readCell(value: unknown): SourceCell {
  const raw = object(value, 'Cells');
  const sheet = string(raw.Sheet, 'Sheet');
  const address = string(raw.Address, 'Address');
  let status = string(raw.Status === undefined ? 'blank' : raw.Status, 'Status');
  const rawValue = nullableString(raw.RawValue, 'RawValue');
  const hasFormula = raw.HasFormula === undefined ? false : raw.HasFormula;
  string(raw.Formula ?? '', 'Formula');
  if (typeof hasFormula !== 'boolean' || !sheet.trim() || !address.trim()
    || !['number', 'blank', 'missingFormulaCache', 'excelError', 'invalidNumber', 'legacyCacheStatusUnavailable'].includes(status)) {
    return invalid('неверное происхождение или состояние ячейки.');
  }
  if (hasFormula && !rawValue?.trim() && status !== 'legacyCacheStatusUnavailable') status = 'missingFormulaCache';
  if (status === 'number' && !numericCache(rawValue)) status = 'invalidNumber';
  return { sheet, address, status, rawValue, hasFormula };
}

export function numericCache(value: string | null | undefined): boolean {
  return Boolean(value?.trim() && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim())
    && Number.isFinite(Number(value)));
}

function readSource(value: unknown): FieldSource {
  const raw = object(value, 'CellSources');
  const field = string(raw.Field, 'Field');
  const origin = string(raw.Origin === undefined ? 'source' : raw.Origin, 'Origin');
  if (!field.trim() || !['source', 'derived', 'assumption'].includes(origin)) return invalid('неверный источник поля.');
  return {
    field,
    origin,
    unit: string(raw.Unit, 'Unit', true),
    rowId: nullableString(raw.RowId, 'RowId'),
    cells: array(raw.Cells === undefined ? [] : raw.Cells, 'Cells').map(readCell),
  };
}

function readIssue(value: unknown): Issue {
  const raw = object(value, 'Issues');
  const severity = string(raw.Severity === undefined ? 'Warning' : raw.Severity, 'Severity');
  const code = string(raw.Code, 'Code');
  if ((severity !== 'Warning' && severity !== 'Blocking') || !code.trim()) return invalid('неверное замечание.');
  return {
    severity,
    code,
    rowId: nullableString(raw.RowId, 'RowId'),
    materialName: string(raw.MaterialName, 'MaterialName', true),
    source: string(raw.Source, 'Source', true),
    message: string(raw.Message, 'Message', true),
    missingFields: array(raw.MissingFields === undefined ? [] : raw.MissingFields, 'MissingFields').map(field => string(field, 'MissingFields')),
  };
}

// JSON.parse verifies grammar first. A scan of string and structural tokens
// additionally preserves the server's case-insensitive duplicate-key rule.
function checkKeys(text: string) {
  const containers: (Set<string> | null)[] = [];
  for (const match of text.matchAll(/"(?:[^"\\]|\\[\s\S])*"(\s*:)?|[{}\[\]]/g)) {
    const token = match[0][0];
    if (token === '{' || token === '[') {
      containers.push(token === '{' ? new Set<string>() : null);
      if (containers.length > 64) invalid('глубина вложенности больше 64.');
    } else if (token === '}' || token === ']') {
      containers.pop();
    } else if (match[1]) {
      const key = (JSON.parse(match[0].slice(0, -match[1].length)) as string).toUpperCase();
      const keys = containers.at(-1);
      if (keys?.has(key)) invalid('повтор JSON-поля.');
      keys?.add(key);
    }
  }
}

const compositionFields = 'Fe FeO Fe2O3 SiO2 Al2O3 CaO MgO MnO TiO2 P S Zn LossOnIgnition H2O Cr'.split(' ');
const baseNumbers = ['ProductivityTDay', 'SlagRateKgPerTHm', 'DustKgPerTHm', 'HotMetalTemperatureC'];
const groups = {
  Blast: 'FlowM3Min PressureAti TemperatureC HumidityGm3 OxygenPct NaturalGasM3PerTHm',
  TopGas: 'CO CO2 H2',
  HotMetal: 'Si S Mn C P Ti Cr',
  Slag: 'CaO SiO2 Al2O3 MgO S TiO2 MnO FeO',
  Coke: 'RateKgPerTHm AshPct SulfurPct VolatilesPct DurabilityM25 AbrasionM10 HotStrength Reactivity FractionOver80',
};
function readNumbers(raw: JsonObject, fields: string[]): Record<string, number | null> {
  return Object.fromEntries(fields.map(field => [field, number(raw[field], field)]));
}

function readMaterials(raw: JsonObject, kind: 'IronOreMaterials' | 'Fluxes', spec: ImportSpecification): Material[] {
  const rows = array(raw[kind] === undefined ? [] : raw[kind], kind);
  const map = spec.materials.filter(material => material.path === kind);
  if (rows.length !== map.length) return invalid(`в разделе «${kind}» ожидается ${map.length} строк.`);
  const materials = rows.map(row => object(row, kind));
  return map.map(expected => {
    const matches = materials.filter(row => row.Name === expected.name);
    if (matches.length !== 1) return invalid(`неизвестный или повторяющийся материал в «${kind}».`);
    const [row] = matches;
    if (row.RowId != null && row.RowId !== '' && row.RowId !== expected.rowId) return invalid(`неверный код материала «${expected.name}».`);
    if (row.ComponentGuideId != null && (typeof row.ComponentGuideId !== 'number' || !Number.isInteger(row.ComponentGuideId)
      || row.ComponentGuideId < -2147483648 || row.ComponentGuideId > 2147483647)) return invalid('ComponentGuideId должен быть целым числом.');
    return {
      rowId: expected.rowId,
      name: expected.name,
      amount: number(row.Amount, 'Amount'),
      componentGuideId: row.ComponentGuideId ?? null,
      composition: readNumbers(object(row.Composition === undefined ? {} : row.Composition, 'Composition'), compositionFields),
      moisturePct: number(row.MoisturePct, 'MoisturePct'),
      reducibility: number(row.Reducibility, 'Reducibility'),
    };
  });
}

function adaptProvenance(report: Report, provenance: JsonObject, spec: ImportSpecification) {
  const adapt = (target: string, legacy: string, unit: string, rowId?: string) => {
    if (report.cellSources.some(source => source.field === target)) return;
    const value = provenance[target] ?? provenance[legacy];
    if (typeof value !== 'string') return;
    const cells = [...value.matchAll(/(Шлак|Отчетные данные)!([A-Z]+[1-9][0-9]*)/g)]
      .map(([, sheet, address]) => ({ sheet, address, status: 'legacyCacheStatusUnavailable' }));
    report.cellSources.push({
      field: target, rowId, unit, cells, origin: value.startsWith('РАСЧЕТНОЕ ДОПУЩЕНИЕ:') ? 'assumption' : 'source',
    });
  };
  for (const field of spec.scalars) adapt(field.path, 'BasePeriod.' + field.path, field.unit);
  for (const material of spec.materials) {
    const prefix = `${material.path}[${material.rowId}]`;
    adapt(prefix + '.Amount', `BasePeriod.${material.path}[${material.name}].Amount`, material.amountUnit, material.rowId);
    for (const field of material.composition) {
      const legacy = field.field === 'LossOnIgnition' ? 'Пмпп' : field.field;
      const kind = material.path === 'IronOreMaterials' ? 'ЖРМ' : 'Флюс';
      adapt(prefix + '.Composition.' + field.targetField, `${kind}[${material.name}].${legacy}`, field.unit, material.rowId);
    }
  }
}

export function readMonthlyJson(text: string, spec: ImportSpecification): Report {
  const raw = object(JSON.parse(text), 'отчёт');
  checkKeys(text);
  if (raw.SchemaVersion !== 'aglocharge.monthly.v1' || (raw.DatePrecision === undefined ? 'month' : raw.DatePrecision) !== 'month') {
    return invalid('ожидается отчёт в формате aglocharge.monthly.v1. Переносимый сценарий открывается через восстановление сценариев.');
  }
  if (Object.keys(raw).some(key => key.toLowerCase() === 'corrections')) {
    return invalid('исправления вводятся в приложении для отдельно загруженного исходного файла.');
  }
  const period = string(raw.Period, 'Period');
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(period)) return invalid('месяц должен иметь формат ГГГГ-ММ (2000–2099).');
  if ((raw.Furnace === undefined ? 'ДП-1 ММК' : raw.Furnace) !== 'ДП-1 ММК' || (raw.SourceSheet === undefined ? 'Шлак' : raw.SourceSheet) !== 'Шлак' || !string(raw.SourceWorkbook, 'SourceWorkbook').trim()) {
    return invalid('неверный источник отчёта ДП-1 ММК.');
  }
  const data = object(raw.BasePeriod, 'BasePeriod');
  const sections = Object.fromEntries(Object.entries(groups).map(([name, fields]) => [
    name, readNumbers(object(data[name] === undefined ? {} : data[name], name), fields.split(' ')),
  ]));
  const coke = object(data.Coke === undefined ? {} : data.Coke, 'Coke');
  const physical = {
    ...readNumbers(data, baseNumbers), ...sections,
    Coke: { ...sections.Coke, AshComposition: readNumbers(object(coke.AshComposition === undefined ? {} : coke.AshComposition, 'AshComposition'), compositionFields) },
    name: string(data.Name, 'Name'),
    ironOreMaterials: readMaterials(data, 'IronOreMaterials', spec),
    fluxes: readMaterials(data, 'Fluxes', spec),
  };
  if (!physical.name.trim()) return invalid('название базового периода не должно быть пустым.');
  const report: Report = {
    period,
    basePeriod: physical,
    issues: array(raw.Issues === undefined ? [] : raw.Issues, 'Issues').map(readIssue),
    cellSources: array(raw.CellSources === undefined ? [] : raw.CellSources, 'CellSources').map(readSource),
  };
  const provenance = object(raw.Provenance === undefined ? {} : raw.Provenance, 'Provenance');
  if (Object.entries(provenance).some(([key, value]) => !key.trim() || typeof value !== 'string' || !value.trim())) {
    return invalid('неверное происхождение значения.');
  }
  adaptProvenance(report, provenance, spec);
  for (const material of [...physical.ironOreMaterials, ...physical.fluxes]) {
    for (const issue of report.issues) {
      if (!issue.rowId && issue.materialName === material.name) issue.rowId = material.rowId;
      if (issue.code !== 'MissingChemicalAnalysis' || issue.rowId !== material.rowId) continue;
      for (const missing of issue.missingFields ?? []) {
        const field = missing === 'ZnO' ? 'Zn' : missing === 'Пмпп' ? 'LossOnIgnition' : missing;
        if (!compositionFields.includes(field)) continue;
        const known = material.composition[field];
        if (known != null && known !== 0) invalid(`${material.name}, ${field}: значение заполнено и одновременно отмечено отсутствующим.`);
        material.composition[field] = null;
      }
    }
  }
  const physicalTargets = correctionTargets(spec);
  for (const target of physicalTargets) {
    const value = physicalValue(report, target);
    if (value !== null && (value < 0 || target.unit.endsWith('%') && value > 100)) {
      report.issues.push(blocking('InvalidNumericRange', `${target.label}: недопустимое число ${value}.`, {
        rowId: target.rowId, missingFields: [target.path],
      }));
    }
  }
  // The REST correction map is narrower than the monthly DTO.
  const targetPaths = new Set(physicalTargets.map(target => target.path));
  function checkExtra(owner: object, fields: string[], prefix: string, percent: boolean) {
    for (const field of fields) {
      const path = prefix + field;
      if (targetPaths.has(path) || field === 'Zn' && targetPaths.has(path + 'O')) continue;
      const value: number | null | undefined = getKnownField(owner, field);
      if (value != null && (value < 0 || percent && value > 100)) invalid(`${path}: число вне допустимого диапазона.`);
    }
  }
  for (const material of [...physical.ironOreMaterials, ...physical.fluxes]) {
    const map = spec.materials.find(item => item.rowId === material.rowId)!;
    checkExtra(material.composition, compositionFields, `${map.path}[${material.rowId}].Composition.`, true);
    checkExtra(material, ['MoisturePct', 'Reducibility'], '', true);
  }
  for (const [group, fields] of Object.entries(groups)) {
    checkExtra(sections[group], fields.split(' '), group + '.', group === 'HotMetal');
  }
  checkExtra(physical, baseNumbers, '', false);
  checkExtra(physical.Coke.AshComposition, compositionFields, 'Coke.AshComposition.', true);
  for (const target of physicalTargets.filter(target => !target.rowId)) {
    const value: number | null = getKnownField(report.basePeriod, target.path) ?? null;
    if (value !== null && report.cellSources.some(source => source.field === target.path && source.origin === 'source'
      && source.cells.some(cell => cell.status === 'blank'))) {
      return invalid(`${target.label}: значение заполнено при пустой исходной ячейке.`);
    }
  }
  return report;
}
