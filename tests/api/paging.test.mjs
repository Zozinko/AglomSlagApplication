import test from 'node:test';
import assert from 'node:assert/strict';
import { graphql, expectErrors, fixture, allVariantItems } from './helpers.mjs';

const pageQuery = 'query($page:Int!,$pageSize:Int!,$bfId:Int){calcVariants(page:$page,pageSize:$pageSize,bfId:$bfId){items{variantId revision bfId calcDate variantName}totalCount page pageSize}}';

test('API-01: default/max pages, stable ties and past-end preserve total count', async t => {
  const f = fixture(t), furnace = await f.furnace();
  const ids = [];
  for (let i = 0; i < 23; i++) ids.push((await f.variant(furnace.bfId, [], { calcDate: '2026-01-01T00:00:00Z' })).variantId);
  const expected = ids.toReversed();
  const first = await graphql('query($id:Int!){calcVariants(bfId:$id){items{variantId}totalCount page pageSize}}', { id: furnace.bfId });
  assert.equal(first.body.errors, undefined); const result = first.body.data.calcVariants;
  assert.equal(result.totalCount, 23); assert.equal(result.page, 1); assert.equal(result.pageSize, 20);
  assert.deepEqual(result.items.map(x => x.variantId), expected.slice(0, 20));
  for (const [page, pageSize] of [[2, 20], [1, 100], [3, 20], [2147483647, 100]]) {
    const response = await graphql(pageQuery, { page, pageSize, bfId: furnace.bfId });
    assert.equal(response.body.errors, undefined); const value = response.body.data.calcVariants;
    assert.equal(value.totalCount, 23); assert.equal(value.page, page); assert.equal(value.pageSize, pageSize);
    assert.deepEqual(value.items.map(x => x.variantId), expected.slice((page - 1) * pageSize, page * pageSize));
  }
  assert.deepEqual((await allVariantItems({ bfId: furnace.bfId })).map(x => x.variantId), expected);
});

test('API-01: invalid pages/ranges reject while missing IDs, negative IDs and 0 are ordinary filters', async () => {
  for (const [page, pageSize] of [[0, 20], [-1, 20], [1, 0], [1, -1], [1, 101]])
    expectErrors(await graphql(pageQuery, { page, pageSize }), { code: 'VALIDATION_FAILED', field: 'calcVariants' });
  const range = 'query($from:DateTime,$to:DateTime){calcVariants(dateFrom:$from,dateTo:$to){totalCount}}';
  for (const [from, to] of [['2026-02-01T00:00:00Z', '2026-02-01T00:00:00Z'], ['2026-03-01T00:00:00Z', '2026-02-01T00:00:00Z']])
    expectErrors(await graphql(range, { from, to }), { code: 'VALIDATION_FAILED', field: 'calcVariants' });
  expectErrors(await graphql(range, { from: '2026-02-01T00:00:00' }));
  for (const id of [-2147483648, 0, 2147483647]) {
    const response = await graphql(pageQuery, { page: 1, pageSize: 1, bfId: id });
    assert.equal(response.body.errors, undefined, `integer ${id} is valid`);
    assert.equal(typeof response.body.data.calcVariants.totalCount, 'number');
  }
});

test('DTO-01: list SDL exposes only metadata; catalog backlists are absent and full reads remain explicit', async () => {
  const response = await graphql('{__type(name:"CalcVariantBrief"){fields{name}}}');
  assert.equal(response.body.errors, undefined);
  const expected = ['variantId', 'revision', 'userId', 'bfId', 'calcDate', 'saveTime', 'variantName', 'isImport', 'parentId'];
  assert.deepEqual(response.body.data.__type.fields.map(x => x.name).sort(), expected.sort());
  for (const query of ['{calcVariants{items{snapshotJson}}}', '{calcVariants{items{calculation{resultJson}}}}',
    '{calcVariants{items{componentVariants{componentId}}}}', '{blastFurnaces{calcVariants{variantId}}}',
    '{componentGuides{componentVariants{variantId}}}']) {
    const result = await graphql(query); expectErrors(result);
    assert.equal(result.body.data, undefined, 'old unlimited routes fail schema validation');
  }
  const types = await graphql('{a:__type(name:"CalcVariant"){fields{name}} b:__type(name:"BlastFurnace"){fields{name}}}');
  assert.ok(types.body.data.a.fields.some(x => x.name === 'snapshotJson'));
  assert.ok(types.body.data.a.fields.some(x => x.name === 'componentVariants'));
  assert.ok(types.body.data.a.fields.some(x => x.name === 'parent'));
  assert.ok(types.body.data.a.fields.some(x => x.name === 'children'));
  assert.deepEqual(types.body.data.b.fields.map(x => x.name).sort(), ['bfId', 'bfName']);
});
