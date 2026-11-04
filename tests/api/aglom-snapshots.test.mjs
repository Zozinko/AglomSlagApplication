import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { expectErrors, graphql } from './helpers.mjs';
import { roleTokens } from './full-variant-data.mjs';
import {
  aglomFixture, aglomInput, calculate, read, rename, remove, saveQuery, success,
  summaryFields, mathematicalResult,
} from './aglom-helper.mjs';

const golden = JSON.parse(readFileSync(new URL('../../tasks/AGLO-04/dll-output-example.json', import.meta.url), 'utf8'));
const camel = value => Array.isArray(value) ? value.map(camel) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key[0].toLowerCase() + key.slice(1), camel(item)])) : value;
const list = async (token, page = 1, pageSize = 100) => (await success(`query($page:Int!,$size:Int!){
  aglomCalculations(page:$page,pageSize:$size){page pageSize totalCount items{${summaryFields}}}}`, { page, size: pageSize }, token)).aglomCalculations;
const subject = token => Number(JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).sub);

for (const fluxType of ['LIMESTONE', 'DOLOMITE']) {
  test(`AGLO-02: ${fluxType} full DLL output and all input fields round-trip with server identity and UTC time`, async t => {
    const { user } = await roleTokens();
    const f = aglomFixture(t, user);
    const input = aglomInput();
    input.aglomParameters.fluxType = fluxType;
    const count = (await list(user)).totalCount;
    const result = await calculate({ ...input, userId: 731001 }, user);
    assert.equal(Object.hasOwn(result, 'id'), false, 'an unsaved result has no persisted identity');
    assert.deepEqual(mathematicalResult(result), {
      message: 'Расчёт выполнен', ...camel(golden.Runs.find(x => x.FluxType === fluxType).Result),
    });
    assert.equal((await list(user)).totalCount, count, 'calculation alone must not insert a row');
    const before = Date.now();
    const row = await f.save(input, result, '  Same permitted name  ');
    assert.ok(row.id > 0);
    assert.equal(row.userId, subject(user));
    assert.equal(row.parentId, null);
    assert.equal(row.name, 'Same permitted name');
    assert.match(row.createdAt, /(?:Z|\+00:00)$/);
    assert.ok(Date.parse(row.createdAt) >= before - 1000 && Date.parse(row.createdAt) <= Date.now() + 1000);
    assert.deepEqual(row.input, input);
    assert.deepEqual(mathematicalResult(row.result), mathematicalResult(result));
    assert.deepEqual(await read(row.id, user), row);
    const duplicateName = await f.save(input, result, row.name);
    assert.notEqual(duplicateName.id, row.id);
  });
}

test('AGLO-02: input precision, row order and unused elemental fields remain part of the signed snapshot', async t => {
  const f = aglomFixture(t);
  const input = aglomInput();
  Object.assign(input.chargeComponents[0], { weight: 100.1234567890123, wet: 8.123456789012345,
    cr: 0.123456789012345, zn: 0.234567890123456, pmpp: 2.123456789012345 });
  input.compositionOfCokeAsh.p = 0.123456789012345;
  input.fluxAdditions.dolomite.mgO = 20.12345678901234;
  input.aglomParameters.basicity = 2.123456789012345;
  const result = await calculate(input);
  const row = await f.save(input, result);
  assert.deepEqual(row.input, input);
  assert.deepEqual((await read(row.id)).input, input);
  assert.deepEqual(mathematicalResult(row.result), mathematicalResult(result));
  const count = (await list()).totalCount;
  for (const change of [
    i => { i.chargeComponents[0].cr += 0.000000000000001; },
    i => { i.fluxAdditions.dolomite.mgO += 1; },
    i => { i.compositionOfCokeAsh.p += 0.001; },
    i => { i.compositionOfCoke.consumption += 1; },
    i => { i.aglomParameters.basicity += 0.01; },
  ]) {
    const changed = structuredClone(input); change(changed);
    expectErrors(await graphql(saveQuery, { name: f.name(), input: changed, receipt: result.calculationReceipt }),
      { code: 'VALIDATION_FAILED' });
  }
  assert.equal((await list()).totalCount, count);
});

