import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { allVariantItems, graphqlWithCurrentVersion as graphql, expectErrors, fixture, componentInput, example, operation } from './helpers.mjs';
import { snapshot, fullInput, fullFixture, fullAdd, fullUpdate, fullFields, projectCreate, success,
  inputSnapshot, storageSnapshot, roleTokens } from './full-variant-data.mjs';

const payload = row => JSON.parse(row.snapshotJson);

test('REF-02: full typed snapshot round-trips exact doubles/null/zero and remains listed with nullable legacy projection', async t => {
  const f = fullFixture(t);
  const input = fullInput();
  const created = await f.add(input);
  assert.ok(created.variantId > 0);
  assert.equal(created.userId, -2);
  assert.equal(created.isImport, false);
  assert.deepEqual(payload(created), storageSnapshot(input.snapshot));
  const read = await f.read(created.variantId);
  assert.deepEqual(payload(read), storageSnapshot(input.snapshot));
  assert.equal(read.snapshot.baseline.productivityTDay, input.snapshot.baseline.productivityTDay);
  assert.equal(read.snapshot.baseline.coke.ashPct, input.snapshot.baseline.coke.ashPct);
  assert.equal(read.cokeConsumption, null);
  assert.equal(read.cokeSContent, 0);
  assert.equal(read.slagSContent, null);
  assert.equal(read.ciSContent, null);
  assert.deepEqual(read.componentVariants, []);
  const listed = (await allVariantItems({ bfId: created.bfId })).find(x => x.variantId === created.variantId);
  assert.ok(listed); assert.equal(listed.revision, read.revision);
  assert.deepEqual(await f.read(listed.variantId), read);
  assert.equal(read.snapshot.oreAmountMode, 'KG_PER_T_HM');

  const updated = inputSnapshot(payload(read));
  updated.baseline.productivityTDay = 2345.678901234567;
  updated.baseline.coke.ashPct = 0;
  updated.baseline.coke.sulfurPct = null;
  const saved = await f.update(read, updated);
  assert.equal(saved.saveTime, created.saveTime);
  assert.deepEqual(payload(saved), storageSnapshot(updated));
  assert.deepEqual(payload(await f.read(read.variantId)), storageSnapshot(updated));
  assert.equal(saved.cokeSContent, null);
});

test('REF-02: two branches and child of child keep immediate parents, frozen baseline and independent inputs/settings', async t => {
  const f = fullFixture(t);
  const base = await f.add();
  const b = payload(base).baseline;
  const total = b.ironOreMaterials.reduce((sum, row) => sum + row.amount, 0);
  const first = await f.project(base.variantId);
  const second = await f.project(base.variantId);
  const firstData = payload(first);
  assert.equal(first.parentId, base.variantId);
  assert.equal(first.bfId, base.bfId);
  assert.equal(first.calcDate, base.calcDate);
  assert.equal(first.userId, -2);
  assert.equal(first.isImport, false);
  assert.equal(firstData.source.sourceVariantId, base.variantId);
  assert.equal(firstData.source.comparisonBaseVariantId, base.variantId);
  assert.equal(firstData.periodKind, 'project');
  assert.equal(firstData.oreAmountMode, 'fraction');
  assert.deepEqual(firstData.baseline, b);
  assert.deepEqual(firstData.projectInputs.fluxes, b.fluxes);
  for (const [i, ore] of firstData.projectInputs.ironOreMaterials.entries()) {
    assert.equal(ore.amount, b.ironOreMaterials[i].amount / total);
    assert.deepEqual(ore.composition, b.ironOreMaterials[i].composition);
  }
  for (const derived of ['productivityTDay', 'slagRateKgPerTHm', 'topGas', 'slag']) assert.equal(Object.hasOwn(firstData.projectInputs, derived), false);
  assert.equal(first.cokeConsumption, null);
  assert.equal(first.ciSContent, null);
  const edited = inputSnapshot(firstData);
  edited.projectInputs.ironOreMaterials[0].amount += 5e-7; // valid tolerance, deliberately not an exact sum of one
  edited.projectInputs.ironOreMaterials[0].composition.fe = 59.12345678901234;
  edited.projectInputs.coke.ashComposition.caO = 8.1234567890123;
  edited.coefficients.coke[0].value = -1.2345678901234;
  const updated = await f.update(first, edited);
  assert.equal(updated.saveTime, first.saveTime);
  const child = await f.project(first.variantId);
  const childData = payload(child);
  assert.equal(child.parentId, first.variantId);
  assert.equal(childData.source.comparisonBaseVariantId, base.variantId);
  assert.deepEqual(childData.baseline, b);
  assert.deepEqual(childData.projectInputs, payload(updated).projectInputs);
  assert.deepEqual(childData.coefficients, payload(updated).coefficients);
  // Exact equality catches a second normalization, even if the fractions are already close to one.
  assert.deepEqual(childData.projectInputs.ironOreMaterials.map(x => x.amount), payload(updated).projectInputs.ironOreMaterials.map(x => x.amount));

  const baseEdit = inputSnapshot(payload(base));
  baseEdit.baseline.ironOreMaterials[0].composition.fe = 1;
  baseEdit.coefficients.coke[0].value = 99;
  await f.update(base, baseEdit);
  const parentEdit = inputSnapshot(payload(updated));
  parentEdit.projectInputs.ironOreMaterials[0].composition.fe = 2;
  parentEdit.projectInputs.coke.ashComposition.caO = 3;
  parentEdit.coefficients.coke[0].value = 4;
  await f.update(first, parentEdit);
  assert.deepEqual(payload(await f.read(child.variantId)), childData);
  assert.deepEqual(payload(await f.read(second.variantId)).baseline, b);
  assert.equal(payload(await f.read(second.variantId)).projectInputs.ironOreMaterials[0].composition.fe, b.ironOreMaterials[0].composition.fe);
  assert.equal(payload(await f.read(second.variantId)).coefficients.coke[0].value, payload(base).coefficients.coke[0].value);
});

