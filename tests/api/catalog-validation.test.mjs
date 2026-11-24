import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { example, expectErrors, graphql } from './helpers.mjs';
import { roleTokens, success } from './full-variant-data.mjs';
import { chemicalFields, deleteMaterial, guides, materialFields, updateMaterial } from './aglom-materials-helper.mjs';

const fields = chemicalFields.map(field => `${field}Content`);
const addQuery = `mutation($input:ComponentGuideInput!){addComponentGuide(input:$input){${materialFields}}}`;
const updateQuery = `mutation($id:Int!,$input:ComponentGuideInput!){
  updateComponentGuide(componentId:$id,input:$input){${materialFields}}}`;
const subject = token => Number(JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).sub);
const inputFor = (overrides = {}) => ({
  ...example('AddComponentGuide').input,
  componentName: `catalog-validation-${randomUUID()}`,
  userId: 2147483646,
  ...overrides,
});
const inputFrom = ({ componentId, ...input }) => input;
const catalog = async token => (await guides(token)).sort((a, b) => a.componentId - b.componentId);

function materials(t, admin) {
  const ids = [];
  t.after(async () => {
    for (const id of ids.toReversed()) await deleteMaterial(id, admin);
  });
  return {
    async add(input, token) {
      const response = await graphql(addQuery, { input }, token);
      if (response.body.data?.addComponentGuide) ids.push(response.body.data.addComponentGuide.componentId);
      assert.equal(response.body.errors, undefined, JSON.stringify(response.body.errors));
      return response.body.data.addComponentGuide;
    },
    async invalidAdd(input, token) {
      const response = await graphql(addQuery, { input }, token);
      if (response.body.data?.addComponentGuide) ids.push(response.body.data.addComponentGuide.componentId);
      return response;
    },
  };
}

for (const role of ['user', 'admin']) {
  test(`FE-CATALOGS-01: ${role} rejects each percentage outside [0,100] without changing catalog or owner`, async t => {
    const tokens = await roleTokens(), token = tokens[role];
    const fixture = materials(t, tokens.admin);
    const row = await fixture.add(inputFor(), token);
    assert.equal(row.userId, subject(token), 'JWT assigns ownership despite input.userId');
    const before = await catalog(token);
    for (const field of fields) for (const value of [-0.001, 100.001]) {
      const input = { ...inputFrom(row), componentName: 'must not replace saved name', userId: 2147483646, [field]: value };
      expectErrors(await fixture.invalidAdd(input, token), { field: 'addComponentGuide', code: 'VALIDATION_FAILED' });
      assert.deepEqual(await catalog(token), before, `failed add ${field}=${value} changed catalog`);
      expectErrors(await graphql(updateQuery, { id: row.componentId, input }, token),
        { field: 'updateComponentGuide', code: 'VALIDATION_FAILED' });
      const after = await catalog(token);
      assert.deepEqual(after, before, `failed update ${field}=${value} changed catalog`);
      assert.deepEqual(after.find(x => x.componentId === row.componentId), row, 'all saved fields and owner remain exact');
    }
  });

  test(`FE-CATALOGS-01: ${role} accepts all-zero and all-100 compositions for add/update without normalizing`, async t => {
    const tokens = await roleTokens(), token = tokens[role];
    const fixture = materials(t, tokens.admin);
    for (const value of [0, 100]) {
      const row = await fixture.add(inputFor(Object.fromEntries(fields.map(field => [field, value]))), token);
      assert.equal(row.userId, subject(token));
      for (const field of fields) assert.equal(row[field], value, field);
      const updated = await updateMaterial({ ...row, userId: 2147483646,
        ...Object.fromEntries(fields.map(field => [field, 100 - value])) }, `${row.componentName}-updated`, token);
      assert.equal(updated.userId, row.userId, 'update cannot reassign ownership');
      for (const field of fields) assert.equal(updated[field], 100 - value, field);
      assert.deepEqual((await guides(token)).find(x => x.componentId === row.componentId), updated);
    }
  });

  test(`FE-CATALOGS-01: ${role} invalid GraphQL Float values fail coercion before either catalog resolver`, async t => {
    const tokens = await roleTokens(), token = tokens[role];
    const fixture = materials(t, tokens.admin);
    const row = await fixture.add(inputFor(), token);
    const before = await catalog(token);
    // JSON cannot transport NaN/Infinity as numbers; spellings must fail Float coercion.
    for (const value of ['NaN', 'Infinity', '-Infinity', 'not a number', null]) {
      const input = { ...inputFrom(row), feContent: value };
      for (const response of [await fixture.invalidAdd(input, token),
        await graphql(updateQuery, { id: row.componentId, input }, token)]) {
        const errors = expectErrors(response);
        assert.equal(response.body.data, undefined);
        assert.ok(errors.every(error => error.path === undefined), 'variable coercion fails before service execution');
      }
      assert.deepEqual(await catalog(token), before);
    }
  });
}

