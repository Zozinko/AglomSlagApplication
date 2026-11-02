import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { allVariantItems, graphql, expectErrors } from './helpers.mjs';
import { fullInput, fullFixture, roleTokens, success } from './full-variant-data.mjs';
import { referenceCalculation, referenceInput } from './reference-input.mjs';
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`);
const calculation = async (input, token) => (await success(referenceCalculation, { input }, token)).calculatePeriodPair;
const list = async token => (await allVariantItems({}, token, 'variantId revision')).sort((a,b) => a.variantId-b.variantId);
const storedRead = `query($id:Int!){calcVariantById(variantId:$id){variantId revision snapshotJson calculation{modelVersion inputHash resultJson}}}`;

test('REF-05/07: authenticated pair calculation returns exact reference results, primary curves and canonical JSON without saving', async () => {
  const tokens = await roleTokens();
  for (const role of ['user', 'admin']) {
    const input = referenceInput(); const beforeInput = structuredClone(input); const beforeRows = await list(tokens[role]);
    const result = await calculation(input, tokens[role]);
    close(result.project.finalSlag.eta1450, 9.11764478775678);
    close(result.calculatedProject.coke.rateKgPerTHm, 481.09999999999997);
    close(result.calculatedProject.hotMetal.s, 0.019249749072761467);
    close(result.project.primarySlag.startMeltingTemperature, 1168.5863403993972);
    close(result.project.primarySlag.cohesiveZoneHeight, 1.400600493012052);
    assert.equal(result.project.finalSlag.polytherm.length, 21);
    assert.ok(result.project.primarySlag.polytherm.length > 10);
    assert.deepEqual(input, beforeInput);
    assert.deepEqual(await list(tokens[role]), beforeRows, 'calculate must not save or revise any variant');
    assert.equal(result.modelVersion, 'lavrov-core-1.26.09.03-r1'); assert.match(result.inputHash, /^[a-f0-9]{64}$/);
    assert.equal(result.inputSnapshot.periodKind, 'PROJECT');
    assert.equal(JSON.parse(result.resultJson).inputSnapshot.periodKind, 1, 'explicit server JSON has its own stable enum encoding');
    assert.ok(result.deltas.every(x => x.unit && Number.isFinite(x.delta)));
    assert.ok(result.diagnostics.some(x => x.code === 'REFERENCE_PHASE_CHECK_UNAVAILABLE'));
    assert.equal((await calculation(input, tokens[role])).resultJson, result.resultJson);
  }
});

test('REF-05: unchanged/Ti-only paths, mandatory errors and explicit preset remain visible through GraphQL', async () => {
  const tokens = await roleTokens();
  const defaults = (await success('{referenceDefaultSettings{id description modelVersion coefficientCatalog{group key label unit description} coefficients{version coke{key value}} limits{dustFeOPct}}}', {}, tokens.user)).referenceDefaultSettings;
  assert.equal(defaults.modelVersion, 'lavrov-core-1.26.09.03-r1');
  assert.equal(defaults.coefficientCatalog.length, 28);
  assert.ok(defaults.coefficientCatalog.every(row => row.label && row.unit && row.description));
  close(defaults.coefficients.coke.find(x => x.key === 'NaturalGasReplacement').value, .7);
  const input = referenceInput('historical-json/unchanged');
  close(input.coefficients.coke.find(x => x.key === 'NaturalGasReplacement').value, .8);
  const unchanged = await calculation(input, tokens.user);
  assert.ok(unchanged.deltas.every(x => Math.abs(x.delta) < 1e-9));
  input.projectInputs.hotMetal.ti += .5;
  const tiOnly = await calculation(input, tokens.user);
  close(tiOnly.calculatedProject.hotMetal.ti, input.baseline.hotMetal.ti);
  const missing = referenceInput(); missing.baseline.ironOreMaterials.find(x => x.amount > 0).composition.fe = null;
  expectErrors(await graphql(referenceCalculation, { input: missing }, tokens.user), { code: 'VALIDATION_FAILED' });
  const noSettings = referenceInput(); noSettings.coefficients.coke = [];
  expectErrors(await graphql(referenceCalculation, { input: noSettings }, tokens.user), { code: 'VALIDATION_FAILED' });
  const invalid = referenceInput(); invalid.baseline.hotMetal.s = 0;
  expectErrors(await graphql(referenceCalculation, { input: invalid }, tokens.user), { code: 'CALCULATION_FAILED' });
  expectErrors(await graphql(referenceCalculation, { input: referenceInput() }, null), { code: 'AUTH_NOT_AUTHENTICATED' });
  expectErrors(await graphql('{referenceDefaultSettings{id}}', {}, null), { code: 'AUTH_NOT_AUTHENTICATED' });
});

test('REF-05/08: save the actual GraphQL ResultJson, preserve metadata edits and reject stale physical results', async t => {
  const tokens = await roleTokens();
  const f = fullFixture(t, tokens.user);
  const snapshot = referenceInput();
  const result = await calculation(snapshot, tokens.user);
  const calculated = { modelVersion: result.modelVersion, inputHash: result.inputHash, resultJson: result.resultJson };
  const factual = structuredClone(snapshot);
  factual.periodKind = 'BASE'; factual.oreAmountMode = 'KG_PER_T_HM'; factual.projectInputs = null;
  const source = await f.add(fullInput(factual, { variantName: `reference-base-${randomUUID()}` }));
  let created = await f.project(source.variantId, `reference-result-${randomUUID()}`);
  created = await f.update(created, snapshot, { calculation: calculated });
  const read = async () => (await success(storedRead, { id: created.variantId }, tokens.user)).calcVariantById;
  assert.deepEqual((await read()).calculation, calculated, 'server JSON survives real API save/read');
  const metadata = structuredClone(snapshot); metadata.userComment = 'metadata change'; metadata.source.description = 'new description';
  const metadataResult = await calculation(metadata, tokens.user);
  assert.equal(metadataResult.inputHash, result.inputHash);
  const updated = await f.update(created, metadata);
  assert.deepEqual((await read()).calculation, calculated, 'metadata-only save retains exact prior result');
  const physical = structuredClone(metadata); physical.projectInputs.blast.naturalGasM3PerTHm += 1;
  const before = await read();
  const stale = await graphql('mutation($id:Int!,$version:Int!,$input:CalcVariantInput!){updateCalcVariant(variantId:$id,expectedVersion:$version,input:$input){variantId}}', {
    id: created.variantId, version: updated.revision, input: fullInput(physical, { calculation: calculated, variantName: before.variantName ?? created.variantName }),
  }, tokens.user);
  expectErrors(stale, { code: 'VALIDATION_FAILED' });
  assert.deepEqual(await read(), before, 'refused stale result does not write or revise the variant');
  await f.update(updated, physical);
  assert.equal((await read()).calculation, null, 'physical input change clears previous result without recalculation');
});
