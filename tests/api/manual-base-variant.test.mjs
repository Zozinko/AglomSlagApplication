import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { document, example, expectErrors, graphql } from './helpers.mjs';
import { fullAdd, fullInput, fullUpdate, inputSnapshot, projectCreate, success } from './full-variant-data.mjs';
import { counts, importFixture, sql, tokens } from './imports-helper.mjs';
import { referenceCalculation, referenceInput } from './reference-input.mjs';

const createManualBaseVariant = document('CreateManualBaseVariant');
const oldCopy = `mutation($sourceVariantId:Int!,$expectedSourceVersion:Int!,$name:String!){
  createManualBaseVariant(sourceVariantId:$sourceVariantId,expectedSourceVersion:$expectedSourceVersion,name:$name){
    revision variantId userId bfId variantName calcDate isImport parentId snapshotJson
    snapshot { periodKind oreAmountMode source { sourceVariantId sourceRevision } }
  }
}`;
const readQuery = `query($id:Int!){calcVariantById(variantId:$id){
  variantId userId bfId calcDate variantName revision isImport parentId snapshotJson
  children { variantId } calculation { modelVersion inputHash resultJson }
}}`;
const historyQuery = 'query($id:Int!){variantHistory(variantId:$id){revision operation snapshotJson}}';
const read = async (id, token) => (await success(readQuery, { id }, token)).calcVariantById;
const deleteVariant = 'mutation($id:Int!,$expectedVersion:Int!){deleteCalcVariant(variantId:$id,expectedVersion:$expectedVersion)}';
const copyArgs = (source, name, extra = {}) => ({
  sourceVariantId: source.variantId, expectedSourceVersion: source.revision, name, ...extra,
});
async function removeManualTree(id, admin, keepRoot = false) {
  const row = await read(id, admin);
  if (!row) return;
  for (const child of row.children) await removeManualTree(child.variantId, admin);
  if (!keepRoot) {
    const data = await success(deleteVariant, { id, expectedVersion: row.revision }, admin);
    assert.equal(data.deleteCalcVariant, true);
  }
}