test('AGLO-02: signed receipts reject tampering and another actor, and client result changes cannot replace the trusted result', async t => {
  const { user, admin } = await roleTokens();
  const f = aglomFixture(t, user);
  const input = aglomInput();
  const result = await calculate(input, user);
  const [payload, signature] = result.calculationReceipt.split('.');
  const decoded = JSON.parse(Buffer.from(payload, 'base64').toString());
  decoded.Result.TotalFe += 1;
  const forged = Buffer.from(JSON.stringify(decoded)).toString('base64') + '.' + signature;
  const count = (await list(admin)).totalCount;
  for (const receipt of ['', 'invalid', payload + '.AA==', forged]) {
    expectErrors(await graphql(saveQuery, { name: f.name(), input, receipt }, user), { code: 'VALIDATION_FAILED' });
  }
  expectErrors(await graphql(saveQuery, { name: f.name(), input, receipt: result.calculationReceipt }, admin),
    { code: 'VALIDATION_FAILED' });
  assert.equal((await list(admin)).totalCount, count);
  const original = structuredClone(mathematicalResult(result));
  result.totalFe = -999;
  result.components[0].reportFe = -999;
  const saved = await f.save(input, result);
  assert.deepEqual(mathematicalResult(saved.result), original);
});

test('AGLO-02: paged metadata and read/rename/delete obey owner scope; administrator may manage all', async t => {
  const { user, admin } = await roleTokens();
  const own = aglomFixture(t, user);
  const foreign = aglomFixture(t, admin);
  const input = aglomInput();
  const ownResult = await calculate(input, user);
  const foreignRow = await foreign.save(input, await calculate(input, admin));
  const rows = [];
  for (let i = 0; i < 5; i++) rows.push(await own.save(input, ownResult));
  const first = await list(user, 1, 2);
  const second = await list(user, 2, 2);
  assert.equal(first.page, 1); assert.equal(first.pageSize, 2);
  assert.equal(first.totalCount, second.totalCount);
  assert.equal(first.items.length, 2); assert.equal(second.items.length, 2);
  assert.equal(new Set([...first.items, ...second.items].map(x => x.id)).size, 4);
  assert.ok([...first.items, ...second.items].every(x => x.userId === subject(user)));
  assert.ok(first.items.every(x => !Object.hasOwn(x, 'input') && !Object.hasOwn(x, 'result')));
  assert.ok((await list(admin)).items.some(x => x.id === foreignRow.id));
  assert.equal(await read(foreignRow.id, user), null);
  assert.equal(await rename(foreignRow.id, 'cannot change', user), null);
  assert.equal(await remove(foreignRow.id, user), false);
  assert.equal(await read(2147483647, user), null);
  assert.equal(await rename(2147483647, 'missing', user), null);
  assert.equal(await remove(2147483647, user), false);
  assert.deepEqual(await read(foreignRow.id, admin), foreignRow);
  const row = rows[0];
  const renamed = await rename(row.id, 'admin rename', admin);
  assert.equal(renamed.name, 'admin rename');
  const reopened = await read(row.id, user);
  assert.deepEqual(reopened, { ...row, name: 'admin rename' });
  assert.equal(await remove(row.id, admin), true);
  assert.equal(await read(row.id, user), null);
  for (const [page, size] of [[0, 2], [1, 0], [1, 101], [2147483647, 100]])
    expectErrors(await graphql('query($page:Int!,$size:Int!){aglomCalculations(page:$page,pageSize:$size){totalCount}}', { page, size }, user),
      { code: 'VALIDATION_FAILED' });
});

