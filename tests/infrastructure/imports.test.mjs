import test from 'node:test';
import assert from 'node:assert/strict';
import { importFixture, tokens, ids, counts, sql, literal, changeCell } from '../api/imports-helper.mjs';

test('REF-04: real PostgreSQL failure after one selected month rolls back party, bytes and every variant', async t => {
  const auth = await tokens(), f = importFixture(t), bfId = await f.furnace(auth.admin), before = counts(bfId);
  const suffix = `import_fail_${bfId}`;
  sql(`CREATE FUNCTION ${suffix}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture forced import failure' USING ERRCODE='23514'; END $$;
    CREATE TRIGGER ${suffix} AFTER INSERT ON "ImportedMonths" FOR EACH ROW WHEN (NEW."BfId"=${bfId} AND NEW."Month"=DATE '2025-11-01') EXECUTE FUNCTION ${suffix}();`);
  try {
    const failed = await f.post({ bfId, token: auth.user }); assert.equal(failed.status, 500, JSON.stringify(failed.body));
    assert.equal(failed.body.code, 'IMPORT_FAILED'); assert.doesNotMatch(JSON.stringify(failed.body), /forced import|23514|Npgsql|INSERT|stackTrace/);
    assert.equal(counts(bfId), before); assert.equal(sql(`SELECT count(*) FROM "ImportBatchItems" i JOIN "ImportBatches" b USING("BatchId") WHERE b."BfId"=${bfId};`), '0');
  } finally { sql(`DROP TRIGGER IF EXISTS ${suffix} ON "ImportedMonths"; DROP FUNCTION IF EXISTS ${suffix}();`); }
});

test('REF-04: UNIQUE handles simultaneous equal inputs as one original plus replay', async t => {
  const auth = await tokens(), f = importFixture(t), bfId = await f.furnace(auth.admin);
  const responses = await Promise.all([f.post({ bfId, token: auth.user }), f.post({ bfId, token: auth.user, name: 'same-renamed.xlsx' })]);
  for (const r of responses) assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(ids(responses[0]), ids(responses[1]));
  assert.equal(responses.filter(r => r.body.months.every(m => m.repeated)).length, 1);
  assert.equal(sql(`SELECT count(*) FROM "ImportedMonths" WHERE "BfId"=${bfId};`), '3');
  assert.equal(sql(`SELECT count(*) FROM "ImportBatches" WHERE "BfId"=${bfId};`), '2');
  assert.equal(sql(`SELECT count(*) FROM "CalcVariants" WHERE "BfId"=${bfId};`), '3');
});

test('REF-04: concurrent different month content has one winner and no partially accepted losing set', async t => {
  const auth = await tokens(), f = importFixture(t), bfId = await f.furnace(auth.admin);
  const responses = await Promise.all([f.post({ bfId, token: auth.user }), f.post({ bfId, token: auth.user, bytes: changeCell('HK17', '3790.01') })]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  assert.equal(sql(`SELECT count(*) FROM "ImportedMonths" WHERE "BfId"=${bfId};`), '3');
  assert.equal(sql(`SELECT count(*) FROM "ImportBatches" WHERE "BfId"=${bfId};`), '1');
  assert.equal(sql(`SELECT count(*) FROM "CalcVariants" WHERE "BfId"=${bfId};`), '3');
  const winner = responses.find(r => r.status === 200);
  const frozen = sql(`SELECT jsonb_agg(jsonb_build_object('id',"VariantId",'snapshot',"SnapshotJson",'revision',"Revision") ORDER BY "VariantId")::text FROM "CalcVariants" WHERE "BfId"=${bfId};`);
  const receiptRaw = sql(`SELECT "RawMonthJson"::text FROM "ImportedMonths" WHERE "VariantId"=${ids(winner)[1]};`);
  assert.ok(receiptRaw.includes('ProductivityTDay'));
  const replay = await f.post({ bfId, token: auth.user, bytes: responses[0].status === 200 ? undefined : changeCell('HK17', '3790.01') });
  assert.equal(replay.status, 200, JSON.stringify(replay.body)); assert.ok(replay.body.months.every(m => m.repeated));
  assert.equal(sql(`SELECT jsonb_agg(jsonb_build_object('id',"VariantId",'snapshot',"SnapshotJson",'revision',"Revision") ORDER BY "VariantId")::text FROM "CalcVariants" WHERE "BfId"=${bfId};`), frozen);
});

test('REF-04: abort after PostgreSQL starts the selected set cancels and rolls back the transaction', async t => {
  const auth = await tokens(), f = importFixture(t), bfId = await f.furnace(auth.admin), before = counts(bfId);
  const name = `import_cancel_${bfId}`;
  sql(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(8); RETURN NEW; END $$;
    CREATE TRIGGER ${name} AFTER INSERT ON "ImportedMonths" FOR EACH ROW WHEN (NEW."BfId"=${bfId} AND NEW."Month"=DATE '2008-01-01') EXECUTE FUNCTION ${name}();`);
  const controller = new AbortController();
  const request = f.post({ bfId, token: auth.user, signal: controller.signal }).then(value => ({ value }), error => ({ error }));
  const sleeping = () => Number(sql("SELECT count(*) FROM pg_stat_activity WHERE datname='SlagMode' AND wait_event='PgSleep';"));
  try {
    const enteredDeadline = Date.now() + 6000;
    while (!sleeping() && Date.now() < enteredDeadline) await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(sleeping(), 1, 'request reached PostgreSQL inside its write transaction');
    controller.abort();
    const result = await request;
    assert.equal(result.error?.name, 'AbortError', 'client cancelled an actual in-progress HTTP import');
    const stoppedDeadline = Date.now() + 3000;
    while (sleeping() && Date.now() < stoppedDeadline) await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(sleeping(), 0, 'RequestAborted propagated to the active DB command');
    assert.equal(counts(bfId), before, 'party, original bytes, variants and month identity all rolled back');
  } finally {
    controller.abort(); await request;
    sql(`DROP TRIGGER IF EXISTS ${name} ON "ImportedMonths"; DROP FUNCTION IF EXISTS ${name}();`);
  }
});
