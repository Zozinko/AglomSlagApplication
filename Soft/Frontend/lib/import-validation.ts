import type { ImportCorrection } from './import-api';
import { numericCache, readMonthlyJson } from './import-monthly-json';
import { previewMonth, readWorkbook } from '../../AglomSlagServer/wwwroot/xlsx-preview.js';
import {
  blocking, correctionTargets, issueTargets, setCorrection,
  type ImportSpecification, type Issue, type MonthPreview, type Report,
} from './import-preview';
import { getKnownField } from '../../AglomSlagServer/wwwroot/state.js';

const recoverable = new Set(['MissingValue', 'MissingProvenance', 'MissingFormulaCache', 'ExcelCellError', 'InvalidNumericCell', 'InvalidNumericRange']);
const cellCodes: Record<string, string> = {
  missingFormulaCache: 'MissingFormulaCache',
  excelError: 'ExcelCellError',
  invalidNumber: 'InvalidNumericCell',
};

function number(owner: object, path: string): number | null {
  return getKnownField(owner, path) ?? null;
}

function recheck(report: Report, spec: ImportSpecification, changedPaths: ReadonlySet<string>) {
  for (const field of spec.scalars) {
    if (number(report.basePeriod, field.path) === null && !report.issues.some(issue => issue.severity === 'Blocking'
      && issue.missingFields?.includes(field.path))) {
      report.issues.push(blocking('MissingValue', `${field.label}: отсутствует значение.`, { missingFields: [field.path] }));
    }
    if (!changedPaths.has(field.path) && !report.cellSources.some(source => source.field === field.path && source.cells.length)
      && !report.issues.some(issue => issue.code === 'MissingProvenance' && issue.missingFields?.includes(field.path))) {
      report.issues.push(blocking('MissingProvenance', `${field.label}: отсутствует источник исходного поля.`, { missingFields: [field.path] }));
    }
  }
  const materials = [...report.basePeriod.ironOreMaterials, ...report.basePeriod.fluxes];
  for (const mapped of spec.materials) {
    const material = materials.find(row => row.rowId === mapped.rowId)!;
    const missing: string[] = [];
    if (material.amount === null) missing.push('Amount');
    if ((material.amount ?? 0) > 0) {
      if (mapped.path === 'IronOreMaterials' && ['Fe', 'FeO', 'Fe2O3'].every(field => !number(material.composition, field))) {
        missing.push('IronAnalysis');
      }
      if (mapped.composition.every(field => !number(material.composition, field.targetField))) missing.push('CompleteAnalysis');
      for (const field of mapped.composition) {
        if (number(material.composition, field.targetField) === null) missing.push(field.field);
      }
    }
    for (const field of missing) {
      if (report.issues.some(issue => issue.severity === 'Blocking'
        && (issue.rowId === material.rowId || issue.materialName === material.name) && issue.missingFields?.includes(field))) continue;
      const message = field === 'IronAnalysis' ? 'Укажите ненулевое содержание железа или его оксида.'
        : field === 'CompleteAnalysis' ? 'Для расходуемого материала требуется ненулевой химический анализ.'
          : field === 'Amount' ? 'Отсутствует расход материала.' : 'Отсутствует показатель химического анализа.';
      report.issues.push(blocking('MissingChemicalAnalysis', message, {
        rowId: material.rowId, materialName: material.name, missingFields: [field],
      }));
    }
  }
  for (const source of report.cellSources) {
    if (changedPaths.has(source.field)) continue;
    for (const cell of source.cells) {
      const code = cellCodes[cell.status];
      const address = `${cell.sheet}!${cell.address}`;
      if (!code || report.issues.some(issue => issue.code === code && issue.source === address)) continue;
      report.issues.push(blocking(code, 'Ячейка не содержит пригодного числового результата.', {
        rowId: source.rowId, source: address, missingFields: [source.field],
      }));
    }
  }
}

