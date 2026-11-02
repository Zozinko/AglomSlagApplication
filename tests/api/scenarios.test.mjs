import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {tokens,success,sql,literal,origin} from './imports-helper.mjs';
import {referenceInput,referenceCalculation} from './reference-input.mjs';
const readQuery='query($id:Int!){calcVariantById(variantId:$id){variantId userId bfId parentId isImport revision snapshotJson calculation{modelVersion inputHash resultJson}}}';
async function post(document,bfId,token,raw){
  const response=await fetch(origin()+'/api/scenarios/import',{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:`Bearer ${token}`}:{})},body:raw??JSON.stringify({bfId,document}),signal:AbortSignal.timeout(30000)});
  const text=await response.text();return{status:response.status,body:text?JSON.parse(text):null};
}
const documentOf=pairs=>({format:'aglom-scenario-set',version:1,comment:'Русский комментарий',futureDocument:{value:[1,'расширение']},pairs});
const pairOf=(snapshot,calculation=null)=>({state:'saved',variant:{variantName:'Руда; "А" '+randomUUID(),calcDate:'2026-11-02T00:00:00Z',variantId:987654,userId:987655,bfId:987656,parentId:987657,revision:987658,isImport:true,snapshotJson:JSON.stringify(snapshot),calculation}});
function fixture(t){
  // Every row in this private furnace belongs to this test; no production data.
  const id=Number(sql(`INSERT INTO "BlastFurnaces" ("BfName") VALUES (${literal('ref09-'+randomUUID())}) RETURNING "BfId";`).split('\n')[0]);
  t.after(()=>sql(`BEGIN;DELETE FROM "VariantHistories" WHERE "VariantId" IN(SELECT "VariantId" FROM "CalcVariants" WHERE "BfId"=${id});DELETE FROM "CalcVariants" WHERE "BfId"=${id} AND "ParentId" IS NOT NULL;DELETE FROM "CalcVariants" WHERE "BfId"=${id};DELETE FROM "BlastFurnaces" WHERE "BfId"=${id};COMMIT;`));
  return id;
}
const count=id=>Number(sql(`SELECT count(*) FROM "CalcVariants" WHERE "BfId"=${id};`));
const read=async(id,token)=>(await success(readQuery,{id},token)).calcVariantById;
const baseInput=()=>{const input=referenceInput();input.periodKind='base';input.oreAmountMode='kgPerTHm';input.projectInputs=null;return input;};

test('REF09 scenarios: both roles restore independent new manual pairs, exact result and unknown metadata',async t=>{
  const roles=await tokens(),bfId=fixture(t);
  for(const role of ['user','admin']){
    const token=roles[role],input=referenceInput();
    input.source.sourceVariantId=2000000001;input.source.sourceRevision=99;input.source.comparisonBaseVariantId=2000000002;input.source.comparisonBaseRevision=88;
    const calculation=(await success(referenceCalculation,{input},token)).calculatePeriodPair;
    input.futureRoot={nested:['Русский',null,0]};input.baseline.futurePeriod={value:.12345678901234567};input.source.futureSource={kept:true};
    const calc={modelVersion:calculation.modelVersion,inputHash:calculation.inputHash,resultJson:calculation.resultJson};
    const document=documentOf([pairOf(input,calc),pairOf(input,calc)]),before=count(bfId);
    const response=await post(document,bfId,token);assert.equal(response.status,200,JSON.stringify(response.body));assert.equal(count(bfId),before+4);
    const first=response.body.pairs[0],second=response.body.pairs[1];
    assert.notEqual(first.baselineId,second.baselineId);assert.notEqual(first.projectId,second.projectId);
    for(const pair of response.body.pairs){
      const project=await read(pair.projectId,token),base=await read(pair.baselineId,token),snapshot=JSON.parse(project.snapshotJson),baseline=JSON.parse(base.snapshotJson);
      const owner=Number(sql(`SELECT "UserId" FROM "CalcVariants" WHERE "VariantId"=${pair.projectId};`));
      assert.equal(project.userId,owner);assert.notEqual(owner,987655);assert.equal(base.userId,owner);assert.equal(project.isImport,false);assert.equal(base.isImport,false);
      assert.equal(project.revision,1);assert.equal(base.revision,1);assert.equal(project.parentId,pair.baselineId);assert.equal(base.parentId,null);
      for(const key of ['sourceVariantId','comparisonBaseVariantId'])assert.equal(snapshot.source[key],pair.baselineId);
      for(const key of ['sourceRevision','comparisonBaseRevision'])assert.equal(snapshot.source[key],1);
      assert.deepEqual(snapshot.futureRoot,input.futureRoot);assert.deepEqual(snapshot.baseline.futurePeriod,input.baseline.futurePeriod);assert.deepEqual(snapshot.source.futureSource,input.source.futureSource);
      assert.deepEqual(snapshot.source.portableOrigin.document.futureDocument,document.futureDocument);assert.equal(snapshot.source.portableOrigin.document.comment,document.comment);assert.equal(snapshot.source.portableOrigin.document.pairs,undefined);
      assert.equal(snapshot.source.portableOrigin.identity.variantId,987654);assert.equal(snapshot.source.portableOrigin.source.sourceVariantId,2000000001);
      assert.equal(baseline.periodKind,'base');assert.equal(baseline.projectInputs,null);assert.deepEqual(baseline.baseline,snapshot.baseline);
      assert.equal(project.calculation.inputHash,calc.inputHash);
      // Privacy may remove historical source IDs in API JSON; persisted canonical ResultJson stays byte-exact.
      const stored=JSON.parse(sql(`SELECT "CalculationJson"::text FROM "CalcVariants" WHERE "VariantId"=${pair.projectId};`));assert.equal(stored.resultJson,calc.resultJson);
      assert.equal(sql(`SELECT count(*) FROM "VariantHistories" WHERE "VariantId" IN(${pair.baselineId},${pair.projectId});`),'0');
    }
    const ownerUser=await read(first.projectId,roles.user);
    if(role==='admin')assert.equal(ownerUser,null,'normal user cannot read administrator restore');
    if(role==='user'){
      const project=await read(first.projectId,token),edited=JSON.parse(project.snapshotJson);edited.userComment='только первая пара';
      await success('mutation($id:Int!,$input:CalcVariantInput!){updateCalcVariant(variantId:$id,expectedVersion:1,input:$input){revision}}',{id:first.projectId,input:{bfId,userId:987655,calcDate:'2026-11-02T00:00:00Z',variantName:'изменённый',isImport:false,snapshot:{...referenceInput(),userComment:edited.userComment}}},token);
      assert.notEqual(JSON.parse((await read(second.projectId,token)).snapshotJson).userComment,edited.userComment);
    }
  }
});

