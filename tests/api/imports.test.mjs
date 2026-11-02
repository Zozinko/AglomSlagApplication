import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { graphql, expectErrors, example } from './helpers.mjs';
import { importFixture, tokens, ids, counts, receipt, upload, months, sourceFile, changeCell, jsonMonth, sql, literal } from './imports-helper.mjs';

test('REF-04: upload three original months, full snapshots, bytea evidence and normal imported read protection', async t => {
  const auth = await tokens(), f = importFixture(t), bfId = await f.furnace(auth.admin);
  const startedAt = Date.now();
  const response = await f.post({ bfId, token: auth.user });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const timestamp = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?Z$/.exec(response.body.createdAt);
  assert.ok(timestamp, 'receipt UTC timestamp has at most PostgreSQL microsecond precision');
  assert.ok(Date.parse(response.body.createdAt) >= startedAt && Date.parse(response.body.createdAt) <= Date.now(), 'time is current UTC, not an invented fixed reporting date');
  const expectedMicros = BigInt(Date.parse(timestamp[1] + 'Z')) * 1000n + BigInt((timestamp[2] ?? '').padEnd(6, '0'));
  assert.equal(sql(`SELECT (extract(epoch FROM "CreatedAt")*1000000)::bigint FROM "ImportBatches" WHERE "BatchId"=${literal(response.body.batchId)};`), String(expectedMicros));
  assert.equal(sql(`SELECT bool_and(v."SaveTime"=b."CreatedAt") AND bool_and(v."CalcDate"=im."Month"::timestamp AT TIME ZONE 'UTC') FROM "ImportedMonths" im JOIN "CalcVariants" v USING("VariantId") JOIN "ImportBatches" b ON b."BatchId"=im."FirstBatchId" WHERE b."BatchId"=${literal(response.body.batchId)};`), 't', 'original SaveTime equals party UTC and CalcDate is the reporting month');
  assert.equal(response.body.source.sourceId, 'mmk.dp1.monthly-report');
  assert.deepEqual(response.body.months.map(m => m.period), months);
  assert.ok(response.body.months.every(m => !m.repeated && m.datePrecision === 'month'));
  const saved = JSON.parse(sql(`SELECT jsonb_build_object('sha',encode(sha256("OriginalBytes"),'hex'),'length',octet_length("OriginalBytes"))::text FROM "ImportBatches" WHERE "BatchId"=${literal(response.body.batchId)};`));
  assert.equal(saved.sha, createHash('sha256').update(sourceFile).digest('hex')); assert.equal(saved.length, sourceFile.length);
  for (const [index, month] of response.body.months.entries()) {
    const read = await graphql('query($id:Int!){calcVariantById(variantId:$id){variantId userId isImport revision snapshotJson snapshot{baseline{productivityTDay slag{s} ironOreMaterials{rowId amount} fluxes{rowId amount}} source{sourceId batchId period datePrecision}}}}', { id: month.variantId }, auth.user);
    assert.equal(read.body.errors, undefined, JSON.stringify(read.body.errors));
    const variant = read.body.data.calcVariantById;
    assert.equal(variant.userId, -1); assert.equal(variant.isImport, true); assert.equal(variant.revision, 1);
    assert.equal(variant.snapshot.source.batchId, response.body.batchId); assert.equal(variant.snapshot.source.period, months[index]);
    assert.equal(variant.snapshot.baseline.productivityTDay, [3367.93, 3789.01, 4102.1][index]);
    assert.equal(variant.snapshot.baseline.fluxes.length, 4); assert.equal(variant.snapshot.baseline.ironOreMaterials.length, 18);
    const snapshot = JSON.parse(variant.snapshotJson);
    assert.deepEqual(snapshot.coefficients.coke, []); assert.equal(snapshot.limits.dustFeOPct, null);
    assert.ok(snapshot.values.some(v => v.origin === 'derived' && v.path.endsWith('.Composition.Zn')));
    assert.ok(snapshot.values.some(v => v.path.startsWith('sourceValues.') && v.path.endsWith('.ZnO') && v.value !== null));
    for (const token of [auth.user, auth.admin]) {
      expectErrors(await graphql('mutation($id:Int!){deleteCalcVariant(variantId:$id,expectedVersion:1)}', { id: month.variantId }, token), { code: 'IMPORTED_DATA_DELETE_FORBIDDEN' });
      const update = { ...example('UpdateCalcVariant').input, bfId, isImport: false };
      expectErrors(await graphql('mutation($id:Int!,$input:CalcVariantInput!){updateCalcVariant(variantId:$id,input:$input,components:[],expectedVersion:1){variantId}}', { id: month.variantId, input: update }, token), { code: 'IMPORTED_DATA_READ_ONLY' });
    }
    assert.ok(month.report.Issues.some(x => x.Code === 'AgglomerateScreeningsProxy'));
    assert.ok(month.report.CellSources.some(x => x.Origin === 'assumption'));
  }
  const stored = await receipt(response.body.batchId, auth.user); assert.equal(stored.status, 200);
  assert.deepEqual(stored.body, response.body); assert.doesNotMatch(JSON.stringify(stored.body), /originalBytes|OriginalBytes/);
  assert.equal((await receipt(response.body.batchId, auth.admin)).status, 200);
});

