import test from 'node:test';
import assert from 'node:assert/strict';
import { fullFixture, fullInput, inputSnapshot, roleTokens, success } from './full-variant-data.mjs';
import { importFixture } from './imports-helper.mjs';
import { referenceInput, referenceCalculation } from './reference-input.mjs';

const payload = row => JSON.parse(row.snapshotJson);
const settings = data => ({ coefficients: data.coefficients, limits: data.limits });
const defaultsQuery = `{referenceDefaultSettings{id coefficients{version coke{key value} productivity{key value}}
  limits{minViscosity1450 normalViscosity1450 maxViscosity1450 maxGradient7To25 maxGradient1400To1500 dustFeOPct}}}`;
const evidenceQuery = `query($id:Int!){calcVariantById(variantId:$id){revision snapshotJson calculation{modelVersion inputHash resultJson}}
  variantHistory(variantId:$id){revision operation snapshotJson calculation{modelVersion inputHash resultJson}}}`;

test('FE-DEFAULTS-01: both roles receive the entire reference preset only in new projects from imports', async t => {
  const auth = await roleTokens();
  for (const role of ['user', 'admin']) await t.test(role, async t => {
    // Delete children before importFixture removes its immutable source and private furnace.
    const f = fullFixture(t, auth[role]);
    const imports = importFixture(t);
    const bfId = await imports.furnace(auth.admin);
    const imported = await imports.post({ bfId, token: auth[role], periods: ['2008-01'] });
    assert.equal(imported.status, 200, JSON.stringify(imported.body));
    const id = imported.body.months[0].variantId;
    const original = await f.read(id);
    const originalData = payload(original);
    const before = await success(evidenceQuery, { id }, auth[role]);
    const preset = (await success(defaultsQuery, {}, auth[role])).referenceDefaultSettings;
    assert.equal(preset.id, 'reference-default-v1');
    assert.equal(preset.coefficients.coke.find(x => x.key === 'NaturalGasReplacement').value, 0.7);
    assert.deepEqual(originalData.coefficients.coke, []);
    assert.equal(originalData.limits.dustFeOPct, null);

    const project = await f.project(id);
    const sibling = await f.project(id);
    const data = payload(project);
    assert.deepEqual(settings(data), settings(preset), 'all coefficient keys/values and all diagnostic limits match the server preset');
    assert.deepEqual(data.baseline, originalData.baseline, 'measured, missing and zero factual inputs survive exactly');
    assert.deepEqual(data.values, originalData.values, 'measured provenance is not replaced by settings');
    assert.equal(project.isImport, false);
    assert.equal(project.parentId, id);
    assert.deepEqual(payload(await f.read(project.variantId)), data);

    const edited = inputSnapshot(data);
    edited.coefficients.version = 'user-after-import';
    edited.coefficients.coke.find(x => x.key === 'NaturalGasReplacement').value = 0.63;
    edited.coefficients.productivity.find(x => x.key === 'Oxygen').value = 2.3;
    edited.limits.maxViscosity1450 = 9.25;
    edited.projectInputs.coke.ashComposition.caO = 7.123456789;
    edited.projectInputs.ironOreMaterials[0].composition.fe = 58.123456789;
    const saved = await f.update(project, edited);
    const custom = settings(payload(saved));
    assert.deepEqual(settings(payload(await f.read(saved.variantId))), custom);
    const child = await f.project(saved.variantId);
    assert.deepEqual(settings(payload(child)), custom, 'branching from an edited project must not reapply defaults');
    assert.deepEqual(payload(await f.read(sibling.variantId)), payload(sibling), 'editing a sibling has no effect on nested settings or inputs');
    assert.deepEqual(await f.read(id), original);
    assert.deepEqual(await success(evidenceQuery, { id }, auth[role]), before, 'source revision, result, history and exact snapshot remain unchanged');
  });
});

test('FE-DEFAULTS-01: manual settings and user project edits survive calculation, save, read and further branching', async t => {
  const auth = await roleTokens();
  const f = fullFixture(t, auth.user);
  const baseInput = referenceInput();
  baseInput.periodKind = 'BASE'; baseInput.oreAmountMode = 'KG_PER_T_HM'; baseInput.projectInputs = null;
  baseInput.coefficients.version = 'custom-manual';
  baseInput.coefficients.coke.find(x => x.key === 'NaturalGasReplacement').value = 0.67;
  baseInput.limits.maxViscosity1450 = 11.25;
  const base = await f.add(fullInput(baseInput));
  const project = await f.project(base.variantId);
  const sibling = await f.project(base.variantId);
  assert.deepEqual(settings(payload(project)), settings(payload(base)), 'manual base settings are inherited without a preset reset');

  const edited = inputSnapshot(payload(project));
  edited.coefficients.version = 'custom-project';
  edited.coefficients.coke.find(x => x.key === 'NaturalGasReplacement').value = 0.64;
  edited.coefficients.productivity.find(x => x.key === 'Oxygen').value = 2.2;
  edited.limits.normalViscosity1450 = 4.25;
  edited.projectInputs.blast.naturalGasM3PerTHm += 10;
  let saved = await f.update(project, edited);
  const custom = settings(payload(saved));
  const reopened = await f.read(saved.variantId);
  assert.deepEqual(settings(payload(reopened)), custom);
  const calculationInput = inputSnapshot(payload(reopened));
  const result = (await success(referenceCalculation, { input: calculationInput }, auth.user)).calculatePeriodPair;
  assert.ok(Number.isFinite(result.calculatedProject.coke.rateKgPerTHm));
  // ResultJson uses numeric enums; the settings themselves must remain exact.
  const calculatedInput = JSON.parse(result.resultJson).inputSnapshot;
  assert.deepEqual(calculatedInput.coefficients, custom.coefficients);
  assert.deepEqual(calculatedInput.limits, custom.limits);
  assert.deepEqual(await f.read(saved.variantId), reopened, 'calculation does not write settings or a revision');
  const calculation = { modelVersion: result.modelVersion, inputHash: result.inputHash, resultJson: result.resultJson };
  saved = await f.update(saved, calculationInput, { calculation });
  assert.deepEqual(settings(payload(await f.read(saved.variantId))), custom);
  const stored = await success(evidenceQuery, { id: saved.variantId }, auth.user);
  assert.deepEqual(stored.calcVariantById.calculation, calculation);
  const child = await f.project(saved.variantId);
  assert.deepEqual(settings(payload(child)), custom);
  const changed = inputSnapshot(payload(saved));
  changed.coefficients.coke[0].value += 0.125;
  changed.limits.maxViscosity1450 += 1;
  await f.update(saved, changed);
  assert.deepEqual(settings(payload(await f.read(child.variantId))), custom);
  assert.deepEqual(payload(await f.read(sibling.variantId)), payload(sibling));
  assert.deepEqual(await f.read(base.variantId), base);
});
