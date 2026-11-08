import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { File } from 'node:buffer';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { installXmlAdapter } from './dom-adapter.mjs';
import { readWorkbook, previewMonth } from '../../Soft/AglomSlagServer/wwwroot/xlsx-preview.js';
import { displayObject } from '../../Soft/AglomSlagServer/wwwroot/state.js';

installXmlAdapter();
const root = fileURLToPath(new URL('../../', import.meta.url));
const folder = new URL('../../examples/import/', import.meta.url);
const load = path => JSON.parse(readFileSync(new URL(path, folder), 'utf8'));
const periods = ['2008-01', '2025-11', '2026-06'];
const book = readFileSync(new URL('monthly-xlsx/monthly-control.xlsx', folder));
const equalData = (actual, expected, message) => assert.ok(isDeepStrictEqual(actual, expected), message);
const flatten = (value, path = '', result = {}) => {
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) flatten(child, path ? `${path}.${key.toLowerCase()}` : key.toLowerCase(), result);
  } else result[path] = value;
  return result;
};
const trace = values => values.map(raw => {
  const source = displayObject(raw);
  return { field: source.field, rowId: source.rowId ?? null, origin: source.origin, ruleId: source.ruleId ?? null,
    unit: source.unit, cells: source.cells.map(cell => ({ sheet: cell.sheet, address: cell.address,
      rawValue: cell.rawValue ?? null, formula: cell.formula ?? null, hasFormula: cell.hasFormula, status: cell.status })) };
}).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

for (const period of periods) test(`IMP-EXAMPLES-01 browser: ready XLSX and monthly JSON all fields/provenance agree: ${period}`, async () => {
  assert.ok(process.env.FRONTEND_ORACLE_JSON, 'Use tests/frontend/run-checks.py for the C# specification.');
  const oracle = JSON.parse(readFileSync(process.env.FRONTEND_ORACLE_JSON, 'utf8'));
  const specification = oracle.specification;
  const report = load(`monthly-json/monthly-${period}.json`);
  const workbook = await readWorkbook(new File([book], 'monthly-control.xlsx'), specification);
  const preview = await previewMonth(workbook, period, specification, { useAgglomerateScreeningsProxy: true });
  const expected = displayObject(report);
  equalData(flatten(preview.basePeriod), flatten(expected.basePeriod), 'All physical inputs/nulls/material order match.');
  equalData(trace(preview.cellSources), trace(expected.cellSources), 'All source cells, caches, rules and assumptions match.');
  const controls = oracle.cases.find(item => item.period === period && item.proxy && !item.error && item.id === `${period}-True`);
  assert.ok(controls, 'The C# oracle includes this published workbook period.');
  equalData(flatten(report.BasePeriod), flatten(controls.report.basePeriod), 'Ready monthly JSON agrees with the real C# reader.');
  equalData(report.Provenance, controls.report.provenance, 'Ready JSON retains all legacy backend provenance.');
  assert.equal(report.SchemaVersion, 'aglocharge.monthly.v1');
  assert.equal(report.Period, period);
  assert.ok(!Object.keys(report).some(key => key.toLowerCase() === 'corrections'), 'The uploaded source has no Corrections audit.');
  assert.ok(!report.Issues.some(issue => issue.Severity === 'Blocking'), 'The accepted proxy source is importable.');
  assert.ok(report.CellSources.some(source => source.Origin === 'assumption'), 'Proxy remains explicit.');
  const blocked = await previewMonth(workbook, period, specification, { useAgglomerateScreeningsProxy: false });
  assert.ok(blocked.issues.some(issue => issue.severity === 'Blocking'), 'Original workbook requires consent.');

  const variables = load(`calculation-inputs/monthly-${period}.variables.json`);
  assert.equal(variables.input.periodKind, 'BASE');
  assert.equal(variables.input.oreAmountMode, 'KG_PER_T_HM');
  assert.ok(Object.hasOwn(variables.input.baseline.topGas, 'co2'));
  assert.ok(!Object.hasOwn(variables.input.baseline.topGas, 'cO2'));
  equalData(flatten(variables.input.baseline), flatten(displayObject(report.BasePeriod)), 'Companion preserves every measured input.');
  const assumed = report.CellSources.filter(source => source.Origin === 'assumption');
  assert.equal(variables.input.values.length, assumed.length);
  for (const source of assumed) assert.ok(variables.input.values.some(value =>
    value.path === `baseline.${source.Field}` && value.origin === 'ASSUMED' &&
    typeof value.value === 'number' && value.reason === source.RuleId), 'Every proxy field retains value and reason.');
});