test('REF-04: replay ignores filename/global workbook hash but conflicts atomically on a changed selected month', async t => {
  const auth = await tokens(), f = importFixture(t), bfId = await f.furnace(auth.admin);
  const first = await f.post({ bfId, token: auth.user, periods: ['2008-01'] }); assert.equal(first.status, 200, JSON.stringify(first.body));
  const beforeUnacceptedReplay = counts(bfId);
  const unacceptedReplay = await f.post({ bfId, token: auth.user, periods: ['2008-01'], proxy: false });
  assert.equal(unacceptedReplay.status, 422); assert.equal(counts(bfId), beforeUnacceptedReplay, 'replay still requires accepted proxy');
  const renamed = await f.post({ bfId, token: auth.user, periods: ['2008-01'], name: 'renamed.xlsx' });
  assert.equal(renamed.status, 200); assert.deepEqual(ids(renamed), ids(first)); assert.ok(renamed.body.months.every(x => x.repeated));
  assert.notEqual(renamed.body.batchId, first.body.batchId); assert.equal(renamed.body.months[0].originalBatchId, first.body.batchId);
  const otherMonthChanged = changeCell('HK17', '3790.01');
  const replay = await f.post({ bfId, token: auth.user, periods: ['2008-01'], bytes: otherMonthChanged });
  assert.equal(replay.status, 200, JSON.stringify(replay.body)); assert.deepEqual(ids(replay), ids(first));
  assert.notEqual(replay.body.source.fileSha256, first.body.source.fileSha256);
  assert.deepEqual(replay.body.months[0].report, first.body.months[0].report);
  const before = counts(bfId);
  const conflict = await f.post({ bfId, token: auth.user, bytes: changeCell('E17', '3368.93') });
  assert.equal(conflict.status, 409, JSON.stringify(conflict.body)); assert.equal(conflict.body.code, 'IMPORT_MONTH_CONFLICT'); assert.equal(counts(bfId), before);
  const jsonReplay = await f.post({ bfId, token: auth.user, periods: ['2008-01'], name: 'same.json', bytes: jsonMonth(first.body) });
  assert.equal(jsonReplay.status, 200, JSON.stringify(jsonReplay.body)); assert.deepEqual(ids(jsonReplay), ids(first)); assert.equal(jsonReplay.body.months[0].repeated, true);
});

