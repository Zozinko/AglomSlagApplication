import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { graphql } from '../api/helpers.mjs';
import { roleTokens } from '../api/full-variant-data.mjs';

const project = process.env.API_TEST_COMPOSE_PROJECT, compose = process.env.API_TEST_COMPOSE_FILE;
assert.match(project ?? '', /^aglom-api-tests-[a-f0-9]{12}$/); assert.ok(compose);
const sql = query => execFileSync('docker', ['compose', '-p', project, '-f', compose, 'exec', '-T', 'postgres',
  'psql', '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'SlagMode'],
{ input: query, encoding: 'utf8', timeout: 30_000 }).trim();
const query = `query($page:Int!,$pageSize:Int!,$bfId:Int,$userId:Int,$isImport:Boolean,$dateFrom:DateTime,$dateTo:DateTime){
  calcVariants(page:$page,pageSize:$pageSize,bfId:$bfId,userId:$userId,isImport:$isImport,dateFrom:$dateFrom,dateTo:$dateTo){
    items{variantId userId bfId calcDate isImport parentId revision}totalCount page pageSize}}`;

test('API-01/OWN-01: every filter combination, UTC endpoints and SQL totals/paging respect owner scope before count', async t => {
  const auth = await roleTokens(), label = `paging-${randomUUID()}`, furnaceIds = [];
  const addFurnace = async suffix => {
    const result = await graphql('mutation($name:String!){addBlastFurnace(bfName:$name){bfId}}', { name: `${label}-${suffix}` }, auth.admin);
    assert.equal(result.body.errors, undefined);
    const row = result.body.data.addBlastFurnace; furnaceIds.push(row.bfId); return row;
  };
  assert.equal(sql('SELECT count(*) FROM "CalcVariants" WHERE "VariantId"=0 OR "VariantId" BETWEEN -700000032 AND -700000000;'), '0');
  // Isolated fixtures only. Explicit zero/negative IDs exercise valid ID semantics.
  t.after(async () => {
    sql(`UPDATE "CalcVariants" SET "IsImport"=false WHERE "VariantName" LIKE '${label}%';
      DELETE FROM "CalcVariants" WHERE "VariantName" LIKE '${label}%';`);
    for (const id of furnaceIds) {
      const result = await graphql('mutation($id:Int!){deleteBlastFurnace(bfId:$id)}', { id }, auth.admin);
      assert.equal(result.body.errors, undefined); assert.equal(result.body.data.deleteBlastFurnace, true);
    }
  });
  const furnace = await addFurnace('first'), other = await addFurnace('second');
  sql(`INSERT INTO "CalcVariants" SELECT (jsonb_populate_record(NULL::"CalcVariants", to_jsonb(v) ||
    jsonb_build_object('VariantId',CASE WHEN i=0 THEN 0 ELSE -700000000-i END,
      'VariantName','${label}-'||i,'UserId',CASE WHEN i%3=0 THEN -1 ELSE -2 END,
      'BfId',CASE WHEN i%2=0 THEN ${furnace.bfId} ELSE ${other.bfId} END,
      'CalcDate',to_char('2026-01-01T00:00:00Z'::timestamptz+(i/3)*interval '1 day','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'IsImport',i%2=0,'ParentId',NULL,'SnapshotJson',NULL,'CalculationJson',NULL,'Revision',1))).*
    FROM "CalcVariants" v CROSS JOIN generate_series(0,32) i WHERE v."VariantId"=-1;`);
  const fixtures = JSON.parse(sql(`SELECT jsonb_agg(jsonb_build_object('id',"VariantId",'owner',"UserId",'bf',"BfId",'date',"CalcDate",'import',"IsImport"))::text FROM "CalcVariants" WHERE "VariantName" LIKE '${label}%';`));
  assert.equal(fixtures.length, 33);
  const filters = [
    {}, { isImport: true }, { isImport: false }, { bfId: furnace.bfId }, { bfId: other.bfId },
    { bfId: 0 }, { bfId: -1 }, { userId: -1 }, { userId: -2 }, { userId: 0 },
    { dateFrom: '2026-01-03T00:00:00Z' }, { dateTo: '2026-01-03T00:00:00Z' },
    { dateFrom: '2026-01-03T00:00:00Z', dateTo: '2026-01-06T00:00:00Z' },
    { bfId: furnace.bfId, isImport: true, userId: -1, dateFrom: '2026-01-01T00:00:00Z', dateTo: '2026-01-09T00:00:00Z' },
    { bfId: other.bfId, isImport: false, userId: -2, dateFrom: '2026-01-02T00:00:00Z', dateTo: '2026-01-05T00:00:00Z' },
  ];
  for (const role of ['user', 'admin']) for (const filter of filters) {
    const clauses = [role === 'user' ? '"UserId"=-1' : 'TRUE'];
    if (filter.bfId != null) clauses.push(`"BfId"=${filter.bfId}`);
    if (filter.userId != null) clauses.push(`"UserId"=${filter.userId}`);
    if (filter.isImport != null) clauses.push(`"IsImport"=${filter.isImport}`);
    if (filter.dateFrom) clauses.push(`"CalcDate">='${filter.dateFrom}'::timestamptz`);
    if (filter.dateTo) clauses.push(`"CalcDate"<'${filter.dateTo}'::timestamptz`);
    const where = clauses.join(' AND '), total = Number(sql(`SELECT count(*) FROM "CalcVariants" WHERE ${where};`));
    const combined = [];
    for (let page = 1; page <= Math.ceil(total / 7) + 1; page++) {
      const result = await graphql(query, { page, pageSize: 7, ...filter }, auth[role]);
      assert.equal(result.body.errors, undefined, JSON.stringify(result.body.errors));
      const batch = result.body.data.calcVariants;
      assert.equal(batch.totalCount, total, `${role} ${JSON.stringify(filter)}`);
      assert.equal(batch.page, page); assert.equal(batch.pageSize, 7);
      const expected = JSON.parse(sql(`SELECT coalesce(jsonb_agg("VariantId" ORDER BY "CalcDate" DESC,"VariantId" DESC),'[]'::jsonb)::text
        FROM (SELECT * FROM "CalcVariants" WHERE ${where} ORDER BY "CalcDate" DESC,"VariantId" DESC LIMIT 7 OFFSET ${(page-1)*7}) s;`));
      assert.deepEqual(batch.items.map(x => x.variantId), expected);
      if (role === 'user') assert.ok(batch.items.every(x => x.userId === -1));
      combined.push(...expected);
    }
    assert.equal(combined.length, total);
  }
  const zero = await graphql('query{calcVariantById(variantId:0){variantId revision}}', {}, auth.user);
  assert.deepEqual(zero.body.data.calcVariantById, { variantId: 0, revision: 1 });
});