function reference(report: Report, path: string): number | null {
  const cell = report.cellSources.find(source => source.field === path)?.cells.find(cell => cell.status === 'number');
  return numericCache(cell?.rawValue) ? Number(cell?.rawValue) : null;
}

function recheckControls(report: Report, spec: ImportSpecification, corrections: ImportCorrection[], changedPaths: ReadonlySet<string>) {
  const remove = (code: string) => { report.issues = report.issues.filter(issue => issue.code !== code); };
  const oreTotal = reference(report, 'Reference.OreRateKgPerTHm');
  const ores = report.basePeriod.ironOreMaterials;
  if (corrections.some(correction => correction.field === 'Amount' && correction.rowId?.includes('.ore.'))
    && oreTotal !== null && ores.every(material => material.amount !== null)) {
    remove('OreRateMismatch');
    if (Math.abs(ores.reduce((sum, material) => sum + material.amount!, 0) - oreTotal) > spec.constants.oreRateTolerance) {
      report.issues.push(blocking('OreRateMismatch', 'Сумма расходов ЖРМ отличается от контрольной строки 552 более чем на 0,15 кг/т.'));
    }
  }
  const temperature = number(report.basePeriod, 'HotMetalTemperatureC');
  const recorded = reference(report, 'Reference.HotMetalTemperatureC');
  if (changedPaths.has('HotMetalTemperatureC') && temperature !== null && recorded !== null) {
    remove('HotMetalTemperatureConflict');
    if (Math.abs(temperature - recorded) > spec.constants.temperatureTolerance) {
      report.issues.push({ severity: 'Warning', code: 'HotMetalTemperatureConflict', message: 'Источники температуры чугуна различаются. Использован лист «Шлак».' });
    }
  }
  const slag = ['CaO', 'SiO2', 'Al2O3', 'MgO', 'S', 'TiO2', 'MnO', 'FeO'].map(field => number(report.basePeriod, 'Slag.' + field));
  if ([...changedPaths].some(path => path.startsWith('Slag.')) && slag.every(value => value !== null)) {
    remove('SlagAnalysisSumCheck');
    if (slag.reduce((sum, value) => sum + value, 0) > spec.constants.slagAnalysisSumWarning) {
      report.issues.push({ severity: 'Warning', code: 'SlagAnalysisSumCheck', message: 'Сумма восьми компонентов шлака превышает 100,1%. Анализ не нормирован.' });
    }
  }
}

function validateDeclaredProxy(report: Report, spec: ImportSpecification) {
  const rowId = spec.constants.screeningsRowId;
  const declared = report.issues.some(issue => issue.code === 'AgglomerateScreeningsProxy')
    || report.cellSources.some(source => source.rowId === rowId && source.origin === 'assumption');
  if (!declared) return;
  const invalid = (message: string): never => { throw new Error('Условный состав отсева: ' + message); };
  const screenings = report.basePeriod.ironOreMaterials.find(material => material.rowId === rowId)!;
  const sources = report.basePeriod.ironOreMaterials.filter(material => spec.constants.proxySourceRowIds.includes(material.rowId) && (material.amount ?? 0) > 0);
  const total = sources.reduce((sum, material) => sum + material.amount!, 0);
  if (!sources.length || !Number.isFinite(total) || total <= 0) invalid('нет источников анализа.');
  const fields = spec.materials.find(material => material.rowId === rowId)!.composition;
  for (const { targetField } of fields) {
    const actual = number(screenings.composition, targetField);
    const weighted = sources.reduce((sum, material) => sum + material.amount! * (number(material.composition, targetField) ?? NaN), 0) / total;
    const path = `IronOreMaterials[${rowId}].Composition.${targetField}`;
    if (actual === null || !Number.isFinite(weighted) || Math.abs(actual - weighted) > 1e-9) invalid(`${targetField}: значение отличается от средневзвешенного.`);
    if (!report.cellSources.some(source => source.field === path && source.origin === 'assumption' && source.cells.length)) {
      invalid(`${targetField}: отсутствует происхождение допущения.`);
    }
  }
  if (!report.issues.some(issue => issue.code === 'AgglomerateScreeningsProxy')) {
    report.issues.push({ severity: 'Warning', code: 'AgglomerateScreeningsProxy', rowId, message: 'Условный состав отсева подтверждён источниками анализа.' });
  }
}