test('AGLO-02: invalid names, domain values and required objects fail without inserting snapshots', async t => {
  const f = aglomFixture(t);
  const input = aglomInput();
  const result = await calculate(input);
  const count = (await list()).totalCount;
  for (const name of ['', ' \t '])
    expectErrors(await graphql(saveQuery, { name, input, receipt: result.calculationReceipt }), { code: 'VALIDATION_FAILED' });
  for (const change of [
    i => { i.chargeComponents = []; },
    i => { i.chargeComponents[0].name = ' '; },
    i => { i.chargeComponents[0].weight = -1; },
    i => { i.chargeComponents[0].weight = 0; },
    i => { i.chargeComponents[0].fe = 100.001; },
    i => { i.chargeComponents[0].wet = -1; },
    i => { i.compositionOfCoke.percentAsh = -1; },
    i => { i.compositionOfCoke.consumption = -1; },
    i => { i.compositionOfCokeAsh.p = 101; },
    i => { i.fluxAdditions.limestone.caO = 101; },
    i => { i.aglomParameters.basicity = -1; },
    i => { i.aglomParameters.feOinAgl = 101; },
  ]) {
    const invalid = structuredClone(input); change(invalid);
    expectErrors(await graphql('mutation($input:CalculateAglomInput!){calculateAglom(input:$input){message}}', { input: invalid }),
      { code: 'VALIDATION_FAILED' });
    expectErrors(await graphql(saveQuery, { name: f.name(), input: invalid, receipt: result.calculationReceipt }),
      { code: 'VALIDATION_FAILED' });
  }
  for (const change of [
    i => { i.compositionOfCoke = null; },
    i => { delete i.fluxAdditions; },
    i => { i.chargeComponents = [null]; },
    i => { i.aglomParameters.fluxType = 'UNKNOWN'; },
    i => { i.chargeComponents[0].weight = 'NaN'; },
    i => { i.chargeComponents[0].weight = Number.POSITIVE_INFINITY; },
  ]) {
    const invalid = structuredClone(input); change(invalid);
    expectErrors(await graphql('mutation($input:CalculateAglomInput!){calculateAglom(input:$input){message}}', { input: invalid }));
  }
  expectErrors(await graphql('mutation($input:CalculateAglomInput!){calculateAglom(input:$input){message}}',
    { input: { ...input, createPreset: true } }), { code: 'PRESET_NOT_SUPPORTED' });
  assert.equal((await list()).totalCount, count);
});

test('AGLO-02: every new query and mutation requires an authenticated session', async () => {
  const input = aglomInput();
  for (const [query, variables] of [
    ['{aglomCalculations{totalCount}}', {}],
    ['query($id:Int!){aglomCalculationById(calculationId:$id){id}}', { id: 1 }],
    ['query($id:Int!){aglomCalculationHistory(calculationId:$id){id}}', { id: 1 }],
    [saveQuery, { input, name: 'anonymous', receipt: 'invalid' }],
    ['mutation($id:Int!){renameAglomCalculation(calculationId:$id,name:"anonymous"){id}}', { id: 1 }],
    ['mutation($id:Int!){deleteAglomCalculation(calculationId:$id)}', { id: 1 }],
  ]) expectErrors(await graphql(query, variables, null), { code: 'AUTH_NOT_AUTHENTICATED' });
});

test('AGLO-02: finite domain input whose DLL output is NaN fails safely without a saved row', async () => {
  const input = aglomInput();
  // Confirmed directly against the unchanged DLL: a 100% wet charge produces NaN totals/rows.
  input.chargeComponents[0].wet = 100;
  const count = (await list()).totalCount;
  const response = await graphql('mutation($input:CalculateAglomInput!){calculateAglom(input:$input){message}}', { input });
  expectErrors(response, { code: 'CALCULATION_FAILED', field: 'calculateAglom' });
  assert.doesNotMatch(JSON.stringify(response.body), /stackTrace|Npgsql|NaN|Infinity/);
  assert.equal((await list()).totalCount, count);
});