test('FE-CALC-01: a manual base child retains the imported snapshot and provenance for both roles', async t => {
  const auth = await tokens();
  const fixture = importFixture(t);
  const bfId = await fixture.furnace(auth.admin);
  const period = '2026-06';
  const report = JSON.parse(readFileSync(new URL(`../../examples/import/monthly-json/monthly-${period}.json`, import.meta.url), 'utf8'));
  report.FutureReportValue = { precision: 0.1234567890123456 };
  report.BasePeriod.FuturePhysical = { readings: [null, 0, 0.1234567890123456] };
  const upload = await fixture.post({ bfId, token: auth.user, periods: [period], name: 'monthly.json', bytes: JSON.stringify(report) });
  assert.equal(upload.status, 200);
  const sourceId = upload.body.months[0].variantId;
  const original = await read(sourceId, auth.user);
  const originalSnapshot = JSON.parse(original.snapshotJson);
  const args = { ...example('CreateManualBaseVariant'), sourceVariantId: sourceId };
  assert.equal(args.expectedSourceVersion, original.revision);
  const children = [];
  try {
    expectErrors(await graphql(createManualBaseVariant, { ...args, expectedSourceVersion: original.revision + 1 }, auth.user), { code: 'VERSION_CONFLICT' });
    expectErrors(await graphql(createManualBaseVariant, args, null));
    for (const [token, owner] of [[auth.user, -1], [auth.admin, -2]]) {
      const child = (await success(oldCopy, args, token)).createManualBaseVariant;
      children.push({ id: child.variantId, token, revision: child.revision });
      assert.notEqual(child.variantId, sourceId);
      assert.equal(child.parentId, sourceId);
      assert.equal(child.userId, owner);
      assert.equal(child.bfId, original.bfId);
      assert.equal(child.calcDate, original.calcDate);
      assert.equal(child.isImport, false);
      assert.equal(child.snapshot.periodKind, 'BASE');
      assert.equal(child.snapshot.oreAmountMode, 'KG_PER_T_HM');
      assert.equal(child.snapshot.source.sourceVariantId, sourceId);
      assert.equal(child.snapshot.source.sourceRevision, original.revision);
      assert.equal((await read(child.variantId, token)).calculation, null);
      assert.deepEqual(JSON.parse(child.snapshotJson), {
        ...originalSnapshot, source: { ...originalSnapshot.source, kind: 'manual', sourceVariantId: sourceId, sourceRevision: original.revision }
      });

      const update = inputSnapshot(JSON.parse(child.snapshotJson));
      delete update.baseline.FuturePhysical;
      delete update.importedReportExtensions;
      update.baseline.productivityTDay += 1;
      const changed = (await success(fullUpdate, {
        id: child.variantId, expectedVersion: child.revision,
        input: { userId: 0, ...fullInput(update, { bfId, calcDate: child.calcDate, variantName: child.variantName }) }
      }, token)).updateCalcVariant;
      children.at(-1).revision = changed.revision;
      const changedSnapshot = JSON.parse(changed.snapshotJson);
      assert.equal(changedSnapshot.baseline.productivityTDay, update.baseline.productivityTDay);
      assert.deepEqual(changedSnapshot.baseline.FuturePhysical, report.BasePeriod.FuturePhysical);
      assert.deepEqual(changedSnapshot.importedReportExtensions.FutureReportValue, report.FutureReportValue);
      assert.equal((await read(sourceId, token)).snapshotJson, original.snapshotJson);
    }

    const asUser = await read(sourceId, auth.user);
    assert.deepEqual(asUser.children.map(child => child.variantId), [children[0].id]);
    assert.equal(await read(children[1].id, auth.user), null);
    assert.equal((await read(sourceId, auth.admin)).children.length, 2);
    expectErrors(await graphql(deleteVariant, { id: sourceId, expectedVersion: original.revision }, auth.admin), { code: 'IMPORTED_DATA_DELETE_FORBIDDEN' });

    const adminImport = await fixture.post({ bfId, token: auth.admin, periods: [period], name: 'monthly.json', bytes: JSON.stringify(report) });
    assert.equal(adminImport.status, 200);
    expectErrors(await graphql(createManualBaseVariant,
      { ...args, sourceVariantId: adminImport.body.months[0].variantId }, auth.user), { code: 'REFERENCE_NOT_FOUND' });
  } finally {
    for (const { id, token, revision } of children) {
      await success(deleteVariant, { id, expectedVersion: revision }, token);
    }
  }
});

