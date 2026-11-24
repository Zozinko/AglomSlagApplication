import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { document, example, expectErrors, graphql } from './helpers.mjs';
import { roleTokens } from './full-variant-data.mjs';
import {
  aglomFixture, aglomInput, calculate, read, success
} from './aglom-helper.mjs';

const list = document('AgloChargeComponents');
const add = document('AddAgloChargeComponent');
const update = document('UpdateAgloChargeComponent');
const remove = document('DeleteAgloChargeComponent');
const fields = Object.keys(example('AddAgloChargeComponent').input).filter(field => field !== 'name');
const composition = () => ({
  ...Object.fromEntries(fields.map((field, index) => [field, index + 0.12345678901234567])),
  wet: 0, fe: 51.12345678901235, mnO: 1.0000000000000002e-18
});
const entries = async token => (await success(list, {}, token)).agloChargeComponents;

test('BE-AGLO-CHARGE-01: signed-in roles read the same catalogue and only administrators can change it', async t => {
  const { admin, user } = await roleTokens();
  const name = `API charge ${randomUUID()}`;
  const input = { name, ...composition() };
  const { addAgloChargeComponent: saved } = await success(add, { input: { ...input, name: `  ${name}  ` } }, admin);
  const componentId = saved.id;
  t.after(() => success(remove, { componentId }, admin));
  assert.ok(Number.isInteger(componentId) && componentId > 0);
  assert.deepEqual(saved, { id: componentId, ...input });
  assert.deepEqual(await entries(user), await entries(admin));
  assert.deepEqual((await entries(user)).find(item => item.id === componentId), saved);

  for (const [query, variables, field] of [
    [list, {}, 'agloChargeComponents'],
    [add, { input }, 'addAgloChargeComponent'],
    [update, { componentId, input }, 'updateAgloChargeComponent'],
    [remove, { componentId }, 'deleteAgloChargeComponent']
  ]) {
    expectErrors(await graphql(query, variables, null), { field, code: 'AUTH_NOT_AUTHENTICATED' });
  }
  for (const [query, variables, field] of [
    [add, { input }, 'addAgloChargeComponent'],
    [update, { componentId, input: { ...input, fe: 0 } }, 'updateAgloChargeComponent'],
    [remove, { componentId }, 'deleteAgloChargeComponent']
  ]) {
    expectErrors(await graphql(query, variables, user), { field, code: 'FORBIDDEN' });
  }
  assert.deepEqual((await entries(user)).filter(item => item.name === name), [saved]);

  const edited = { name: `${name} updated`, ...Object.fromEntries(fields.map((field, index) => [field, 100 - index])) };
  assert.deepEqual((await success(update, { componentId, input: edited }, admin)).updateAgloChargeComponent,
    { id: componentId, ...edited });
  assert.deepEqual((await entries(user)).find(item => item.id === componentId), { id: componentId, ...edited });
  assert.equal((await success(remove, { componentId }, admin)).deleteAgloChargeComponent, true);
  assert.equal((await success(update, { componentId, input }, admin)).updateAgloChargeComponent, null);
  assert.equal((await success(remove, { componentId }, admin)).deleteAgloChargeComponent, false);
  assert.ok(!(await entries(user)).some(item => item.id === componentId));
});

test('BE-AGLO-CHARGE-01: all percentages are checked without partial writes and fields are required', async t => {
  const { admin } = await roleTokens();
  const input = { name: `API charge bounds ${randomUUID()}`, ...composition() };
  const { addAgloChargeComponent: saved } = await success(add, { input }, admin);
  const componentId = saved.id;
  t.after(() => success(remove, { componentId }, admin));
  const before = await entries(admin);
  for (const [field, value] of [...fields.flatMap(key => [[key, -0.00001], [key, 100.00001]]), ['name', ' \t ']]) {
    const invalid = { ...input, [field]: value };
    expectErrors(await graphql(add, { input: invalid }, admin), { field: 'addAgloChargeComponent', code: 'VALIDATION_FAILED' });
    expectErrors(await graphql(update, { componentId, input: invalid }, admin), { field: 'updateAgloChargeComponent', code: 'VALIDATION_FAILED' });
  }
  for (const invalid of [{ ...input, wet: null }, { ...input, wet: 'Infinity' }, { ...input, wet: undefined }]) {
    for (const [query, variables] of [[add, { input: invalid }], [update, { componentId, input: invalid }]]) {
      const response = await graphql(query, variables, admin);
      assert.ok(expectErrors(response).every(error => error.path === undefined));
      assert.equal(response.body.data, undefined);
    }
  }
  assert.deepEqual(await entries(admin), before);
});

test('BE-AGLO-CHARGE-01: calculations retain the copied name, composition and own mass after catalogue change and deletion', async t => {
  const { admin, user } = await roleTokens();
  const source = aglomInput();
  const { weight, ...catalogueInput } = source.chargeComponents[0];
  const initial = { ...catalogueInput, name: `API charge snapshot ${randomUUID()}`, zn: 0.012345678901234568 };
  const { addAgloChargeComponent: row } = await success(add, { input: initial }, admin);
  const componentId = row.id;
  t.after(() => success(remove, { componentId }, admin));

  const { id, ...copy } = (await entries(user)).find(item => item.id === componentId);
  assert.equal(id, componentId);
  assert.deepEqual(copy, initial);
  const input = { ...source, chargeComponents: [{ ...copy, weight }] };
  const result = await calculate(input, user);
  const saved = await aglomFixture(t, user).save(input, result);
  const original = await read(saved.id, user);
  assert.deepEqual(original.input.chargeComponents, input.chargeComponents);

  const change = { ...initial, name: `${initial.name} edited`, fe: 25.123456789012344 };
  assert.deepEqual((await success(update, { componentId, input: change }, admin)).updateAgloChargeComponent, { id, ...change });
  assert.deepEqual(await read(saved.id, user), original);
  assert.equal((await success(remove, { componentId }, admin)).deleteAgloChargeComponent, true);
  assert.deepEqual(await read(saved.id, user), original);
});
