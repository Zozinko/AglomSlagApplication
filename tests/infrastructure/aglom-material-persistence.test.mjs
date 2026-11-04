import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { graphql, expectErrors } from '../api/helpers.mjs';
import { aglomInput, calculate } from '../api/aglom-helper.mjs';
import { material, materialQuery, guides, deleteMaterial, assertChemistry } from '../api/aglom-materials-helper.mjs';
const project=process.env.API_TEST_COMPOSE_PROJECT, composeFile=process.env.API_TEST_COMPOSE_FILE;
assert.match(project??'',/^aglom-api-tests-[a-f0-9]{12}$/); assert.ok(composeFile);
const prefix=['compose','-p',project,'-f',composeFile];
const docker=(...args)=>execFileSync('docker',[...prefix,...args],{encoding:'utf8',timeout:180_000,maxBuffer:8*1024*1024});
const sql=(database,query)=>execFileSync('docker',[...prefix,'exec','-T','postgres','psql','-X','-A','-t','-v','ON_ERROR_STOP=1','-U','postgres','-d',database],{input:query,encoding:'utf8',timeout:30_000}).trim();
const stored=id=>sql('SlagMode',`SELECT row_to_json(g)::text FROM "ComponentsGuide" g WHERE "ComponentId"=${id};`);
const count=()=>sql('SlagMode','SELECT count(*) FROM "ComponentsGuide";');
const historyCount=()=>sql('Aglo','SELECT count(*) FROM "AglomCalculations";');
function sign(snapshot) {
  const payload=Buffer.from(JSON.stringify(snapshot));
  const key=createHmac('sha256',process.env.API_TEST_JWT_KEY).update('AglomSlag/AglomCalculationReceipt/v1').digest();
  return payload.toString('base64')+'.'+createHmac('sha256',key).update(payload).digest('base64');
}
async function restart() {
  docker('restart','api'); const port=docker('port','api','8080').trim(); assert.match(port,/^127\.0\.0\.1:\d+$/);
  process.env.GRAPHQL_TEST_URL=`http://${port}/graphql`;
  for(let i=0;i<100;i++) {try { if((await graphql('{hello}')).body.data?.hello==='Aglom GraphQL API') return; } catch {} await delay(200);}
  assert.fail('API did not become ready');
}
test('AGLO-04: material SQL persists after restart; trusted sentinel proves save never recalculates or writes history',async t=>{
  const input=aglomInput(); const result=await calculate(input); const historyBefore=historyCount(); const ids=[];
  t.after(async()=>{for(const id of ids) await deleteMaterial(id);});
  const row=await material(input,result,`persist-${randomUUID()}`); ids.push(row.componentId);
  const before=stored(row.componentId); assert.ok(before); const raw=JSON.parse(before);
  assert.equal(raw.ComponentId,row.componentId); assert.equal(raw.UserId,row.userId);
  for(const field of ['Fe','SiO2','Al2O3','CaO','MgO','S','MnO','TiO2'])
    assert.equal(Math.fround(raw[field+'Content']),Math.fround(row[field[0].toLowerCase()+field.slice(1)+'Content']));
  await restart(); assert.equal(stored(row.componentId),before);
  assert.deepEqual((await guides()).find(x=>x.componentId===row.componentId),row);
  const trusted=JSON.parse(Buffer.from(result.calculationReceipt.split('.')[0],'base64').toString());
  trusted.Result.Components.find(x=>x.ComponentName==='Итог').ReportFe=42.123456789;
  const historical=await material(input,{calculationReceipt:sign(trusted)},'trusted historical material'); ids.push(historical.componentId);
  assert.equal(Math.fround(historical.feContent),Math.fround(42.123456789)); assert.notEqual(Math.fround(historical.feContent),Math.fround(row.feContent));
  const reused=await material(input,result,'unsaved receipt after restart'); ids.push(reused.componentId); assertChemistry(reused,result);
  assert.equal(historyCount(),historyBefore);
});
test('AGLO-04: malformed signed result and SQL insertion failure leave both databases unchanged',async t=>{
  const input=aglomInput(); const result=await calculate(input); const base=JSON.parse(Buffer.from(result.calculationReceipt.split('.')[0],'base64').toString());
  const before=count(), historyBefore=historyCount();
  for(const change of [
    r=>{r.Components=r.Components.filter(x=>x.ComponentName!=='Итог');},
    r=>{r.Components.push(r.Components.find(x=>x.ComponentName==='Итог'));},
    r=>{r.Components.find(x=>x.ComponentName==='Итог').ReportFe=1e100;},
    r=>{r.Components=null;},
  ]) {
    const trusted=structuredClone(base); change(trusted.Result);
    expectErrors(await graphql(materialQuery,{input,receipt:sign(trusted)}),{code:'VALIDATION_FAILED'});
    assert.equal(count(),before); assert.equal(historyCount(),historyBefore);
  }
  const blocked=`blocked-${randomUUID()}`;
  try {
    sql('SlagMode',`CREATE FUNCTION api_test_material_insert_failure() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'forced material conflict' USING ERRCODE = '23505'; END $$;
      CREATE TRIGGER api_test_material_insert_failure BEFORE INSERT ON "ComponentsGuide"
      FOR EACH ROW WHEN (NEW."ComponentName"='${blocked}') EXECUTE FUNCTION api_test_material_insert_failure();`);
    expectErrors(await graphql(materialQuery,{input,receipt:result.calculationReceipt,name:blocked}),{code:'REFERENCE_CONFLICT'});
    assert.equal(count(),before); assert.equal(historyCount(),historyBefore);
  } finally {
    sql('SlagMode','DROP TRIGGER IF EXISTS api_test_material_insert_failure ON "ComponentsGuide"; DROP FUNCTION IF EXISTS api_test_material_insert_failure();');
  }
  const row=await material(input,result,blocked); t.after(()=>deleteMaterial(row.componentId)); assertChemistry(row,result);
});
