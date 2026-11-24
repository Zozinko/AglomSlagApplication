import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { graphql, expectErrors, example, componentInput, graphqlWithCurrentVersion } from './helpers.mjs';
import { roleTokens } from './full-variant-data.mjs';
import { aglomFixture, aglomInput, calculate, read, remove, success } from './aglom-helper.mjs';
import { materialQuery, material, guides, deleteMaterial, updateMaterial, assertChemistry, legacyChemicalFields } from './aglom-materials-helper.mjs';
const count = async token => (await success('{aglomCalculations{totalCount}}', {}, token)).aglomCalculations.totalCount;
const localName = date => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('ru-RU', {timeZone:'Asia/Yekaterinburg', day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date).map(x=>[x.type,x.value]));
  return `Агломерат ${parts.day}.${parts.month}.${parts.year} ${parts.hour}:${parts.minute}`;
};
for (const fluxType of ['LIMESTONE', 'DOLOMITE']) test(`BE-CATALOG-COMPOSITION-02: ${fluxType} saves nine float values from the result without mandatory history`, async t => {
  const { user, admin } = await roleTokens();
  const ids = []; t.after(async()=>{for(const id of ids) await deleteMaterial(id,admin);});
  const input = aglomInput(); input.aglomParameters.fluxType = fluxType;
  const before = await count(admin);
  const result = await calculate({...input,userId:-2},user);
  const name = `material-${randomUUID()}`;
  for (const requestedName of [name,name,undefined,'',' \t ']) {
    const start = new Date(); const row = await material(input,result,requestedName,user); ids.push(row.componentId);
    assert.ok(row.componentId>0); assert.equal(row.userId,-1); assertChemistry(row,result);
    if (requestedName===name) assert.equal(row.componentName,name);
    else assert.ok([localName(start),localName(new Date())].includes(row.componentName));
    assert.deepEqual((await guides(user)).find(x=>x.componentId===row.componentId),row);
  }
  assert.equal(new Set(ids).size,ids.length); assert.equal(await count(admin),before);
});

test('AGLO-04: receipt/input/auth failures create no material; admin owns their new material', async t => {
  const {user,admin}=await roleTokens(); const input=aglomInput(); const result=await calculate(input,user);
  const before=(await guides(admin)).length;
  const changed=structuredClone(input); changed.aglomParameters.basicity+=.01;
  const invalid=structuredClone(input); invalid.chargeComponents[0].weight=-1;
  for(const [i,receipt,token] of [[input,'invalid',user],[changed,result.calculationReceipt,user],
    [invalid,result.calculationReceipt,user],[input,result.calculationReceipt,admin]])
    expectErrors(await graphql(materialQuery,{input:i,receipt},token),{code:'VALIDATION_FAILED'});
  expectErrors(await graphql(materialQuery,{input,receipt:result.calculationReceipt},null),{code:'AUTH_NOT_AUTHENTICATED'});
  assert.equal((await guides(admin)).length,before);
  const row=await material({...input,userId:-1},await calculate(input,admin),'admin material',admin);
  t.after(()=>deleteMaterial(row.componentId,admin)); assert.equal(row.userId,-2);
  assert.ok(!(await guides(user)).some(x=>x.componentId===row.componentId));
  assert.equal(await updateMaterial(row,'forbidden',user),null); assert.equal(await deleteMaterial(row.componentId,user),false);
  assert.equal((await updateMaterial(row,'admin renamed',admin)).componentName,'admin renamed');
});

test('AGLO-04: saved-version material survives branches/deletion and frozen slag composition survives guide edits',async t=>{
  const {user,admin}=await roleTokens(); const f=aglomFixture(t,user); const ids=[]; let variantId;
  t.after(async()=>{
    if(variantId) {
      const response=await graphqlWithCurrentVersion('mutation($id:Int!){deleteCalcVariant(variantId:$id)}',{id:variantId},user);
      assert.equal(response.body.errors,undefined);
    }
    for(const id of ids) await deleteMaterial(id,admin);
  });
  const input=aglomInput(); const result=await calculate(input,user); const saved=await f.save(input,result);
  const reopened=await read(saved.id,user); const row=await material(reopened.input,reopened.result,'from saved version',user); ids.push(row.componentId);
  const changed=structuredClone(input); changed.aglomParameters.basicity+=.1;
  const child=await f.save(changed,await calculate(changed,user),undefined,saved.id);
  assert.deepEqual((await guides(user)).find(x=>x.componentId===row.componentId),row);
  await remove(child.id,user); await remove(saved.id,user);
  assert.deepEqual((await guides(user)).find(x=>x.componentId===row.componentId),row);
  const slag=example('CalculateSlagMode').input;
  slag.components=[{sourcename:row.componentName,consumption:1653.4,...Object.fromEntries(legacyChemicalFields.map(k=>[k,row[k+'Content']]))}];
  const calculated=await success('mutation($input:InputDataModelInput!){calculateSlagMode(input:$input){slagOut}}',{input:slag},user);
  assert.ok(Number.isFinite(calculated.calculateSlagMode.slagOut));
  const response=await success(`mutation($input:CalcVariantInput!,$components:[ComponentVariantInput!]!){addCalcVariant(input:$input,components:$components){variantId componentVariants{componentId componentName feContent caOContent}}}`,
    {input:{...example('AddCalcVariant').input,bfId:-1,variantName:`aglom-slag-${randomUUID()}`},components:[componentInput(row)]},user);
  variantId=response.addCalcVariant.variantId; const frozen=response.addCalcVariant.componentVariants;
  expectErrors(await graphql('mutation($id:Int!){deleteComponentGuide(componentId:$id)}',{id:row.componentId},user),{code:'REFERENCE_CONFLICT'});
  const edited=await updateMaterial({...row,feContent:1,caOContent:2},'renamed guide',admin); assert.equal(edited.userId,-1);
  const after=await success('query($id:Int!){calcVariantById(variantId:$id){componentVariants{componentId componentName feContent caOContent}}}',{id:variantId},user);
  assert.deepEqual(after.calcVariantById.componentVariants,frozen);
});
