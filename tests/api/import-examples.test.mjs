import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { graphql, document } from './helpers.mjs';
import { tokens, importFixture, ids, counts, sql, literal, origin } from './imports-helper.mjs';
import { inputSnapshot } from './full-variant-data.mjs';

const folder = new URL('../../examples/import/', import.meta.url);
const bytes = path => readFileSync(new URL(path, folder));
const load = path => JSON.parse(bytes(path));
const periods = ['2008-01', '2025-11', '2026-06'];
const equalData = (actual, expected, message) => assert.ok(isDeepStrictEqual(actual, expected), message);
const physical = value => Array.isArray(value) ? value.map(physical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).map(([key, child]) => [key.toLowerCase(), physical(child)])) : value;
const calculate = `mutation Calculate($input:ScenarioSnapshotV1Input!){calculatePeriodPair(input:$input){
  base{finalSlag{eta1450 slagTemperature}} project{finalSlag{eta1450 slagTemperature}}}}`;
const readQuery = `query($id:Int!){calcVariantById(variantId:$id){variantId userId bfId parentId isImport snapshotJson}}`;
async function call(query, variables, token) {
  const response = await graphql(query, variables, token);
  assert.equal(response.status, 200, 'GraphQL HTTP request succeeds.');
  assert.ok(!response.body.errors, 'GraphQL accepts the ready input without transformations.');
  return response.body.data;
}
const read = async (id, token) => (await call(readQuery, { id }, token)).calcVariantById;
function calculated(result, project) {
  const output = result.calculatePeriodPair;
  for (const period of [output.base, ...(project ? [output.project] : [])]) {
    assert.ok(period, 'The requested period has calculated outputs.');
    assert.ok(Number.isFinite(period.finalSlag.eta1450), 'Calculated viscosity is finite.');
    assert.ok(Number.isFinite(period.finalSlag.slagTemperature), 'Calculated slag temperature is finite.');
  }
  if (!project) assert.equal(output.project, null);
}

for (const role of ['user', 'admin']) test(`IMP-EXAMPLES-01 API ${role}: ready XLSX/JSON replay, original protection and exact monthly calculation variables`, async t => {
  const auth = await tokens(), fixture = importFixture(t), bfId = await fixture.furnace(auth.admin), token = auth[role];
  const owner = role === 'user' ? -1 : -2;
  const workbook = bytes('monthly-xlsx/monthly-control.xlsx');
  const noConsent = await fixture.post({ bfId, token, bytes: workbook, proxy: false });
  assert.equal(noConsent.status, 422, 'The original workbook requires explicit proxy consent.');
  const first = await fixture.post({ bfId, token, bytes: workbook, name: 'monthly-control.xlsx' });
  assert.equal(first.status, 200); assert.equal(first.body.months.length, periods.length);
  assert.ok(first.body.months.every(month => !month.repeated));
  const originals = [];
  const preset = (await call(document('ReferenceDefaultSettings'), {}, token)).referenceDefaultSettings;
  for (const [index, period] of periods.entries()) {
    const original = await read(ids(first)[index], token);
    originals.push(original.snapshotJson);
    assert.equal(original.userId, owner); assert.equal(original.bfId, bfId); assert.equal(original.isImport, true);
    const snapshot = JSON.parse(original.snapshotJson);
    assert.equal(snapshot.coefficients.coke.length, 0); assert.equal(snapshot.coefficients.productivity.length, 0);
    assert.ok(Object.values(snapshot.limits).every(value => value === null), 'Ordinary monthly import does not silently apply settings.');
    const report = load(`monthly-json/monthly-${period}.json`);
    const originalAmount = report.BasePeriod.ProductivityTDay;
    const rejected = await fixture.post({ bfId, token, bytes: bytes(`monthly-json/monthly-${period}.json`),
      name: `monthly-${period}.json`, periods: [period], proxy: false });
    assert.equal(rejected.status, 422, 'Ready JSON still requires explicit consent for its embedded assumption.');
    const replay = await fixture.post({ bfId, token, bytes: bytes(`monthly-json/monthly-${period}.json`),
      name: `monthly-${period}.json`, periods: [period] });
    assert.equal(replay.status, 200); equalData(ids(replay), [original.variantId], 'JSON replay keeps the same workbook month ID.');
    assert.equal(replay.body.months[0].repeated, true);
    equalData(replay.body.months[0].report.BasePeriod, report.BasePeriod, 'Server reader accepts every ready JSON physical field.');
    equalData(replay.body.months[0].report.CellSources, report.CellSources, 'Server retains every ready JSON source/proxy field.');
    const variables = load(`calculation-inputs/monthly-${period}.variables.json`);
    equalData(variables.input.coefficients, preset.coefficients, 'Companion explicitly applies the real default coefficients.');
    equalData(variables.input.limits, preset.limits, 'Companion explicitly applies the real default limits.');
    const assumptions = report.CellSources.filter(source => source.Origin === 'assumption');
    assert.equal(variables.input.values.length, assumptions.length);
    assert.ok(variables.input.values.every(value => value.origin === 'ASSUMED' &&
      Number.isFinite(value.value) && value.reason), 'Ready calculation input preserves all assumed values and their reasons.');
    // Deliberately pass the file as-is; no inputSnapshot() or casing helper here.
    calculated(await call(calculate, variables, token), false);
    const beforeConflict = counts(bfId);
    const conflict = await fixture.post({ bfId, token, bytes: bytes(`monthly-json/monthly-${period}.json`),
      name: `monthly-${period}.json`, periods: [period], extra: { corrections: JSON.stringify([
        { period, field: 'ProductivityTDay', value: originalAmount + 1, reason: 'Explicit conflict demonstration; not a measured value.' },
      ]) } });
    assert.equal(conflict.status, 409); assert.equal(conflict.body.code, 'IMPORT_MONTH_CONFLICT');
    equalData(counts(bfId), beforeConflict, 'Conflict leaves all row counts unchanged.');
    assert.ok((await read(original.variantId, token)).snapshotJson === original.snapshotJson, 'Calculation and conflict preserve the original.');
  }
  const replay = await fixture.post({ bfId, token, bytes: workbook, name: 'monthly-control.xlsx' });
  assert.equal(replay.status, 200); equalData(ids(replay), ids(first), 'Workbook repeat returns all the same IDs.');
  assert.ok(replay.body.months.every(month => month.repeated));
  for (const [index, id] of ids(first).entries()) assert.ok((await read(id, token)).snapshotJson === originals[index], 'Every original is unchanged.');
});

