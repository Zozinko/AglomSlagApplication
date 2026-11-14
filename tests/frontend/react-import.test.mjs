import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { installXmlAdapter } from './dom-adapter.mjs';

const modules = new URL('../../Soft/Frontend/lib/', import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    const extension = context.parentURL?.startsWith(modules) && /^\.\/import-[a-z-]+$/.test(specifier) ? '.ts' : '';
    return next(specifier + extension, context);
  },
});
const { importForm } = await import(modules + 'import-api.ts');
const { correctionTargets, physicalValue } = await import(modules + 'import-preview.ts');
const { readReportFile, validateMonth } = await import(modules + 'import-validation.ts');

installXmlAdapter();
assert.ok(process.env.FRONTEND_ORACLE_JSON, 'Run tests/frontend/run-checks.py for the independent C# oracle.');
const { specification, cases } = JSON.parse(readFileSync(process.env.FRONTEND_ORACLE_JSON, 'utf8'));
const examples = new URL('../../examples/import/', import.meta.url);
const read = path => readFileSync(new URL(path, examples));
const file = (bytes, name) => new File([bytes], name);
const book = file(read('monthly-xlsx/monthly-control.xlsx'), 'monthly-control.xlsx');
const workbook = await readReportFile(book, specification);
const find = period => workbook.months.find(month => month.period === period);
const check = (period, proxy, corrections = []) => validateMonth(find(period), specification, corrections, proxy, 'xlsx');
const screenings = specification.constants.screeningsRowId;

function flattened(value, path = '', output = {}) {
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      flattened(child, path ? `${path}.${key.toLowerCase()}` : key.toLowerCase(), output);
    }
  } else {
    output[path] = value;
  }
  return output;
}

function diagnostics(issues) {
  return issues.map(issue => ({
    severity: issue.severity, code: issue.code, rowId: issue.rowId ?? null,
    source: issue.source ?? '', missingFields: issue.missingFields ?? [],
  })).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
}

for (const period of ['2008-01', '2025-11', '2026-06']) {
  test(`React import reads all C# physical values and diagnostics for XLSX and JSON in ${period}`, async () => {
    const [allowed, blocked] = [true, false].map(proxy => check(period, proxy));
    const expected = cases.find(item => item.id === `${period}-True`).report;
    const expectedBlocked = cases.find(item => item.id === `${period}-False`).report;
    assert.deepEqual(flattened(allowed.report.basePeriod), flattened(expected.basePeriod));
    assert.deepEqual(diagnostics(allowed.issues), diagnostics(expected.issues));
    assert.deepEqual(flattened(blocked.report.basePeriod), flattened(expectedBlocked.basePeriod));
    // The raw C# workbook reader describes each missing chemical once.
    // ImportService also runs MonthlyReportJson.Validate before saving.
    assert.deepEqual(diagnostics(blocked.issues), diagnostics([
      ...expectedBlocked.issues,
      { severity: 'Blocking', code: 'MissingChemicalAnalysis', rowId: screenings, missingFields: ['IronAnalysis'] },
      { severity: 'Blocking', code: 'MissingChemicalAnalysis', rowId: screenings, missingFields: ['CompleteAnalysis'] },
    ]));

    const name = `monthly-${period}.json`;
    const parsed = await readReportFile(file(read(`monthly-json/${name}`), name), specification);
    const [jsonMonth] = parsed.months;
    const jsonAccepted = validateMonth(jsonMonth, specification, [], true, 'json');
    const jsonBlocked = validateMonth(jsonMonth, specification, [], false, 'json');
    assert.deepEqual(flattened(jsonAccepted.report.basePeriod), flattened(expected.basePeriod));
    assert.deepEqual(diagnostics(jsonAccepted.issues), diagnostics(expected.issues));
    assert.deepEqual(jsonBlocked.issues.filter(issue => issue.severity === 'Blocking').map(issue => issue.code),
      ['IMPORT_ASSUMPTION_NOT_ACCEPTED']);
  });
}

test('manual analysis stays explicit, incomplete corrections stay blocked, and multipart keeps the unchanged file', async () => {
  const period = '2008-01';
  const analysis = specification.materials.find(material => material.rowId === screenings).composition;
  const corrections = analysis.map(({ field }) => ({
    period, field: 'Composition.' + field, rowId: screenings, value: field === 'Fe' ? 60 : field === 'ZnO' ? 1.2 : 0,
    reason: 'Контрольный ввод',
  }));
  const scalar = { period, field: 'ProductivityTDay', value: 3400, reason: 'Проверка смены значения' };
  assert.ok(check(period, true, corrections.slice(0, 1)).issues.some(issue => issue.code === 'MissingChemicalAnalysis'));
  const accepted = check(period, true, [scalar, ...corrections]);
  assert.equal(accepted.issues.some(issue => issue.severity === 'Blocking' || issue.code === 'AgglomerateScreeningsProxy'), false);
  const targets = correctionTargets(specification);
  const zinc = targets.find(target => target.rowId === screenings && target.field === 'Composition.ZnO');
  assert.equal(physicalValue(accepted.report, zinc), 1.2 * 65.38 / (65.38 + 15.999));
  assert.equal(physicalValue(find(period).report, zinc), null);
  assert.deepEqual(accepted.report.cellSources, find(period).report.cellSources);
  const multipart = importForm(book, 42, [period], true, [scalar, ...corrections]);
  assert.deepEqual([...multipart.keys()], ['file', 'bfId', 'periods', 'useAgglomerateScreeningsProxy', 'corrections']);
  assert.equal(multipart.get('file').name, 'monthly-control.xlsx');
  assert.deepEqual(Buffer.from(await multipart.get('file').arrayBuffer()), read('monthly-xlsx/monthly-control.xlsx'));
  assert.equal(multipart.get('bfId'), '42');
  assert.equal(multipart.get('periods'), '["2008-01"]');
  assert.equal(multipart.get('useAgglomerateScreeningsProxy'), 'true');
  assert.deepEqual(JSON.parse(multipart.get('corrections')), [scalar, ...corrections]);
  assert.equal(importForm(book, 42, [period], false, []).has('corrections'), false);
});

test('monthly JSON distinguishes invalid values in and outside the correction map and rejects duplicate fields', async () => {
  const source = read('monthly-json/monthly-2008-01.json').toString('utf8');
  const invalid = JSON.parse(source);
  invalid.BasePeriod.Slag.CaO = 101;
  const changed = await readReportFile(file(JSON.stringify(invalid), 'monthly.json'), specification);
  assert.ok(changed.months[0].issues.some(issue => issue.code === 'InvalidNumericRange' && issue.missingFields.includes('Slag.CaO')));
  const edit = { period: '2008-01', field: 'Slag.CaO', value: 40, reason: 'Исправление диапазона' };
  const validated = validateMonth(changed.months[0], specification, [edit], true, 'json');
  assert.equal(validated.issues.some(issue => issue.severity === 'Blocking'), false);
  assert.equal(validated.report.basePeriod.Slag.CaO, 40);
  invalid.BasePeriod.IronOreMaterials[0].MoisturePct = 101;
  await assert.rejects(() => readReportFile(file(JSON.stringify(invalid), 'monthly.json'), specification), /MoisturePct.*диапазона/);
  await assert.rejects(() => readReportFile(file(source.replace(/^{/, '{"schemaversion":"aglocharge.monthly.v1",'), 'duplicate.json'), specification),
    /повтор JSON-поля/);
});