test('BE-SLAG-COPY-01: first save of an edited import writes revision 1 with the original provenance for both roles', async t => {
  const auth = await tokens();
  const fixture = importFixture(t);
  const bfId = await fixture.furnace(auth.admin);
  const period = '2026-06';
  const report = JSON.parse(readFileSync(new URL(`../../examples/import/monthly-json/monthly-${period}.json`, import.meta.url), 'utf8'));
  report.FutureReportValue = { precision: 0.1234567890123456 };
  report.BasePeriod.FuturePhysical = { readings: [null, 0, 0.1234567890123456] };
  const upload = await fixture.post({ bfId, token: auth.user, periods: [period], name: 'edited-copy.json', bytes: JSON.stringify(report) });
  assert.equal(upload.status, 200);
  const sourceId = upload.body.months[0].variantId;
  try {
    const source = await read(sourceId, auth.user);
    const original = JSON.parse(source.snapshotJson);
    const draft = inputSnapshot(original);
    delete draft.baseline.FuturePhysical;
    delete draft.importedReportExtensions;
    draft.baseline.productivityTDay += 11;
    const originalReading = original.values.find(x => x.path.toLowerCase() === 'baseline.productivitytday');
    assert.ok(originalReading, 'public source includes the original measured productivity provenance');
    const archivePath = originalReading.path.replace(/^baseline\./i, 'sourceValues.');
    const draftReading = draft.values.find(x => x.path === originalReading.path);
    Object.assign(draftReading, { origin: 'USER_INPUT', value: draft.baseline.productivityTDay, reason: 'Edited copy' });
    draft.values.push({ path: archivePath.toLowerCase(), origin: 'MEASURED', value: 999, reason: 'Forged original' });
    Object.assign(draft.source, { kind: 'import', fileName: 'forged.json', batchId: 'wrong-batch', sourceVariantId: -2,
      sourceRevision: 99, comparisonBaseVariantId: -101, comparisonBaseRevision: 22 });
    const before = counts(bfId);
    const invalid = structuredClone(draft);
    invalid.baseline.productivityTDay = -1;
    expectErrors(await graphql(createManualBaseVariant, copyArgs(source, 'invalid draft', { snapshot: invalid }), auth.user),
      { code: 'VALIDATION_FAILED' });
    assert.equal(counts(bfId), before, 'the draft and a refused save create no variant');
    assert.deepEqual(await read(sourceId, auth.user), source);

    for (const [token, owner] of [[auth.user, -1], [auth.admin, -2]]) {
      const name = `Edited import for ${owner}`;
      const child = (await success(createManualBaseVariant, copyArgs(source, name, { snapshot: draft }), token)).createManualBaseVariant;
      assert.notEqual(child.variantId, sourceId);
      assert.equal(child.userId, owner);
      assert.equal(child.parentId, sourceId);
      assert.equal(child.revision, 1);
      assert.equal(child.variantName, name);
      assert.equal(child.isImport, false);
      assert.equal(child.bfId, source.bfId);
      assert.equal(child.calcDate, source.calcDate);
      const saved = await read(child.variantId, token);
      assert.equal(saved.revision, 1);
      assert.equal(saved.snapshotJson, child.snapshotJson);
      assert.deepEqual((await success(historyQuery, { id: child.variantId }, token)).variantHistory, []);
      const snapshot = JSON.parse(saved.snapshotJson);
      assert.equal(snapshot.baseline.productivityTDay, draft.baseline.productivityTDay);
      assert.deepEqual(snapshot.source, { ...original.source, kind: 'manual', sourceVariantId: sourceId, sourceRevision: source.revision });
      assert.deepEqual(snapshot.values.find(x => x.path === originalReading.path), { ...originalReading,
        origin: 'userInput', value: draft.baseline.productivityTDay, reason: 'Edited copy' });
      assert.deepEqual(snapshot.values.filter(x => x.path.toLowerCase() === archivePath.toLowerCase()),
        [{ ...originalReading, path: archivePath }]);
      assert.deepEqual(snapshot.baseline.FuturePhysical, report.BasePeriod.FuturePhysical);
      assert.deepEqual(snapshot.importedReportExtensions.FutureReportValue, report.FutureReportValue);
      const currentSource = await read(sourceId, token);
      assert.equal(currentSource.snapshotJson, source.snapshotJson);
      assert.equal(currentSource.revision, source.revision);
      assert.equal(currentSource.isImport, true);
      if (owner === -2) assert.equal(await read(child.variantId, auth.user), null);
    }
    assert.equal((await read(sourceId, auth.user)).children.length, 1);
    assert.equal((await read(sourceId, auth.admin)).children.length, 2);
  } finally {
    await removeManualTree(sourceId, auth.admin, true);
  }
});