function applyProxy(report: Report, spec: ImportSpecification) {
  const rowId = spec.constants.screeningsRowId;
  const ores = report.basePeriod.ironOreMaterials;
  const target = ores.find(material => material.rowId === rowId);
  if (!target || !((target.amount ?? 0) > 0)) return;
  const prefix = `IronOreMaterials[${rowId}].Composition.`;
  const fields = spec.materials.find(material => material.rowId === rowId)!.composition;
  const originals = report.cellSources.filter(source => source.field.startsWith(prefix) && source.origin === 'source');
  if (originals.length !== fields.length || originals.some(source => source.cells.length !== 1 || source.cells[0].status !== 'blank')) return;
  const sources = ores.filter(material => spec.constants.proxySourceRowIds.includes(material.rowId) && (material.amount ?? 0) > 0);
  if (!sources.length || sources.some(material => !(number(material.composition, 'Fe')! > 0)
    || fields.some(({ targetField }) => {
      const value = number(material.composition, targetField);
      return value === null || value < 0 || value > 100;
    }) || report.issues.some(issue => issue.severity === 'Blocking' && issue.rowId === material.rowId))) return;
  const total = sources.reduce((sum, material) => sum + material.amount!, 0);
  if (!Number.isFinite(total) || total <= 0) return;
  const control = report.cellSources.filter(source => source.field === 'Reference.AgglomerateRateKgPerTHm');
  if (control.length !== 1 || control[0].cells.length !== 1) {
    throw new Error('Для условного состава отсева требуется источник контрольного расхода агломерата.');
  }
  const recorded = reference(report, 'Reference.AgglomerateRateKgPerTHm');
  if (recorded !== null && Math.abs(total - recorded) > spec.constants.oreRateTolerance) {
    const [cell] = control[0].cells;
    report.issues.push(blocking('AgglomerateRateMismatch', 'Источники условного отсева не совпадают с итогом агломерата.', {
      rowId, source: `${cell.sheet}!${cell.address}`,
    }));
    return;
  }
  for (const field of fields) {
    const path = prefix + field.targetField;
    const original = originals.find(source => source.field === prefix + field.field);
    if (!original) throw new Error('Для условного состава отсева требуется источник каждого показателя анализа.');
    const cells = [...original.cells];
    for (const source of sources) {
      const materialPrefix = `IronOreMaterials[${source.rowId}]`;
      for (const tracePath of [materialPrefix + '.Amount', materialPrefix + '.Composition.' + field.targetField]) {
        const traces = report.cellSources.filter(trace => trace.field === tracePath);
        if (traces.length !== 1) throw new Error('Для условного состава отсева требуются однозначные источники анализа и расхода.');
        cells.push(...traces[0].cells);
      }
    }
    const key = Object.keys(target.composition).find(key => key.toLowerCase() === field.targetField.toLowerCase()) ?? field.targetField;
    target.composition[key] = sources.reduce((sum, source) => sum + source.amount! * number(source.composition, field.targetField)!, 0) / total;
    report.cellSources = report.cellSources.filter(source => source.field !== path);
    report.cellSources.push({ field: path, rowId, origin: 'assumption', unit: field.unit, cells });
  }
  report.issues = report.issues.filter(issue => issue.code !== 'MissingChemicalAnalysis' || issue.rowId !== rowId);
  report.issues.push({
    severity: 'Warning', code: 'AgglomerateScreeningsProxy', rowId, materialName: target.name,
    source: originals.flatMap(source => source.cells.map(cell => `${cell.sheet}!${cell.address}`)).join('; '),
    message: 'Принято допущение: использован средневзвешенный состав расходуемых агломератов.',
  });
}

type FilePreview = { format: 'json' | 'xlsx'; months: MonthPreview[] };

