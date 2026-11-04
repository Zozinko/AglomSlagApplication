import test from 'node:test';
import assert from 'node:assert/strict';
import { allVariantItems, document, example, expectErrors, graphql } from './helpers.mjs';
import { aglomInput, resultFields, success } from './aglom-helper.mjs';
import { fullFixture, fullInput, roleTokens } from './full-variant-data.mjs';
import { referenceInput } from './reference-input.mjs';

const aglomQuery = `mutation($input:CalculateAglomInput!){calculateAglom(input:$input){${resultFields}}}`;
const referenceQuery = `mutation($input:ScenarioSnapshotV1Input!){calculatePeriodPair(input:$input){
  modelVersion diagnostics{severity code path message}
  base{finalSlag{slagTemperature tempAt25Poise}}
  project{finalSlag{slagTemperature tempAt25Poise}}
}}`;
const asBase = input => ({ ...input, periodKind: 'BASE', oreAmountMode: 'KG_PER_T_HM', projectInputs: null });
const aglomRows = async token => (await success(`{
  aglomCalculations(page:1,pageSize:100){totalCount items{id name parentId createdAt}}
}`, {}, token)).aglomCalculations;
const history = async (id, token) => (await success(`query($id:Int!){
  variantHistory(variantId:$id){revision operation snapshotJson calculation{resultJson}}
}`, { id }, token)).variantHistory;

test('BUG-08: overflowing finite baseline ore amounts fail before Core without changing either saved area or history', async t => {
  const { user } = await roleTokens();
  const f = fullFixture(t, user);
  const row = await f.add(fullInput(asBase(referenceInput())));
  const before = {
    variants: await allVariantItems({}, user), row: await f.read(row.variantId),
    history: await history(row.variantId, user), aglom: await aglomRows(user),
  };
  for (const kind of ['BASE', 'PROJECT']) {
    const input = kind === 'BASE' ? asBase(referenceInput()) : referenceInput();
    const active = input.baseline.ironOreMaterials.filter(x => x.amount > 0);
    assert.ok(active.length >= 2, 'fixture needs two fully specified active materials');
    active[0].amount = Number.MAX_VALUE;
    active[1].amount = Number.MAX_VALUE;
    assert.ok(active.every(x => Number.isFinite(x.amount)), 'every source amount remains finite');
    assert.equal(active.reduce((sum, x) => sum + x.amount, 0), Infinity);
    const response = await graphql(referenceQuery, { input }, user);
    expectErrors(response, { code: 'VALIDATION_FAILED', field: 'calculatePeriodPair', messagePattern: /baseline\.ironOreMaterials/ });
    assert.equal(response.body.data?.calculatePeriodPair ?? null, null);
  }
  assert.deepEqual(await allVariantItems({}, user), before.variants);
  assert.deepEqual(await f.read(row.variantId), before.row);
  assert.deepEqual(await history(row.variantId, user), before.history);
  assert.deepEqual(await aglomRows(user), before.aglom);
});

for (const area of [
  { name: 'slag DLL', input: () => example('CalculateSlagMode').input, query: document('CalculateSlagMode'),
    rows: x => x.components, amount: 'consumption', field: 'calculateSlagMode' },
  { name: 'Aglom DLL', input: () => {
    const input = aglomInput();
    input.chargeComponents.push({ ...structuredClone(input.chargeComponents[0]), name: 'BUG-08-second-ore' });
    return input;
  }, query: aglomQuery,
    rows: x => x.chargeComponents, amount: 'weight', field: 'calculateAglom' },
]) {
  test(`BUG-08: ${area.name} rejects invalid amounts and preserves legal individual zero`, async t => {
    const { user } = await roleTokens();
    const beforeVariants = await allVariantItems({}, user);
    const beforeAglom = await aglomRows(user);
    for (const [name, mutate] of [
      ['empty list', (input, rows) => rows.splice(0)],
      ['all zero', (input, rows) => rows.forEach(x => { x[area.amount] = 0; })],
      ['individual negative with positive total', (input, rows) => { rows[0][area.amount] = -1; }],
      ['finite amounts with overflowing sum', (input, rows) => {
        assert.ok(rows.length >= 2);
        rows[0][area.amount] = Number.MAX_VALUE;
        rows[1][area.amount] = Number.MAX_VALUE;
      }],
    ]) {
      await t.test(name, async () => {
        const input = area.input();
        mutate(input, area.rows(input));
        const response = await graphql(area.query, { input }, user);
        expectErrors(response, { field: area.field, code: 'VALIDATION_FAILED' });
        assert.equal(response.body.data?.[area.field] ?? null, null);
      });
    }
    for (const invalidNumber of ['NaN', 'Infinity', '-Infinity']) {
      await t.test(`GraphQL Float rejects ${invalidNumber}`, async () => {
        const input = area.input();
        // JSON cannot encode non-finite numeric values. Explicit spellings must
        // fail scalar coercion rather than reaching the DLL as numbers.
        area.rows(input)[0][area.amount] = invalidNumber;
        const response = await graphql(area.query, { input }, user);
        expectErrors(response);
        assert.equal(response.body.data, undefined);
        assert.ok(response.body.errors.every(x => x.path === undefined));
      });
    }
    const zero = area.input();
    const rows = area.rows(zero);
    rows[0][area.amount] = 0;
    const result = (await success(area.query, { input: zero }, user))[area.field];
    assert.ok(result, 'an unused zero row must not block a valid calculation');
    const finite = value => {
      if (typeof value === 'number') assert.ok(Number.isFinite(value));
      else if (value && typeof value === 'object') Object.values(value).forEach(finite);
    };
    finite(result);
    assert.deepEqual(await allVariantItems({}, user), beforeVariants);
    assert.deepEqual(await aglomRows(user), beforeAglom);
  });
}

test('BUG-08: accepted reference calculates BASE/PROJECT below conditional T25 and explicitly reports unavailable phase checking', async () => {
  const { user } = await roleTokens();
  for (const kind of ['BASE', 'PROJECT']) {
    const input = kind === 'BASE' ? asBase(referenceInput()) : referenceInput();
    input.baseline.hotMetalTemperatureC = 1300;
    if (input.projectInputs) input.projectInputs.hotMetalTemperatureC = 1300;
    const result = (await success(referenceQuery, { input }, user)).calculatePeriodPair;
    assert.equal(result.modelVersion, 'lavrov-core-1.26.09.03-r1');
    assert.deepEqual(result.diagnostics.filter(x => x.code === 'REFERENCE_PHASE_CHECK_UNAVAILABLE'), [{
      severity: 'Info', code: 'REFERENCE_PHASE_CHECK_UNAVAILABLE', path: 'slag',
      message: 'В принятом эталоне нет отдельной проверки liquidus/solidus. T25 — условный показатель вязкости; новый фазовый запрет не применяется.',
    }]);
    for (const period of [result.base, result.project].filter(Boolean)) {
      assert.ok(Number.isFinite(period.finalSlag.tempAt25Poise));
      assert.ok(period.finalSlag.slagTemperature < period.finalSlag.tempAt25Poise,
        'the conditional viscosity temperature must not become an invented phase refusal');
    }
    assert.equal(result.project === null, kind === 'BASE');
  }
});