test('FE-CATALOGS-01: lookup precedes domain validation; foreign material stays private and administrator preserves its owner', async t => {
  const tokens = await roleTokens(), fixture = materials(t, tokens.admin);
  const own = await fixture.add(inputFor(), tokens.user);
  const foreign = await fixture.add(inputFor(), tokens.admin);
  const beforeUser = await catalog(tokens.user), beforeAdmin = await catalog(tokens.admin);
  assert.ok(!beforeUser.some(x => x.componentId === foreign.componentId));
  const invalid = inputFor(Object.fromEntries(fields.map(field => [field, -0.001])));
  for (const [token, id] of [[tokens.user, foreign.componentId], [tokens.user, 2147483647], [tokens.admin, 2147483647]]) {
    const data = await success(updateQuery, { id, input: invalid }, token);
    assert.equal(data.updateComponentGuide, null, 'inaccessible/missing update retains null semantics');
  }
  expectErrors(await graphql(updateQuery, { id: own.componentId, input: invalid }, tokens.admin),
    { field: 'updateComponentGuide', code: 'VALIDATION_FAILED' });
  assert.deepEqual(await catalog(tokens.user), beforeUser);
  assert.deepEqual(await catalog(tokens.admin), beforeAdmin);
  const updated = await updateMaterial({ ...own, userId: foreign.userId, feContent: 100 }, 'administrator edited user material', tokens.admin);
  assert.equal(updated.userId, own.userId);
  assert.equal(updated.feContent, 100);
  assert.deepEqual((await guides(tokens.user)).find(x => x.componentId === own.componentId), updated);
  assert.ok(!(await guides(tokens.user)).some(x => x.componentId === foreign.componentId));
});

test('BE-CATALOG-COMPOSITION-02: legacy input and explicit null preserve unknown FeO, and updates distinguish null and zero', async t => {
  const { user, admin } = await roleTokens();
  const fixture = materials(t, admin);
  const { feOContent: _, ...legacy } = inputFor();
  const omitted = await fixture.add(legacy, user);
  const unknown = await fixture.add(inputFor({ feOContent: null }), user);
  assert.equal(omitted.feOContent, null);
  assert.equal(unknown.feOContent, null);
  const entered = await fixture.add(inputFor({ feOContent: 7.125 }), user);
  assert.equal(entered.feOContent, 7.125);

  const update = (input, token) => success(updateQuery, { id: entered.componentId, input }, token);
  const legacyRename = { ...legacy, componentName: 'Руда после обновления старым клиентом' };
  assert.equal((await update(legacyRename, user)).updateComponentGuide.feOContent, 7.125);
  const explicitNull = (await update({ ...legacyRename, feOContent: null }, admin)).updateComponentGuide;
  assert.equal(explicitNull.feOContent, 7.125);
  assert.equal(explicitNull.userId, entered.userId);
  assert.equal((await update({ ...legacyRename, feOContent: 0 }, user)).updateComponentGuide.feOContent, 0);
  assert.equal((await catalog(user)).find(row => row.componentId === entered.componentId).feOContent, 0);
});