export async function readReportFile(file: File, spec: ImportSpecification): Promise<FilePreview> {
  if (file.size === 0 || file.size > spec.limits.maxFileBytes) throw new Error('Файл пуст или превышает 32 МиБ.');
  if (/\.json$/i.test(file.name)) {
    const report = readMonthlyJson(await file.text(), spec);
    return { format: 'json', months: [{ period: report.period, report, issues: report.issues }] };
  }
  if (!/\.xlsx$/i.test(file.name)) throw new Error('Выберите XLSX или месячный JSON.');
  const workbook = await readWorkbook(file, spec);
  const months = (workbook.periods as string[]).map(period => {
    try {
      const report: Report = previewMonth(workbook, period, spec);
      return { period, report, issues: report.issues };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось прочитать месяц.';
      return { period, report: null, issues: [blocking('IMPORT_FILE_INVALID', message)] };
    }
  });
  return { format: 'xlsx', months };
}

export function validateMonth(month: MonthPreview, spec: ImportSpecification, corrections: ImportCorrection[], proxy: boolean, format: 'json' | 'xlsx'): MonthPreview {
  if (!month.report) return month;
  // XLSX's preliminary parser permits 2100, but the server also validates
  // the month against the monthly JSON exchange format before persisting it.
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month.period)) {
    return { ...month, issues: [...month.issues, blocking('IMPORT_FILE_INVALID', 'Для сохранения отчёта требуется месяц 2000–2099 гг.')] };
  }
  const report = structuredClone(month.report);
  try {
    if (format === 'json') {
      recheck(report, spec, new Set());
      validateDeclaredProxy(report, spec);
    }
    const changedPaths = new Set<string>();
    const changedRows = new Set<string>();
    if (corrections.length) {
      const targets = correctionTargets(spec);
      for (const correction of corrections) {
        const target = targets.find(item => item.field === correction.field && item.rowId === correction.rowId)!;
        setCorrection(report, target, correction, spec);
        changedPaths.add(target.path);
        if (target.field === 'Composition.ZnO') changedPaths.add(target.path.slice(0, -3) + 'Zn');
        if (target.rowId) changedRows.add(target.rowId);
      }
      report.issues = report.issues.flatMap(issue => {
        if (issue.code === 'MissingChemicalAnalysis' && issue.rowId && changedRows.has(issue.rowId)) return [];
        if (!recoverable.has(issue.code)) return [issue];
        if (issue.missingFields?.length) {
          const missingFields = issue.missingFields.filter(field => !changedPaths.has(field)
            && !(issue.rowId && issueTargets({ ...issue, missingFields: [field], source: '' }, report, targets)
              .some(target => changedPaths.has(target.path))));
          return missingFields.length ? [{ ...issue, missingFields }] : [];
        }
        const affected = report.cellSources.filter(source => source.cells.some(cell => issue.source === `${cell.sheet}!${cell.address}`));
        return affected.length && affected.every(source => changedPaths.has(source.field)) ? [] : [issue];
      });
      recheckControls(report, spec, corrections, changedPaths);
      recheck(report, spec, changedPaths);
      validateDeclaredProxy(report, spec);
    }
    if (proxy && !corrections.some(correction => correction.rowId === spec.constants.screeningsRowId && correction.field.startsWith('Composition.'))
      && !report.issues.some(issue => issue.code === 'AgglomerateScreeningsProxy')) {
      applyProxy(report, spec);
    }
    recheck(report, spec, changedPaths);
    validateDeclaredProxy(report, spec);
    if (!proxy && report.cellSources.some(source => source.origin === 'assumption')) {
      report.issues.push(blocking('IMPORT_ASSUMPTION_NOT_ACCEPTED', 'Файл содержит условный состав. Для импорта требуется явное согласие.'));
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Не удалось проверить месяц.';
    report.issues.push(blocking('IMPORT_FILE_INVALID', message));
  }
  return { ...month, report, issues: report.issues };
}
