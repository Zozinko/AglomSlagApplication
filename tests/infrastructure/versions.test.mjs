import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { graphql, expectErrors } from '../api/helpers.mjs';
import { fullFixture, fullInput, fullAdd, fullUpdate, inputSnapshot, roleTokens, success } from '../api/full-variant-data.mjs';
import { referenceCalculation, referenceInput } from '../api/reference-input.mjs';

const project = process.env.API_TEST_COMPOSE_PROJECT;
assert.match(project ?? '', /^aglom-api-tests-[a-f0-9]{12}$/);
assert.ok(process.env.API_TEST_COMPOSE_FILE);
const prefix = ['compose', '-p', project, '-f', process.env.API_TEST_COMPOSE_FILE];
const sql = query => execFileSync('docker', [...prefix, 'exec', '-T', 'postgres', 'psql', '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'SlagMode'], { input: query, encoding: 'utf8', timeout: 30_000 }).trim();
const literal = value => "'" + value.replaceAll("'", "''") + "'";
const state = id => sql(`SELECT jsonb_build_object('root',(SELECT to_jsonb(v) FROM "CalcVariants" v WHERE "VariantId"=${id}),'components',(SELECT jsonb_agg(to_jsonb(c) ORDER BY "ComponentId") FROM "ComponentVariants" c WHERE "VariantId"=${id}),'history',(SELECT jsonb_agg(to_jsonb(h) ORDER BY "Revision") FROM "VariantHistories" h WHERE "VariantId"=${id}))::text;`);
const history = `query($id:Int!){variantHistory(variantId:$id){revision metadataJson snapshotJson componentsJson calculation{modelVersion inputHash resultJson}}}`;
const remove = 'mutation($id:Int!,$expectedVersion:Int){deleteCalcVariant(variantId:$id,expectedVersion:$expectedVersion)}';

// Raw GraphQL is used for explicit missing/stale version checks; setup uses compatibility helpers.
test('REF-08: forced history insert failure rolls back full input, calculation, components, token and history', async t => {
  const f = fullFixture(t);
  const row = await f.add();
  const before = state(row.variantId);
  try {
    sql(`CREATE FUNCTION ref08_api_history_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'isolated history failure' USING ERRCODE='23514'; END $$;
      CREATE TRIGGER ref08_api_history_failure AFTER INSERT ON "VariantHistories" FOR EACH ROW WHEN (NEW."VariantId"=${row.variantId}) EXECUTE FUNCTION ref08_api_history_failure();`);
    const input = fullInput(inputSnapshot(JSON.parse(row.snapshotJson)), { variantName: 'must roll back history' });
    expectErrors(await graphql(fullUpdate, { id: row.variantId, input, expectedVersion: row.revision }), { code: 'INTERNAL_ERROR' });
    assert.equal(state(row.variantId), before);
    expectErrors(await graphql(remove, { id: row.variantId, expectedVersion: row.revision }), { code: 'INTERNAL_ERROR' });
    assert.equal(state(row.variantId), before);
  } finally { sql('DROP TRIGGER IF EXISTS ref08_api_history_failure ON "VariantHistories"; DROP FUNCTION IF EXISTS ref08_api_history_failure();'); }
});

test('REF-08: current/history/calculation redact foreign links and revisions while stored preimages remain exact', async t => {
  const auth = await roleTokens();
  const cleanup = fullFixture(t, auth.admin);
  const foreign = await cleanup.add();
  const input = referenceInput(); input.periodKind = 'BASE'; input.oreAmountMode = 'KG_PER_T_HM'; input.projectInputs = null;
  input.source.sourceVariantId = foreign.variantId; input.source.sourceRevision = foreign.revision;
  input.source.comparisonBaseVariantId = foreign.variantId; input.source.comparisonBaseRevision = foreign.revision;
  const result = (await success(referenceCalculation, { input }, auth.user)).calculatePeriodPair;
  const calculation = { modelVersion: result.modelVersion, inputHash: result.inputHash, resultJson: result.resultJson };
  const row = (await success(fullAdd, { input: fullInput(input, { calculation, variantName: `private-history-${randomUUID()}` }) }, auth.user)).addCalcVariant;
  cleanup.ids.push(row.variantId);
  const storedInput = JSON.parse(row.snapshotJson);
  storedInput.source.sourceVariantId = foreign.variantId; storedInput.source.sourceRevision = foreign.revision;
  storedInput.source.comparisonBaseVariantId = foreign.variantId; storedInput.source.comparisonBaseRevision = foreign.revision;
  sql(`UPDATE "CalcVariants" SET "ParentId"=${foreign.variantId},"SnapshotJson"=${literal(JSON.stringify(storedInput))}::jsonb WHERE "VariantId"=${row.variantId};`);
  const read = async token => (await success(`query($id:Int!){calcVariantById(variantId:$id){revision parentId snapshotJson calculation{modelVersion inputHash resultJson}}}`, { id: row.variantId }, token)).calcVariantById;
  const assertRedacted = value => {
    const source = JSON.parse(value.snapshotJson).source;
    for (const key of ['sourceVariantId', 'sourceRevision', 'comparisonBaseVariantId', 'comparisonBaseRevision']) assert.equal(source[key], null, key);
    const calcSource = JSON.parse(value.calculation.resultJson).inputSnapshot.source;
    for (const key of ['sourceVariantId', 'sourceRevision', 'comparisonBaseVariantId', 'comparisonBaseRevision']) assert.equal(calcSource[key], null, `calculation ${key}`);
    assert.equal(value.calculation.inputHash, calculation.inputHash, 'redaction cannot alter physical hash');
  };
  const userRead = await read(auth.user); assert.equal(userRead.parentId, null); assertRedacted(userRead);
  const privileged = await read(auth.admin);
  assert.equal(privileged.parentId, foreign.variantId);
  assert.equal(JSON.parse(privileged.calculation.resultJson).inputSnapshot.source.sourceVariantId, foreign.variantId);
  const updatedInput = fullInput(inputSnapshot(storedInput), { variantName: 'metadata update creates history' });
  const response = await graphql(fullUpdate, { id: row.variantId, input: updatedInput, expectedVersion: row.revision }, auth.user);
  assert.equal(response.body.errors, undefined, JSON.stringify(response.body.errors));
  assert.equal(response.body.data.updateCalcVariant.revision, 2);
  const userHistory = (await success(history, { id: row.variantId }, auth.user)).variantHistory;
  assert.equal(userHistory.length, 1);
  assert.equal(JSON.parse(userHistory[0].metadataJson).ParentId, null);
  assertRedacted(userHistory[0]);
  const adminHistory = (await success(history, { id: row.variantId }, auth.admin)).variantHistory;
  assert.equal(JSON.parse(adminHistory[0].metadataJson).ParentId, foreign.variantId);
  assert.equal(JSON.parse(adminHistory[0].snapshotJson).source.sourceRevision, foreign.revision);
  assert.equal(JSON.parse(adminHistory[0].calculation.resultJson).inputSnapshot.source.comparisonBaseVariantId, foreign.variantId);
  const raw = JSON.parse(sql(`SELECT jsonb_build_object('metadata',"MetadataJson",'snapshot',"SnapshotJson",'calculation',"CalculationJson")::text FROM "VariantHistories" WHERE "VariantId"=${row.variantId} AND "Revision"=1;`));
  assert.equal(raw.metadata.ParentId, foreign.variantId);
  assert.deepEqual(raw.snapshot, storedInput);
  assert.deepEqual(raw.calculation, calculation);
  assert.equal((await success(remove, { id: row.variantId, expectedVersion: 2 }, auth.user)).deleteCalcVariant, true);
  const deleted = (await success(history, { id: row.variantId }, auth.user)).variantHistory;
  assert.equal(deleted.length, 2); deleted.forEach(assertRedacted);
  assert.deepEqual((await success(history, { id: foreign.variantId }, auth.user)).variantHistory, []);
});

test('REF-08: import refusal precedes missing/stale versions and never inserts history', async t => {
  const auth = await roleTokens();
  const cleanup = fullFixture(t, auth.admin);
  const row = await cleanup.add();
  sql(`UPDATE "CalcVariants" SET "IsImport"=true,"UserId"=-1 WHERE "VariantId"=${row.variantId};`);
  try {
    const before = state(row.variantId);
    for (const token of [auth.user, auth.admin]) for (const expectedVersion of [undefined, 999]) {
      const input = fullInput(inputSnapshot(JSON.parse(row.snapshotJson)), { variantName: 'must not change import' });
      expectErrors(await graphql(fullUpdate, { id: row.variantId, input, expectedVersion }, token), { code: 'IMPORTED_DATA_READ_ONLY' });
      expectErrors(await graphql(remove, { id: row.variantId, expectedVersion }, token), { code: 'IMPORTED_DATA_DELETE_FORBIDDEN' });
      assert.equal(state(row.variantId), before);
    }
  } finally { sql(`UPDATE "CalcVariants" SET "IsImport"=false WHERE "VariantId"=${row.variantId};`); }
});
