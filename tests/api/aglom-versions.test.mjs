import test from 'node:test';
import assert from 'node:assert/strict';
import { graphql, expectErrors } from './helpers.mjs';
import { roleTokens } from './full-variant-data.mjs';
import {
  aglomFixture, aglomInput, calculate, read, rename, remove, save, summaryFields,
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

test('BE-AGLO-ADMIN-BRANCH-01: administrators can branch from a foreign version using their own receipt', async t => {
  const tokens = await roleTokens();
  const ids = [];
  t.after(async () => {
    for (const id of ids.toReversed()) assert.equal(await remove(id, tokens.admin), true);
  });
  async function add(input, name, token, parentId = null, result) {
    const saved = await save(input, result ?? await calculate(input, token), name, parentId, token);
    ids.push(saved.id);
    return saved;
  }
  const roots = {
    user: await add(changedInput(2), 'user root', tokens.user),
    admin: await add({ ...changedInput(2.1), userId: -1 }, 'admin root', tokens.admin),
  };
  assert.notEqual(roots.user.userId, roots.admin.userId, 'root owner comes from the actor');
  assert.deepEqual(await history(roots.admin.id, tokens.user), []);
  assert.equal(await read(roots.admin.id, tokens.user), null);
  const userTree = await history(roots.user.id, tokens.user);
  const adminTree = await history(roots.admin.id, tokens.admin);
  const before = await totalCount(tokens.admin);
  const input = changedInput(2.2);
  const userResult = await calculate(input, tokens.user);
  const adminResult = await calculate(input, tokens.admin);
  for (const [token, receipt, parentId, code] of [
    [tokens.user, userResult, roots.admin.id, 'FORBIDDEN'],
    [tokens.admin, userResult, roots.user.id, 'VALIDATION_FAILED'],
    [tokens.user, userResult, 2147483647, 'REFERENCE_NOT_FOUND'],
    [tokens.admin, adminResult, 2147483647, 'REFERENCE_NOT_FOUND'],
  ]) {
    expectErrors(await rawSave('rejected child', input, receipt.calculationReceipt, parentId, token), { code });
  }
  assert.equal(await totalCount(tokens.admin), before);
  assert.deepEqual(await history(roots.user.id, tokens.user), userTree);
  assert.deepEqual(await history(roots.admin.id, tokens.admin), adminTree);

  const child = await add({ ...input, userId: roots.admin.userId }, 'admin-created child', tokens.admin, roots.user.id, adminResult);
  const grandson = await add(changedInput(2.3), 'admin-created grandchild', tokens.admin, child.id);
  const userChild = await add(changedInput(2.4), 'owner-created child', tokens.user, child.id);
  const adminChild = await add(changedInput(2.5), 'admin owns branch', tokens.admin, roots.admin.id);
  assert.equal(adminChild.userId, roots.admin.userId);
  assert.deepEqual(await history(adminChild.id, tokens.user), []);
  const tree = await history(grandson.id, tokens.user);
  assert.deepEqual(tree.map(({ id, parentId, userId }) => [id, parentId, userId]), [
    [roots.user.id, null, roots.user.userId], [child.id, roots.user.id, roots.user.userId],
    [grandson.id, child.id, roots.user.userId], [userChild.id, child.id, roots.user.userId],
  ]);
  assert.deepEqual(await history(child.id, tokens.admin), tree);
  assert.deepEqual(stable(await read(child.id, tokens.user)), stable(child));
  assert.deepEqual(stable(await read(roots.user.id, tokens.admin)), stable(roots.user));
  assert.deepEqual(stable(await read(roots.admin.id, tokens.admin)), stable(roots.admin));
});
