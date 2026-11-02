import test from 'node:test';
import assert from 'node:assert/strict';
import { graphql, expectErrors } from './helpers.mjs';
import { fullFixture, fullInput, fullAdd, fullUpdate, fullRead, inputSnapshot, roleTokens } from './full-variant-data.mjs';

// Never use the compatibility/current-version helper here: every token below is explicit.
const remove = 'mutation($id:Int!,$expectedVersion:Int){deleteCalcVariant(variantId:$id,expectedVersion:$expectedVersion)}';
export const historyQuery = `query($id:Int!){variantHistory(variantId:$id){variantId revision changedAt operation metadataJson snapshotJson componentsJson calculation{modelVersion inputHash resultJson}}}`;
async function rawSuccess(query, variables, token = process.env.API_TEST_ACCESS_TOKEN) {
  const result = await graphql(query, variables, token);
  assert.equal(result.body.errors, undefined, JSON.stringify(result.body.errors));
  return result.body.data;
}
const readHistory = async (id, token) => (await rawSuccess(historyQuery, { id }, token)).variantHistory;

// Exports are intentionally not imported by other tests (to avoid registering them twice).
test('REF-08: explicit missing/stale versions preserve record/history and successful update/delete archive exact prior revisions', async t => {
  const f = fullFixture(t);
  const row = await f.add();
  assert.equal(row.revision, 1);
  assert.deepEqual(await readHistory(row.variantId), []);
  const input = fullInput(inputSnapshot(JSON.parse(row.snapshotJson)), { variantName: 'revision two' });
  for (const [query, variables, code] of [
    [fullUpdate, { id: row.variantId, input }, 'VERSION_REQUIRED'],
    [remove, { id: row.variantId }, 'VERSION_REQUIRED'],
    [fullUpdate, { id: row.variantId, input, expectedVersion: 0 }, 'VALIDATION_FAILED'],
    [remove, { id: row.variantId, expectedVersion: 999 }, 'VERSION_CONFLICT'],
  ]) {
    expectErrors(await graphql(query, variables), { code });
    assert.deepEqual(await f.read(row.variantId), row);
    assert.deepEqual(await readHistory(row.variantId), []);
  }
  const updated = (await rawSuccess(fullUpdate, { id: row.variantId, input, expectedVersion: row.revision })).updateCalcVariant;
  assert.equal(updated.revision, 2);
  assert.equal(updated.saveTime, row.saveTime);
  const history = await readHistory(row.variantId);
  assert.equal(history.length, 1);
  assert.equal(history[0].revision, 1); assert.equal(history[0].operation, 'updated');
  assert.match(history[0].changedAt, /(?:Z|\+00:00)$/);
  assert.equal(JSON.parse(history[0].metadataJson).VariantName, row.variantName);
  assert.equal(JSON.parse(history[0].metadataJson).Revision, 1);
  assert.deepEqual(JSON.parse(history[0].snapshotJson), JSON.parse(row.snapshotJson));
  assert.deepEqual(JSON.parse(history[0].componentsJson), []);
  for (const query of [fullUpdate, remove]) {
    expectErrors(await graphql(query, { id: row.variantId, input, expectedVersion: row.revision }), { code: 'VERSION_CONFLICT' });
    assert.deepEqual(await f.read(row.variantId), updated);
    assert.deepEqual(await readHistory(row.variantId), history);
  }
  assert.equal((await rawSuccess(remove, { id: row.variantId, expectedVersion: updated.revision })).deleteCalcVariant, true);
  assert.equal(await f.read(row.variantId), null);
  const archived = await readHistory(row.variantId);
  assert.deepEqual(archived.map(x => x.revision), [1, 2]);
  assert.deepEqual(archived.map(x => x.operation), ['updated', 'deleted']);
  assert.equal(JSON.parse(archived[1].metadataJson).VariantName, updated.variantName);
  assert.deepEqual(JSON.parse(archived[1].snapshotJson), JSON.parse(updated.snapshotJson));
  assert.equal((await rawSuccess(remove, { id: row.variantId })).deleteCalcVariant, false);
  assert.equal((await rawSuccess(fullUpdate, { id: row.variantId, input })).updateCalcVariant, null);
  assert.deepEqual(await readHistory(row.variantId), archived);
  for (const query of [fullUpdate, remove])
    expectErrors(await graphql(query, { id: row.variantId, input, expectedVersion: updated.revision }), { code: 'VERSION_CONFLICT' });
  assert.deepEqual(await readHistory(row.variantId), archived);
});

