import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allVariantItems } from './helpers.mjs';
import { fullRead, inputSnapshot, roleTokens, success } from './full-variant-data.mjs';
import { referenceCalculation, referenceInput } from './reference-input.mjs';

const golden = JSON.parse(readFileSync(new URL('../fixtures/ref05/reference-golden.json', import.meta.url), 'utf8'))
  .cases.find(x => x.caseId === 'historical-json/unchanged');

// Compare the entire independent Core numeric tree, including both full curves.
function compareNumbers(expected, actual, path = 'base') {
  if (typeof expected === 'number') {
    assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= 1e-10 * Math.max(1, Math.abs(expected)), `${path}: ${actual} != ${expected}`);
  } else if (Array.isArray(expected)) {
    assert.equal(actual?.length, expected.length, `${path} complete array`);
    expected.forEach((value, index) => compareNumbers(value, actual[index], `${path}[${index}]`));
  } else if (expected && typeof expected === 'object') {
    for (const [key, value] of Object.entries(expected)) {
      const alias = { Item1: 'temperatureC', Item2: 'viscosityPoise' }[key] ?? key;
      const found = Object.keys(actual ?? {}).find(k => k.toLowerCase() === alias.toLowerCase());
      assert.ok(found, `${path}.${alias} present`);
      compareNumbers(value, actual[found], `${path}.${alias}`);
    }
  }
}

test('FE-DEMO-01: both full SlagMode demo roots calculate BASE against independent original-Core golden without saving', async () => {
  const { user, admin } = await roleTokens();
  const read = async (id, token) => (await success(fullRead.replace('componentVariants { componentId }', 'calculation { resultJson } componentVariants { componentId }'), { id }, token)).calcVariantById;
  for (const [id, owner, token] of [[-101, -1, user], [-102, -2, admin], [-101, -1, admin]]) {
    const before = await read(id, token);
    assert.equal(before.userId, owner);
    assert.equal(before.parentId, null);
    assert.equal(before.isImport, false);
    assert.match(before.variantName, /Демонстрационный SlagMode V1/);
    assert.equal(Date.parse(before.saveTime), Date.parse('2026-11-08T00:00:00Z'));
    assert.equal(Date.parse(before.calcDate), Date.parse(before.saveTime));
    assert.equal(before.revision, 1);
    assert.equal(before.calculation, null);
    const stored = JSON.parse(before.snapshotJson);
    assert.ok(Object.hasOwn(stored.baseline.topGas, 'cO2'));
    assert.equal(stored.source.kind, 'manual');
    assert.match(stored.source.description, /Демонстрационный.*historical-json\/unchanged/);
    for (const key of ['sourceId', 'batchId', 'sourceVariantId', 'comparisonBaseVariantId']) assert.equal(stored.source[key] ?? null, null);
    const input = inputSnapshot(stored);
    const expected = referenceInput('historical-json/unchanged');
    assert.equal(input.periodKind, 'BASE'); assert.equal(input.oreAmountMode, 'KG_PER_T_HM');
    assert.equal(input.projectInputs, null);
    assert.deepEqual(input.baseline, expected.baseline);
    assert.deepEqual(input.coefficients, expected.coefficients);
    assert.deepEqual(input.limits, expected.limits);
    assert.ok([...input.baseline.ironOreMaterials, ...input.baseline.fluxes].every(row => row.componentGuideId === null));
    const result = (await success(referenceCalculation, { input }, token)).calculatePeriodPair;
    const canonical = JSON.parse(result.resultJson);
    compareNumbers(golden.baseResult, canonical.base);
    assert.equal(canonical.project, null); assert.equal(canonical.calculatedProject, null);
    assert.deepEqual(canonical.deltas, []);
    assert.deepEqual(await read(id, token), before, 'Calculation must not write input, result or revision');
    const rows = await allVariantItems({}, token);
    const demoIndex = rows.findIndex(x => x.variantId === id);
    assert.ok(demoIndex >= 0, 'Complete demo is listed');
    assert.ok(!rows.some(x => x.variantId === -1), 'Retired demo is absent from the list');
    if (token === admin)
      assert.ok(rows.findIndex(x => x.variantId === -2) > demoIndex, 'Complete demo precedes the retained legacy demo');
  }
  assert.equal(await read(-102, user), null);
  assert.deepEqual((await allVariantItems({}, user)).filter(x => x.variantId <= -100).map(x => [x.variantId, x.userId]), [[-101, -1]]);
  assert.deepEqual((await allVariantItems({}, admin)).filter(x => x.variantId <= -100).map(x => [x.variantId, x.userId]).sort((a, b) => b[0] - a[0]), [[-101, -1], [-102, -2]]);
});
