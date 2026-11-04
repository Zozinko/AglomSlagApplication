import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { roleTokens } from './full-variant-data.mjs';
import { aglomInput, calculate, mathematicalResult, read, success } from './aglom-helper.mjs';

const golden = JSON.parse(readFileSync(new URL('../../tasks/AGLO-04/dll-output-example.json', import.meta.url), 'utf8'));
const camel = value => Array.isArray(value) ? value.map(camel) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key[0].toLowerCase() + key.slice(1), camel(item)])) : value;

test('AGLO-05: both fixed demo roots read all input/result fields and reproduce the current DLL golden output', async () => {
  const { user, admin } = await roleTokens();
  for (const [id, fluxType, token] of [[-1, 'LIMESTONE', user], [-2, 'DOLOMITE', admin]]) {
    const row = await read(id, token);
    assert.equal(row.id, id);
    assert.equal(row.userId, id);
    assert.equal(row.parentId, null);
    assert.equal(Date.parse(row.createdAt), Date.parse('2026-11-01T00:00:00Z'));
    const input = aglomInput();
    input.aglomParameters.fluxType = fluxType;
    assert.deepEqual(row.input, input, 'Persisted DTO casing/enum must round-trip without losing PMPP or FeOinAgl');
    assert.equal(typeof row.result.calculationReceipt, 'string');
    assert.match(row.result.calculationReceipt, /^[A-Za-z0-9+/]+={0,2}\.[A-Za-z0-9+/]+={0,2}$/, 'Read must issue a signed receipt for the current reader');
    const expected = { message: 'Расчёт выполнен', ...camel(golden.Runs.find(x => x.FluxType === fluxType).Result) };
    assert.deepEqual(mathematicalResult(row.result), expected);
    assert.deepEqual(mathematicalResult(await calculate(row.input, token)), expected);
  }
  assert.equal(await read(-2, user), null);
  assert.equal((await read(-1, admin)).id, -1);
  const list = async token => (await success('{aglomCalculations(pageSize:100){items{id userId}}}', {}, token)).aglomCalculations.items;
  assert.deepEqual((await list(user)).filter(x => x.id < 0), [{ id: -1, userId: -1 }]);
  assert.deepEqual((await list(admin)).filter(x => x.id < 0).sort((a, b) => b.id - a.id), [{ id: -1, userId: -1 }, { id: -2, userId: -2 }]);
});