test('BE-SLAG-COPY-01: a snapshot-less manual source keeps its composition and supports deeper branches', async t => {
  const auth = await tokens();
  const legacyVariables = example('AddCalcVariant');
  legacyVariables.input.bfId = -1;
  legacyVariables.components[0].componentId = -1;
  const legacy = (await success(document('AddCalcVariant'), legacyVariables, auth.user)).addCalcVariant;
  t.after(() => removeManualTree(legacy.variantId, auth.admin));
  const initial = await read(legacy.variantId, auth.user);
  assert.equal(initial.snapshotJson, null);
  assert.deepEqual(initial.children, []);
  const child = (await success(createManualBaseVariant, copyArgs(legacy, 'Legacy copy'), auth.user)).createManualBaseVariant;
  assert.equal(child.parentId, legacy.variantId);
  assert.equal(child.userId, -1);
  assert.equal(child.revision, 1);
  const converted = JSON.parse(child.snapshotJson);
  assert.equal(converted.baseline.hotMetalTemperatureC, legacy.ciTemperature);
  const [material] = converted.baseline.ironOreMaterials;
  assert.equal(converted.baseline.ironOreMaterials.length, 1);
  assert.equal(material.rowId, 'legacy:-1');
  assert.equal(material.componentGuideId, -1);
  assert.equal(material.name, legacyVariables.components[0].componentName);
  assert.equal(material.amount, Math.fround(legacyVariables.components[0].consumption));
  assert.equal(material.composition.fe, Math.fround(legacyVariables.components[0].feContent));
  assert.ok(converted.values.some(x => x.path === 'baseline' && x.origin === 'legacyUnknown'));

  const edited = inputSnapshot(converted);
  edited.baseline.hotMetalTemperatureC += 5;
  const parent = (await success(fullUpdate, { id: child.variantId, expectedVersion: child.revision,
    input: fullInput(edited, { bfId: child.bfId, calcDate: child.calcDate, variantName: child.variantName }) }, auth.user)).updateCalcVariant;
  assert.equal(parent.revision, 2);
  const current = await read(parent.variantId, auth.user);
  expectErrors(await graphql(createManualBaseVariant, copyArgs(child, 'Stale manual branch'), auth.admin), { code: 'VERSION_CONFLICT' });
  assert.deepEqual(await read(parent.variantId, auth.admin), current);
  edited.baseline.hotMetalTemperatureC += 6;
  const branch = (await success(createManualBaseVariant, copyArgs(parent, 'Second level', { snapshot: edited }), auth.admin)).createManualBaseVariant;
  assert.equal(branch.parentId, child.variantId);
  assert.equal(branch.revision, 1);
  assert.equal(branch.userId, -2);
  assert.equal(branch.snapshot.source.sourceVariantId, child.variantId);
  assert.equal(branch.snapshot.source.sourceRevision, parent.revision);
  assert.equal(JSON.parse(branch.snapshotJson).baseline.hotMetalTemperatureC, edited.baseline.hotMetalTemperatureC);
  assert.deepEqual(await read(parent.variantId, auth.user), current);
  assert.equal((await read(legacy.variantId, auth.admin)).snapshotJson, null);
  assert.equal((await read(legacy.variantId, auth.admin)).revision, initial.revision);
  assert.deepEqual((await read(legacy.variantId, auth.admin)).children, [{ variantId: child.variantId }]);
  expectErrors(await graphql(createManualBaseVariant, copyArgs(branch, 'Foreign branch'), auth.user), { code: 'REFERENCE_NOT_FOUND' });
  assert.deepEqual((await read(branch.variantId, auth.admin)).children, []);
  await removeManualTree(legacy.variantId, auth.admin);
  assert.equal(await read(legacy.variantId, auth.user), null);
  expectErrors(await graphql(createManualBaseVariant, copyArgs(legacy, 'Deleted source'), auth.user), { code: 'VERSION_CONFLICT' });
  expectErrors(await graphql(createManualBaseVariant, copyArgs(branch, 'Deleted foreign source'), auth.user), { code: 'REFERENCE_NOT_FOUND' });
});