test('REF-08: two API sessions with one fixed version cannot overwrite both updates or update/delete', async t => {
  const f = fullFixture(t);
  for (const deleting of [false, true]) {
    const row = await f.add();
    const input = fullInput(inputSnapshot(JSON.parse(row.snapshotJson)), { variantName: 'concurrent A' });
    const b = deleting ? { query: remove, variables: { id: row.variantId, expectedVersion: row.revision } }
      : { query: fullUpdate, variables: { id: row.variantId, input: { ...input, variantName: 'concurrent B' }, expectedVersion: row.revision } };
    const responses = await Promise.all([
      graphql(fullUpdate, { id: row.variantId, input, expectedVersion: row.revision }),
      graphql(b.query, b.variables),
    ]);
    const wins = responses.filter(x => x.body.data?.updateCalcVariant != null || x.body.data?.deleteCalcVariant === true);
    assert.equal(wins.length, 1);
    for (const response of responses.filter(x => x.body.errors)) expectErrors(response, { code: 'VERSION_CONFLICT' });
    const history = await readHistory(row.variantId);
    assert.equal(history.length, 1); assert.equal(history[0].revision, 1);
    const current = await f.read(row.variantId);
    if (current) assert.equal(current.revision, 2);
    else assert.equal(deleting, true);
  }
});

test('REF-08: deleted history belongs to saved owner; foreign and missing actual records keep null/false semantics before version checks', async t => {
  const auth = await roleTokens();
  const f = fullFixture(t, auth.admin);
  const privateRow = await f.add();
  const own = (await rawSuccess(fullAdd, { input: fullInput() }, auth.user)).addCalcVariant;
  f.ids.push(own.variantId);
  const input = fullInput(inputSnapshot(JSON.parse(own.snapshotJson)), { variantName: 'owned revision two' });
  await rawSuccess(fullUpdate, { id: own.variantId, input, expectedVersion: own.revision }, auth.user);
  await rawSuccess(remove, { id: own.variantId, expectedVersion: 2 }, auth.user);
  assert.equal((await readHistory(own.variantId, auth.user)).length, 2);
  assert.equal((await readHistory(own.variantId, auth.admin)).length, 2);
  await rawSuccess(fullUpdate, { id: privateRow.variantId, input: fullInput(inputSnapshot(JSON.parse(privateRow.snapshotJson))), expectedVersion: privateRow.revision }, auth.admin);
  assert.deepEqual(await readHistory(privateRow.variantId, auth.user), []);
  assert.equal((await readHistory(privateRow.variantId, auth.admin)).length, 1);
  for (const id of [privateRow.variantId, 2147483647]) {
    assert.equal((await rawSuccess(fullUpdate, { id, input }, auth.user)).updateCalcVariant, null);
    assert.equal((await rawSuccess(remove, { id }, auth.user)).deleteCalcVariant, false);
  }
});

test('REF-08: project provenance freezes base revision and tracks immediate source revision without client authority', async t => {
  const f = fullFixture(t);
  const base = await f.add();
  const first = await f.project(base.variantId);
  const firstSource = JSON.parse(first.snapshotJson).source;
  assert.equal(firstSource.sourceRevision, 1); assert.equal(firstSource.comparisonBaseRevision, 1);
  await f.update(base, inputSnapshot(JSON.parse(base.snapshotJson)), { variantName: 'base revision two' });
  const firstInput = inputSnapshot(JSON.parse(first.snapshotJson));
  firstInput.source.sourceRevision = 999; firstInput.source.comparisonBaseRevision = 999;
  const firstUpdated = await f.update(first, firstInput, { variantName: 'source revision two' });
  assert.equal(firstUpdated.revision, 2);
  assert.equal(JSON.parse(firstUpdated.snapshotJson).source.comparisonBaseRevision, 1);
  const child = await f.project(first.variantId);
  const source = JSON.parse(child.snapshotJson).source;
  assert.equal(child.parentId, first.variantId);
  assert.equal(source.sourceRevision, 2); assert.equal(source.comparisonBaseRevision, 1);
  assert.equal(source.comparisonBaseVariantId, base.variantId);
  assert.deepEqual(JSON.parse(child.snapshotJson).baseline, JSON.parse(first.snapshotJson).baseline);
  const forged = fullInput(); forged.snapshot.source.sourceVariantId = base.variantId;
  forged.snapshot.source.sourceRevision = 123; forged.snapshot.source.comparisonBaseVariantId = base.variantId; forged.snapshot.source.comparisonBaseRevision = 456;
  const manual = await f.add(forged);
  const clean = JSON.parse(manual.snapshotJson).source;
  assert.equal(clean.sourceVariantId, null); assert.equal(clean.sourceRevision, null);
  assert.equal(clean.comparisonBaseVariantId, null); assert.equal(clean.comparisonBaseRevision, null);
});
