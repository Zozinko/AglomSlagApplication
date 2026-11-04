import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { graphql, expectErrors } from '../api/helpers.mjs';
import { aglomFixture, aglomInput, calculate, read, rename, saveQuery, mathematicalResult } from '../api/aglom-helper.mjs';

const project = process.env.API_TEST_COMPOSE_PROJECT;
const composeFile = process.env.API_TEST_COMPOSE_FILE;
assert.match(project ?? '', /^aglom-api-tests-[a-f0-9]{12}$/);
assert.ok(composeFile);
const prefix = ['compose', '-p', project, '-f', composeFile];
const docker = (...args) => execFileSync('docker', [...prefix, ...args], {
  encoding: 'utf8', timeout: 180_000, maxBuffer: 8 * 1024 * 1024,
});
const sql = query => execFileSync('docker', [...prefix, 'exec', '-T', 'postgres', 'psql', '-X', '-A', '-t',
  '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'Aglo'], { input: query, encoding: 'utf8', timeout: 30_000 }).trim();
const stored = id => sql(`SELECT jsonb_build_object('input',"InputJson",'result',"ResultJson",'createdAt',"CreatedAt",'parentId',"ParentId")::text FROM "AglomCalculations" WHERE "Id"=${id};`);
const count = () => sql('SELECT COUNT(*) FROM "AglomCalculations";');
async function ready() {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const response = await graphql('{hello}');
      if (response.body.data?.hello === 'Aglom GraphQL API') return;
    } catch { }
    await delay(200);
  }
  assert.fail('API did not become ready after restart');
}

test('AGLO-02: persisted snapshots and an unsaved signed calculation survive API restart without recalculation', async t => {
  const f = aglomFixture(t);
  const input = aglomInput();
  input.chargeComponents[0].weight = 100.1234567890123;
  const result = await calculate(input);
  const saved = await f.save(input, result);
  const originalJson = stored(saved.id);
  const raw = JSON.parse(originalJson);
  assert.equal(Object.hasOwn(raw.result, 'CalculationReceipt'), false, 'transport receipt must not be persisted');
  assert.equal(raw.input.ChargeComponents[0].Weight, input.chargeComponents[0].weight);
  assert.equal(raw.result.TotalFe, result.totalFe);

  // A fixture signed with the isolated test server key represents a trusted historical DLL result.
  // Its sentinel value proves that Save preserves the signed result instead of rerunning today's DLL.
  // Ordinary API callers never receive the key and cannot manufacture this fixture.
  const trusted = JSON.parse(Buffer.from(result.calculationReceipt.split('.')[0], 'base64').toString());
  trusted.Result.TotalFe = 42.123456789012345;
  const payload = Buffer.from(JSON.stringify(trusted));
  const key = createHmac('sha256', process.env.API_TEST_JWT_KEY)
    .update('AglomSlag/AglomCalculationReceipt/v1').digest();
  const receipt = payload.toString('base64') + '.' + createHmac('sha256', key).update(payload).digest('base64');

  docker('restart', 'api');
  const port = docker('port', 'api', '8080').trim();
  assert.match(port, /^127\.0\.0\.1:\d+$/);
  process.env.GRAPHQL_TEST_URL = `http://${port}/graphql`;
  await ready();
  assert.deepEqual(await read(saved.id), saved);
  assert.equal(stored(saved.id), originalJson);
  const afterRestart = await f.save(input, result);
  assert.deepEqual(mathematicalResult(afterRestart.result), mathematicalResult(result));
  const historical = await f.save(input, { calculationReceipt: receipt });
  assert.equal(historical.result.totalFe, trusted.Result.TotalFe);
  assert.notEqual(historical.result.totalFe, result.totalFe);
  assert.equal(JSON.parse(stored(historical.id)).result.TotalFe, trusted.Result.TotalFe);
  await rename(saved.id, 'name changed after restart');
  assert.equal(stored(saved.id), originalJson, 'rename must not rewrite input/result/parent/time');
});

test('AGLO-02: a real database insert failure leaves no partial snapshot and keeps the signed calculation reusable', async t => {
  const f = aglomFixture(t);
  const input = aglomInput();
  const result = await calculate(input);
  const blockedName = f.name();
  const before = count();
  try {
    sql(`CREATE FUNCTION api_test_aglom_insert_failure() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'forced aglom insert conflict' USING ERRCODE = '23505'; END $$;
      CREATE TRIGGER api_test_aglom_insert_failure BEFORE INSERT ON "AglomCalculations"
      FOR EACH ROW WHEN (NEW."Name"='${blockedName}') EXECUTE FUNCTION api_test_aglom_insert_failure();`);
    const response = await graphql(saveQuery, { name: blockedName, input, receipt: result.calculationReceipt });
    expectErrors(response, { code: 'REFERENCE_CONFLICT', field: 'saveAglomCalculation' });
    assert.doesNotMatch(JSON.stringify(response.body), /forced aglom|23505|Npgsql|INSERT |stackTrace/);
    assert.equal(count(), before);
    assert.equal(sql(`SELECT COUNT(*) FROM "AglomCalculations" WHERE "Name"='${blockedName}';`), '0');
  } finally {
    sql('DROP TRIGGER IF EXISTS api_test_aglom_insert_failure ON "AglomCalculations"; DROP FUNCTION IF EXISTS api_test_aglom_insert_failure();');
  }
  const saved = await f.save(input, result, blockedName);
  assert.deepEqual(mathematicalResult(saved.result), mathematicalResult(result));
});