test('BE-SLAG-COPY-01: current results survive copy and repeat save, while changed physics and projects follow base validation', async t => {
  const auth = await tokens();
  const calculate = async input => {
    const { modelVersion, inputHash, resultJson } = (await success(referenceCalculation, { input }, auth.user)).calculatePeriodPair;
    return { modelVersion, inputHash, resultJson };
  };
  const projectInput = referenceInput();
  const baseline = { ...projectInput, periodKind: 'BASE', oreAmountMode: 'KG_PER_T_HM', projectInputs: null,
    values: [{ path: 'baseline.blast.naturalGasM3PerTHm', origin: 'MEASURED',
      value: projectInput.baseline.blast.naturalGasM3PerTHm, reason: 'Reference input' }] };
  const initialCalculation = await calculate(baseline);
  const source = (await success(fullAdd, { input: fullInput(baseline, { calculation: initialCalculation }) }, auth.user)).addCalcVariant;
  t.after(() => removeManualTree(source.variantId, auth.admin));
  const project = (await success(projectCreate, { id: source.variantId, name: 'Project source' }, auth.user)).createProjectVariant;
  const original = await read(source.variantId, auth.user);
  expectErrors(await graphql(createManualBaseVariant, copyArgs(project, 'Copy of project'), auth.user), { code: 'VALIDATION_FAILED' });
  assert.deepEqual((await read(project.variantId, auth.admin)).children, []);
  expectErrors(await graphql(createManualBaseVariant, copyArgs(source, 'Project draft', { snapshot: projectInput }), auth.user),
    { code: 'VALIDATION_FAILED' });

  const draft = structuredClone(baseline);
  draft.baseline.blast.naturalGasM3PerTHm += 3;
  Object.assign(draft.values[0], { origin: 'USER_INPUT', value: draft.baseline.blast.naturalGasM3PerTHm });
  expectErrors(await graphql(createManualBaseVariant,
    copyArgs(source, 'Stale calculation', { snapshot: draft, calculation: initialCalculation }), auth.user), { code: 'VALIDATION_FAILED' });
  assert.deepEqual(await read(source.variantId, auth.admin), original);

  const cleared = (await success(createManualBaseVariant, copyArgs(source, 'Changed physics', { snapshot: draft }), auth.user)).createManualBaseVariant;
  assert.equal(cleared.calculation, null);
  assert.equal((await read(cleared.variantId, auth.user)).calculation, null);

  const calculation = await calculate(draft);
  const result = JSON.parse(calculation.resultJson);
  const inputs = result.inputSnapshot;
  inputs.Source = { kind: 'import', sourceVariantId: -2, sourceRevision: 99, comparisonBaseVariantId: -101, comparisonBaseRevision: 2 };
  delete inputs.source;
  result.InputSnapshot = inputs;
  delete result.inputSnapshot;
  calculation.resultJson = JSON.stringify(result);
  const child = (await success(createManualBaseVariant,
    copyArgs(source, 'Edited and calculated copy', { snapshot: draft, calculation }), auth.user)).createManualBaseVariant;
  assert.equal(child.revision, 1);
  assert.equal(child.calculation.inputHash, calculation.inputHash);
  assert.equal(child.calculation.modelVersion, calculation.modelVersion);
  const savedResult = JSON.parse(child.calculation.resultJson);
  const savedSnapshot = JSON.parse(child.snapshotJson);
  assert.deepEqual(savedResult.base, result.base);
  assert.equal(savedResult.inputSnapshot.periodKind, 0);
  assert.deepEqual(savedResult.inputSnapshot.source, savedSnapshot.source);
  assert.equal(savedResult.inputSnapshot.source.sourceVariantId, source.variantId);
  assert.equal(savedResult.inputSnapshot.source.comparisonBaseVariantId, null);
  assert.equal(Object.hasOwn(savedResult, 'InputSnapshot'), false);
  assert.equal(Object.hasOwn(savedResult.inputSnapshot, 'Source'), false);
  assert.deepEqual(savedResult.inputSnapshot.values.map(x => x.origin), [2, 1]);
  assert.equal((await read(source.variantId, auth.user)).calculation.resultJson, initialCalculation.resultJson);

  const reopened = await read(child.variantId, auth.user);
  const updated = (await success(fullUpdate, { id: child.variantId, expectedVersion: reopened.revision,
    input: fullInput(inputSnapshot(JSON.parse(reopened.snapshotJson)), { bfId: child.bfId, calcDate: child.calcDate,
      variantName: 'Repeat save with result', calculation: reopened.calculation }) }, auth.user)).updateCalcVariant;
  assert.equal(updated.revision, 2);
  assert.deepEqual((await read(updated.variantId, auth.user)).calculation, reopened.calculation);

  const inherited = (await success(createManualBaseVariant, copyArgs(updated, 'Copy with inherited result'), auth.user)).createManualBaseVariant;
  assert.equal(inherited.parentId, updated.variantId);
  assert.equal(inherited.calculation.inputHash, calculation.inputHash);
  const inheritedResult = JSON.parse(inherited.calculation.resultJson);
  assert.deepEqual(inheritedResult.base, result.base);
  assert.equal(inheritedResult.inputSnapshot.source.sourceVariantId, updated.variantId);
  assert.equal(inheritedResult.inputSnapshot.source.sourceRevision, updated.revision);
});