test('IMP-EXAMPLES-01 static: ready portable pairs preserve the published source and contain no foreign authority', () => {
  equalData(book, readFileSync(new URL('../fixtures/ref03/monthly-control.xlsx', import.meta.url)), 'Workbook is the exact published control fixture.');
  const source = JSON.parse(readFileSync(new URL('../../Soft/DBStructure/SeedData/SlagMode/V1/historical-base-input.json', import.meta.url), 'utf8'));
  const document = load('scenario-set/baseline-and-project.json');
  assert.equal(document.format, 'aglom-scenario-set'); assert.equal(document.version, 1); assert.equal(document.pairs.length, 2);
  const snapshots = document.pairs.map(pair => JSON.parse(pair.variant.snapshotJson));
  equalData(snapshots[0].baseline, source.baseline, 'Every portable baseline measurement is unchanged.');
  equalData(snapshots[0].coefficients, source.coefficients, 'Portable coefficients match the published full source.');
  equalData(snapshots[0].limits, source.limits, 'Portable diagnostic limits match the published full source.');
  for (const [index, pair] of document.pairs.entries()) {
    assert.equal(pair.variant.calculation, null);
    assert.ok(!['variantId', 'userId', 'bfId', 'parentId'].some(key => Object.hasOwn(pair.variant, key)));
    const snapshot = snapshots[index];
    assert.ok(!['sourceVariantId', 'comparisonBaseVariantId', 'batchId'].some(key => snapshot.source[key] != null));
    assert.ok(snapshot.baseline.ironOreMaterials.concat(snapshot.baseline.fluxes).every(row => row.componentGuideId == null));
    const variables = load(`calculation-inputs/portable-${index ? 'project' : 'baseline'}.variables.json`);
    equalData(flatten(variables.input.baseline), flatten(snapshot.baseline), 'Portable ready variables preserve baseline.');
  }
  const project = snapshots[1];
  assert.equal(project.periodKind, 'project'); assert.equal(project.oreAmountMode, 'fraction');
  const sum = source.baseline.ironOreMaterials.reduce((value, row) => value + row.amount, 0);
  for (const [index, row] of project.projectInputs.ironOreMaterials.entries()) {
    assert.ok(row.amount === source.baseline.ironOreMaterials[index].amount / sum, 'Project fractions derive solely from factual quantities.');
  }
  for (const [section, key] of [['blast', 'flowM3Min'], ['hotMetal', 's'], ['coke', 'rateKgPerTHm']])
    assert.ok(!Object.hasOwn(project.projectInputs[section], key), 'Predicted project outputs are excluded.');
});

test('IMP-EXAMPLES-01 privacy: public ready files survive clone; future private data are ignored', () => {
  const paths = (url, prefix = '') => readdirSync(url, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
    ? entry.name === 'private' ? [] : paths(new URL(`${entry.name}/`, url), `${prefix}${entry.name}/`)
    : [`examples/import/${prefix}${entry.name}`]);
  const examples = paths(folder);
  assert.equal(examples.length, 11);
  for (const path of examples) {
    const result = spawnSync('git', ['check-ignore', '--no-index', '--quiet', '--', path], { cwd: root });
    assert.equal(result.status, 1, `Public example must not be ignored: ${path}`);
  }
  assert.equal(spawnSync('git', ['check-ignore', '--no-index', '--quiet', '--', 'examples/import/private/future.json'], { cwd: root }).status, 0);
  assert.equal(execFileSync('git', ['ls-files', '--', 'examples/import/private/'], { cwd: root, encoding: 'utf8' }).trim(), '');
});
