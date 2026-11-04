import test from 'node:test';
import assert from 'node:assert/strict';
import { graphql, expectErrors } from './helpers.mjs';
import { roleTokens } from './full-variant-data.mjs';
import {
  aglomFixture, aglomInput, calculate, read, rename, remove, summaryFields,
} from './aglom-helper.mjs';

function versionFixture(t, token) {
  const fixture = aglomFixture(t, token);
  return { async add(input, name, parentId = null) {
    return fixture.save(input, await calculate(input, token), name, parentId);
  } };
}
const rawSave = (name, input, calculationReceipt, parentId, token) => graphql(`
  mutation($name:String!,$input:CalculateAglomInput!,$calculationReceipt:String!,$parentId:Int){
    saveAglomCalculation(name:$name,input:$input,calculationReceipt:$calculationReceipt,parentId:$parentId){id}
  }`, { name, input, calculationReceipt, parentId }, token);

const historyQuery = `query($id:Int!){aglomCalculationHistory(calculationId:$id){${summaryFields}}}`;
async function history(id, token) {
  const response = await graphql(historyQuery, { id }, token);
  assert.equal(response.body.errors, undefined, JSON.stringify(response.body.errors));
  return response.body.data.aglomCalculationHistory;
}
function stable(row) {
  const copy = structuredClone(row);
  // Reading can issue fresh transport metadata; the mathematical result is immutable.
  if (copy?.result) delete copy.result.calculationReceipt;
  return copy;
}
function changedInput(basicity) {
  const input = aglomInput();
  input.aglomParameters.basicity = basicity;
  return input;
}
async function totalCount(token) {
  const response = await graphql('{aglomCalculations(page:1,pageSize:1){totalCount}}', {}, token);
  assert.equal(response.body.errors, undefined, JSON.stringify(response.body.errors));
  return response.body.data.aglomCalculations.totalCount;
}

test('AGLO-03: A -> B/C, B -> D keeps separate snapshots and opens the same flat tree from every branch', async t => {
  const { user, admin } = await roleTokens();
  const f = versionFixture(t, user);
  const a = await f.add(changedInput(2), 'A');
  const b = await f.add(changedInput(2.1), 'B', a.id);
  const c = await f.add(changedInput(2.2), 'C', a.id);
  const d = await f.add(changedInput(2.3), 'D', b.id);
  const other = await f.add(changedInput(2.4), 'independent root');
  assert.equal(a.parentId, null);
  assert.equal(b.parentId, a.id);
  assert.equal(c.parentId, a.id);
  assert.equal(d.parentId, b.id);
  assert.equal(new Set([a.id, b.id, c.id, d.id]).size, 4);
  assert.equal(new Set([a, b, c, d].map(x => x.input.aglomParameters.basicity)).size, 4);
  assert.equal(new Set([a, b, c, d].map(x => JSON.stringify(stable(x).result))).size, 4);

  const tree = await history(a.id, user);
  assert.deepEqual(tree.map(x => [x.id, x.parentId]), [
    [a.id, null], [b.id, a.id], [c.id, a.id], [d.id, b.id],
  ]);
  assert.ok(tree.every(x => !Object.hasOwn(x, 'input') && !Object.hasOwn(x, 'result')));
  assert.ok(!tree.some(x => x.id === other.id));
  for (const anchor of [b, c, d]) assert.deepEqual(await history(anchor.id, user), tree);
  assert.deepEqual(await history(d.id, admin), tree, 'administrator may read another owner\'s history');
  for (const saved of [a, b, c, d]) assert.deepEqual(stable(await read(saved.id, user)), stable(saved));

  // Existing parent links cannot be edited, including self-links and links to descendants.
  for (const parentId of [b.id, d.id, c.id]) {
    expectErrors(await graphql(`mutation($id:Int!,$parentId:Int!){
      renameAglomCalculation(calculationId:$id,name:"attempted reparent",parentId:$parentId){id}
    }`, { id: b.id, parentId }, user));
    assert.deepEqual(await history(a.id, user), tree);
    assert.deepEqual(stable(await read(b.id, user)), stable(b));
  }

  // Renaming the middle node does not change descendants, sibling or calculation data.
  await rename(b.id, 'B renamed', user);
  const renamed = await read(b.id, user);
  assert.deepEqual(stable(renamed), { ...stable(b), name: 'B renamed' });
  for (const saved of [a, c, d]) assert.deepEqual(stable(await read(saved.id, user)), stable(saved));
  const updatedTree = await history(d.id, user);
  assert.deepEqual(updatedTree, tree.map(x => x.id === b.id ? { ...x, name: 'B renamed' } : x));

  for (const parent of [a, b]) {
    expectErrors(await graphql('mutation($id:Int!){deleteAglomCalculation(calculationId:$id)}', { id: parent.id }, user),
      { code: 'REFERENCE_CONFLICT' });
    assert.deepEqual(await history(a.id, user), updatedTree);
  }
  assert.equal(await remove(d.id, user), true);
  assert.equal(await read(d.id, user), null);
  assert.deepEqual(await history(d.id, user), []);
  assert.deepEqual((await history(a.id, user)).map(x => x.id), [a.id, b.id, c.id]);
});