async function restore(document, bfId, token) {
  const response = await fetch(`${origin()}/api/scenarios/import`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ bfId, document }), signal: AbortSignal.timeout(60_000),
  });
  assert.equal(response.status, 200, 'The real server accepts the ready scenario set.');
  return response.json();
}
function portableFurnace(t) {
  const id = Number(sql(`INSERT INTO "BlastFurnaces" ("BfName") VALUES (${literal(`example-portable-${randomUUID()}`)}) RETURNING "BfId";`).split('\n')[0]);
  t.after(() => sql(`BEGIN;
    DELETE FROM "VariantHistories" WHERE "VariantId" IN(SELECT "VariantId" FROM "CalcVariants" WHERE "BfId"=${id});
    DELETE FROM "CalcVariants" WHERE "BfId"=${id} AND "ParentId" IS NOT NULL;
    DELETE FROM "CalcVariants" WHERE "BfId"=${id};
    DELETE FROM "BlastFurnaces" WHERE "BfId"=${id};COMMIT;`));
  return id;
}
for (const role of ['user', 'admin']) test(`IMP-EXAMPLES-01 API ${role}: portable creates three new records, calculates base/project and repeat stays independent`, async t => {
  const auth = await tokens(), token = auth[role], bfId = portableFurnace(t);
  const sourceBytes = bytes('scenario-set/baseline-and-project.json');
  const source = JSON.parse(sourceBytes);
  const first = await restore(source, bfId, token);
  assert.equal(first.pairs.length, 2); assert.equal(first.pairs[0].projectId, null);
  assert.ok(first.pairs[1].projectId != null);
  const firstIds = first.pairs.flatMap(pair => [pair.baselineId, pair.projectId].filter(id => id != null));
  assert.equal(new Set(firstIds).size, 3);
  const originals = new Map();
  for (const [index, id] of firstIds.entries()) {
    const variant = await read(id, token); originals.set(id, variant.snapshotJson);
    assert.equal(variant.userId, role === 'user' ? -1 : -2); assert.equal(variant.bfId, bfId);
    const snapshot = JSON.parse(variant.snapshotJson);
    const expected = JSON.parse(source.pairs[index === 2 ? 1 : 0].variant.snapshotJson);
    const differences = (left, right, path = '') => {
      if (isDeepStrictEqual(left, right)) return [];
      // DTO serialization may expand an omitted optional field to explicit null.
      // Every source value stays exact; extra non-null/zero values still fail.
      if (right === undefined && left === null) return [];
      if (Array.isArray(left) && Array.isArray(right) && left.length !== right.length) return [path];
      if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return [path];
      return [...new Set([...Object.keys(left), ...Object.keys(right)])].flatMap(key => differences(left[key], right[key], `${path}.${key}`));
    };
    const changedFields = differences(physical(snapshot.baseline), physical(expected.baseline));
    assert.equal(changedFields.length, 0, `Restoration changed field paths: ${changedFields.join(', ')}`);
    equalData(snapshot.coefficients, expected.coefficients, 'Restoration preserves explicit coefficients.');
    const input = inputSnapshot(snapshot); delete input.source.portableOrigin;
    calculated(await call(calculate, { input }, token), index === 2);
    if (index === 2) {
      assert.equal(variant.parentId, first.pairs[1].baselineId);
      assert.equal(snapshot.source.sourceVariantId, first.pairs[1].baselineId);
    }
  }
  // Both ready GraphQL files are also executable without any normalization.
  for (const kind of ['baseline', 'project']) calculated(await call(calculate,
    load(`calculation-inputs/portable-${kind}.variables.json`), token), kind === 'project');
  const second = await restore(source, bfId, token);
  const secondIds = second.pairs.flatMap(pair => [pair.baselineId, pair.projectId].filter(id => id != null));
  assert.equal(secondIds.length, 3); assert.equal(new Set([...firstIds, ...secondIds]).size, 6);
  assert.equal(Number(sql(`SELECT count(*) FROM "CalcVariants" WHERE "BfId"=${bfId};`)), 6);
  for (const [id, before] of originals) assert.ok((await read(id, token)).snapshotJson === before, 'Repeat and calculation preserve each restored source.');
  equalData(bytes('scenario-set/baseline-and-project.json'), sourceBytes, 'The ready source file itself remains byte-exact.');
});