test('BE-SLAG-COPY-01: concurrent PostgreSQL update wins before copy version validation', async t => {
  const auth = await tokens();
  const source = (await success(fullAdd, { input: fullInput() }, auth.user)).addCalcVariant;
  t.after(() => removeManualTree(source.variantId, auth.admin));
  const composeProject = process.env.API_TEST_COMPOSE_PROJECT;
  assert.match(composeProject ?? '', /^aglom-api-tests-[a-f0-9]{12}$/);
  assert.ok(process.env.API_TEST_COMPOSE_FILE);
  const client = spawn('docker', ['compose', '-p', composeProject, '-f', process.env.API_TEST_COMPOSE_FILE,
    'exec', '-T', 'postgres', 'psql', '-X', '-A', '-t', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'SlagMode'],
  { signal: AbortSignal.timeout(25_000) });
  const lines = createInterface({ input: client.stdout });
  const closed = once(client, 'close').then(([code]) => code, () => null);
  let commandError = '';
  client.stderr.setEncoding('utf8').on('data', chunk => { commandError += chunk; });
  let pending;
  try {
    const ready = once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
    client.stdin.write(`BEGIN;
      UPDATE "CalcVariants" SET "VariantName"='Committed concurrent edit', "Revision"="Revision"+1 WHERE "VariantId"=${source.variantId};
      SELECT pg_backend_pid();\n`);
    const [line] = await ready;
    assert.match(line, /^\d+$/);
    const blockerPid = Number(line);
    let settled = false;
    pending = graphql(createManualBaseVariant, copyArgs(source, 'Concurrent copy'), auth.user)
      .then(response => ({ response }), error => ({ error })).finally(() => { settled = true; });
    const deadline = Date.now() + 8_000;
    let blocked = false;
    while (!settled && !blocked && Date.now() < deadline) {
      blocked = Number(sql(`SELECT count(*) FROM pg_stat_activity a WHERE a.datname='SlagMode' AND ${blockerPid}=ANY(pg_blocking_pids(a.pid));`)) > 0;
      if (!blocked) await delay(40);
    }
    assert.ok(blocked, 'the real API transaction waits on the uncommitted source update');
    client.stdin.end('COMMIT;\n');
    assert.equal(await closed, 0, commandError);
    const { response, error } = await pending;
    if (error) throw error;
    expectErrors(response, { code: 'VERSION_CONFLICT' });
    const current = await read(source.variantId, auth.admin);
    assert.equal(current.revision, source.revision + 1);
    assert.equal(current.variantName, 'Committed concurrent edit');
    assert.deepEqual(current.children, []);
  } finally {
    if (!client.stdin.destroyed && !client.stdin.writableEnded) client.stdin.end('ROLLBACK;\n');
    await closed;
    await pending;
    lines.close();
  }
});