test('REF09 scenarios: empty/base-only documents, JWT, invalid formats/versions/duplicates and tampered results never partially save',async t=>{
  const role=await tokens(),bfId=fixture(t),empty=documentOf([]);
  assert.equal((await post(empty,bfId,null)).status,401);
  assert.equal((await post(empty,bfId,role.user)).status,200);assert.equal(count(bfId),0);
  const base=await post(documentOf([pairOf(baseInput())]),bfId,role.user);assert.equal(base.status,200);assert.equal(base.body.pairs[0].projectId,null);assert.equal(count(bfId),1);
  const before=count(bfId),good=pairOf(referenceInput());
  for(const doc of [{...empty,version:99},{...empty,format:'monthly-report'},documentOf([good,{variant:{snapshotJson:'{corrupt'}}]),documentOf([good,pairOf({...referenceInput(),schemaVersion:99})])]){
    const response=await post(doc,bfId,role.user);assert.ok([400,422].includes(response.status),JSON.stringify(response));assert.equal(count(bfId),before);
  }
  const duplicate=`{"bfId":${bfId},"document":{"format":"aglom-scenario-set","version":1,"version":1,"pairs":[]}}`;
  assert.equal((await post(null,bfId,role.user,duplicate)).status,422);assert.equal(count(bfId),before);
  const input=referenceInput(),result=(await success(referenceCalculation,{input},role.user)).calculatePeriodPair;
  for(const calc of [{modelVersion:'wrong-model',inputHash:result.inputHash,resultJson:result.resultJson},{modelVersion:result.modelVersion,inputHash:'0'.repeat(64),resultJson:result.resultJson},{modelVersion:result.modelVersion,inputHash:result.inputHash,resultJson:'{}'}]){
    const response=await post(documentOf([good,pairOf(input,calc)]),bfId,role.user);assert.equal(response.status,422,JSON.stringify(response));assert.equal(count(bfId),before);
  }
});

test('REF09 scenarios: real PostgreSQL failure on second save rolls back first-save bases',async t=>{
  const role=await tokens(),bfId=fixture(t),suffix=randomUUID().replaceAll('-',''),fn='ref09_fail_'+suffix,trigger='ref09_trigger_'+suffix;
  sql(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."BfId"=${bfId} AND NEW."ParentId" IS NOT NULL THEN RAISE EXCEPTION 'ref09 forced project failure'; END IF; RETURN NEW; END $$;CREATE TRIGGER ${trigger} BEFORE INSERT ON "CalcVariants" FOR EACH ROW EXECUTE FUNCTION ${fn}();`);
  try{
    const response=await post(documentOf([pairOf(referenceInput()),pairOf(referenceInput())]),bfId,role.user);assert.equal(response.status,500);assert.equal(count(bfId),0);
    assert.doesNotMatch(JSON.stringify(response.body),/forced project failure|INSERT|SQLSTATE|password/i);
  }finally{sql(`DROP TRIGGER ${trigger} ON "CalcVariants";DROP FUNCTION ${fn}();`);}
});

test('REF09 scenarios: existing furnace identifiers zero and negative are valid explicit targets',async t=>{
  const role=await tokens(),negative=-1000000000-Math.floor(Math.random()*100000000),zeroExists=sql('SELECT count(*) FROM "BlastFurnaces" WHERE "BfId"=0;')==='1';
  sql(`INSERT INTO "BlastFurnaces" ("BfId","BfName") VALUES (${negative},${literal('ref09-negative-'+randomUUID())});${zeroExists?'':`INSERT INTO "BlastFurnaces" ("BfId","BfName") VALUES (0,${literal('ref09-zero-'+randomUUID())});`}`);
  t.after(()=>sql(`DELETE FROM "BlastFurnaces" WHERE "BfId" IN(${negative}${zeroExists?'':',0'});`));
  for(const target of [0,negative])assert.equal((await post(documentOf([]),target,role.user)).status,200);
});