test('REF-04: monthly JSON for all three months retains extensions and does not trust authority fields', async t => {
  const auth = await tokens(), f = importFixture(t), sourceBf = await f.furnace(auth.admin), targetBf = await f.furnace(auth.admin);
  const source = await f.post({ bfId: sourceBf, token: auth.user }); assert.equal(source.status, 200);
  for (const month of source.body.months) {
    const report = structuredClone(month.report); report.FutureSource = { exact: 0.1234567890123456 };
    report.BasePeriod.FuturePhysical = { values: [null, 0, 2] }; report.UserId = -2; report.SourceId = 'forged'; report.IsImport = false;
    const result = await f.post({ bfId: targetBf, token: auth.user, periods: [month.period], name: 'monthly.json', bytes: JSON.stringify(report) });
    assert.equal(result.status, 200, JSON.stringify(result.body)); assert.equal(result.body.source.sourceId, 'mmk.dp1.monthly-report');
    assert.deepEqual(result.body.months[0].report.FutureSource, report.FutureSource);
    const raw = JSON.parse(sql(`SELECT "SnapshotJson"::text FROM "CalcVariants" WHERE "VariantId"=${ids(result)[0]};`));
    assert.deepEqual(raw.baseline.FuturePhysical, report.BasePeriod.FuturePhysical);
    assert.equal(sql(`SELECT "UserId"||':'||"IsImport"::text FROM "CalcVariants" WHERE "VariantId"=${ids(result)[0]};`), '-1:true');
  }
});

test('REF-04: JWT, owner-scoped logical key, private reports, no client authority and seed furnace -1', async t => {
  const auth = await tokens(), f = importFixture(t), bfId = await f.furnace(auth.admin);
  const anonymous = await upload({ bfId, token: null }); assert.equal(anonymous.status, 401);
  for (const field of ['userId', 'sourceId', 'isImport']) {
    const result = await f.post({ bfId, token: auth.user, extra: { [field]: '-2' } }); assert.equal(result.status, 400);
  }
  const adminImport = await f.post({ bfId, token: auth.admin }); assert.equal(adminImport.status, 200, JSON.stringify(adminImport.body));
  assert.equal((await receipt(adminImport.body.batchId, auth.user)).status, 404);
  assert.equal((await receipt(adminImport.body.batchId, null)).status, 401);
  const userImport = await f.post({ bfId, token: auth.user }); assert.equal(userImport.status, 200);
  assert.ok(ids(userImport).every(id => !ids(adminImport).includes(id))); assert.ok(userImport.body.months.every(m => !m.repeated));
  assert.equal(sql(`SELECT count(DISTINCT "UserId") FROM "ImportedMonths" WHERE "BfId"=${bfId};`), '2');
  const seeded = await f.post({ bfId: -1, token: auth.user, periods: ['2026-06'] }); assert.equal(seeded.status, 200, JSON.stringify(seeded.body));
  assert.equal(sql(`SELECT "BfId" FROM "CalcVariants" WHERE "VariantId"=${ids(seeded)[0]};`), '-1');
});

test('REF-04: no proxy, bad/oversized files, invalid month sets and cancellation leave no rows', async t => {
  const auth = await tokens(), f = importFixture(t), bfId = await f.furnace(auth.admin), before = counts(bfId);
  const blocked = await f.post({ bfId, token: auth.user, proxy: false }); assert.equal(blocked.status, 422); assert.ok(blocked.body.errors.some(e => e.code === 'MissingChemicalAnalysis' && e.source));
  const cases = [
    { bytes: Buffer.from('not ZIP') }, { bytes: Buffer.from('{'), name: 'broken.json', periods: ['2008-01'] },
    { bytes: Buffer.from('{}'), name: 'scenario.json', periods: ['2008-01'] }, { periods: ['2008-01', '2099-01'] },
    { periods: ['2008-01', '2008-01'] }, { bytes: Buffer.from('x'), name: 'source.csv' },
  ];
  for (const options of cases) { const r = await f.post({ bfId, token: auth.user, ...options }); assert.ok([400, 422].includes(r.status), JSON.stringify(r)); assert.equal(counts(bfId), before); }
  const large = await f.post({ bfId, token: auth.user, bytes: Buffer.alloc(32 * 1024 * 1024 + 1) }); assert.ok([400, 413].includes(large.status));
  const controller = new AbortController(); controller.abort();
  await assert.rejects(upload({ bfId, token: auth.user, signal: controller.signal }), e => e.name === 'AbortError');
  assert.equal(counts(bfId), before);
});