test('REF-02: full save refuses missing snapshot and changing frozen base, validates without partial writes', async t => {
  const f = fullFixture(t);
  const base = await f.add();
  const project = await f.project(base.variantId);
  const before = await f.read(project.variantId);
  expectErrors(await graphql(fullUpdate, { id: project.variantId, input: { ...example('AddCalcVariant').input, bfId: -1 } }), { code: 'VALIDATION_FAILED' });
  const invalids = [
    data => { data.baseline.coke.ashPct = 13; },
    data => { data.schemaVersion = 999; },
    data => { data.projectInputs.ironOreMaterials[0].rowId = data.projectInputs.fluxes[0].rowId; },
    data => { data.projectInputs.ironOreMaterials[0].amount = 0.9; },
    data => { data.projectInputs.coke.ashComposition.fe = 101; },
    data => { data.projectInputs.fluxes[0].amount = -1; },
    data => { data.values = [{ path: 'x', origin: 'ASSUMED', value: null, reason: null }]; },
  ];
  for (const invalidate of invalids) {
    const data = inputSnapshot(payload(before)); invalidate(data);
    expectErrors(await graphql(fullUpdate, { id: project.variantId, input: fullInput(data) }), { code: 'VALIDATION_FAILED' });
    assert.deepEqual(await f.read(project.variantId), before);
  }
  for (const amount of [null, 0]) {
    const data = snapshot(); data.baseline.ironOreMaterials.forEach(x => { x.amount = amount; });
    const incomplete = await f.add(fullInput(data));
    expectErrors(await graphql(projectCreate, { id: incomplete.variantId, name: 'must-not-create' }), { code: 'VALIDATION_FAILED' });
    assert.deepEqual((await success('query($id:Int!){calcVariantById(variantId:$id){children{variantId}}}', { id: incomplete.variantId })).calcVariantById.children, []);
  }
});

test('REF-02: legacy source converts explicit command only; guide edits cannot mutate material snapshots', async t => {
  const p = fullFixture(t); // child cleanup is registered before legacy source cleanup.
  const f = fixture(t);
  const guide = await f.guide();
  const legacy = await f.variant(-1, [componentInput(guide, { consumption: 1234.567 })]);
  const first = await p.project(legacy.variantId);
  const state = payload(first);
  assert.equal(state.baseline.coke.rateKgPerTHm, legacy.cokeConsumption);
  assert.equal(state.baseline.blast.flowM3Min, null);
  assert.equal(state.projectInputs.ironOreMaterials[0].amount, 1);
  assert.equal(state.values[0].origin, 'legacyUnknown');
  assert.equal((await p.read(legacy.variantId)).snapshotJson, null);
  await operation('UpdateComponentGuide', { componentId: guide.componentId, input: { ...example('UpdateComponentGuide').input, componentName: 'edited guide', feContent: 1 } });
  assert.deepEqual(payload(await p.read(first.variantId)), state);
});

test('REF-02: source access and server owner/IDs ignore client metadata spoofing', async t => {
  const auth = await roleTokens();
  const admin = fullFixture(t, auth.admin);
  const user = fullFixture(t, auth.user);
  const privateBase = await admin.add();
  const spoof = snapshot(); spoof.source.sourceVariantId = privateBase.variantId; spoof.source.comparisonBaseVariantId = privateBase.variantId; spoof.source.kind = 'variant';
  const own = await user.add(fullInput(spoof, { userId: -2 }));
  assert.equal(own.userId, -1); assert.equal(own.isImport, false); assert.ok(own.variantId > 0); assert.notEqual(own.variantId, privateBase.variantId);
  assert.equal(payload(own).source.sourceVariantId, null); assert.equal(payload(own).source.comparisonBaseVariantId, null);
  for (const id of [privateBase.variantId, 2147483647]) {
    const response = await graphql(projectCreate, { id, name: `denied-${randomUUID()}` }, auth.user);
    expectErrors(response, { code: 'REFERENCE_NOT_FOUND' });
    assert.equal(response.body.data, null);
  }
  const project = await user.project(own.variantId);
  assert.equal(project.userId, -1); assert.equal(project.parentId, own.variantId); assert.equal(project.isImport, false);
  const importedFlag = fullInput(snapshot(), { isImport: true });
  expectErrors(await graphql(fullAdd, { input: importedFlag }, auth.user), { code: 'VALIDATION_FAILED' });
});


test('REF-02: published full-save and CreateProjectVariant documents execute with their examples', async t => {
  const f = fullFixture(t);
  const variables = example('AddCalcVariant.full');
  variables.input.bfId = -1;
  variables.input.variantName = `published-full-${randomUUID()}`;
  const saved = (await operation('AddCalcVariant', variables)).addCalcVariant;
  f.ids.push(saved.variantId);
  assert.equal(JSON.parse(saved.snapshotJson).baseline.productivityTDay, variables.input.snapshot.baseline.productivityTDay);
  const created = (await operation('CreateProjectVariant', { ...example('CreateProjectVariant'), sourceVariantId: saved.variantId })).createProjectVariant;
  f.ids.push(created.variantId);
  assert.equal(created.parentId, saved.variantId);
  assert.equal(created.snapshot.periodKind, 'PROJECT');
  assert.equal(JSON.parse(created.snapshotJson).oreAmountMode, 'fraction');
});