test('AGLO-03: editing and calculating a draft do not create versions, and failed child saves preserve the tree', async t => {
  const { user } = await roleTokens();
  const f = versionFixture(t, user);
  const a = await f.add(changedInput(2), 'draft source');
  const tree = await history(a.id, user);
  const count = await totalCount(user);
  const draft = structuredClone(a.input);
  draft.aglomParameters.basicity = 2.5;
  assert.deepEqual(stable(await read(a.id, user)), stable(a));
  assert.deepEqual(await history(a.id, user), tree);

  const result = await calculate(draft, user);
  assert.equal(await totalCount(user), count, 'calculate is not save');
  assert.deepEqual(await history(a.id, user), tree);
  assert.deepEqual(stable(await read(a.id, user)), stable(a));
  const staleDraft = structuredClone(draft);
  staleDraft.aglomParameters.basicity = 2.6;
  for (const [input, name] of [[staleDraft, 'stale result'], [draft, '   ']]) {
    const response = await rawSave(name, input, result.calculationReceipt, a.id, user);
    expectErrors(response, { code: 'VALIDATION_FAILED' });
    assert.equal(await totalCount(user), count);
    assert.deepEqual(await history(a.id, user), tree);
    assert.deepEqual(stable(await read(a.id, user)), stable(a));
  }
});

test('AGLO-03: users and administrators branch only from their own versions; inaccessible parents leave both trees intact', async t => {
  const tokens = await roleTokens();
  const userFixture = versionFixture(t, tokens.user);
  const adminFixture = versionFixture(t, tokens.admin);
  const roots = {
    user: await userFixture.add(changedInput(2), 'user root'),
    admin: await adminFixture.add(changedInput(2.1), 'admin root'),
  };
  assert.deepEqual(await history(roots.admin.id, tokens.user), []);
  for (const role of ['user', 'admin']) {
    const token = tokens[role];
    const own = roots[role];
    const foreign = roots[role === 'user' ? 'admin' : 'user'];
    const ownTree = await history(own.id, token);
    const foreignTree = await history(foreign.id, tokens.admin);
    const count = await totalCount(token);
    const input = changedInput(2.2);
    const result = await calculate(input, token);
    for (const parentId of [foreign.id, 2147483647]) {
      expectErrors(await rawSave('unauthorized child', input, result.calculationReceipt, parentId, token),
        { code: parentId === foreign.id ? 'FORBIDDEN' : 'REFERENCE_NOT_FOUND' });
      assert.equal(await totalCount(token), count);
      assert.deepEqual(await history(own.id, token), ownTree);
      assert.deepEqual(await history(foreign.id, tokens.admin), foreignTree);
    }
    assert.deepEqual(await history(2147483647, token), []);
    const ownFixture = role === 'user' ? userFixture : adminFixture;
    const allowedChild = await ownFixture.add(input, `${role} own child`, own.id);
    assert.equal(allowedChild.userId, own.userId);
    assert.equal(allowedChild.parentId, own.id);
    assert.deepEqual((await history(own.id, token)).map(x => x.id), [own.id, allowedChild.id]);
  }
});
