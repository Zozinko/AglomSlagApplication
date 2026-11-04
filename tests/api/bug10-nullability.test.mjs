import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { document, example, expectErrors, graphql, operation } from './helpers.mjs';
import { aglomFixture, aglomInput, calculate, mathematicalResult, read, success } from './aglom-helper.mjs';
import { referenceCalculation, referenceInput } from './reference-input.mjs';

const aglomGolden = JSON.parse(readFileSync(new URL('../../tasks/AGLO-04/dll-output-example.json', import.meta.url), 'utf8'));
const referenceGolden = JSON.parse(readFileSync(new URL('../fixtures/ref05/reference-golden.json', import.meta.url), 'utf8'));
const camel = value => Array.isArray(value) ? value.map(camel) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key[0].toLowerCase() + key.slice(1), camel(item)])) : value;
const aglomQuery = 'mutation($input:CalculateAglomInput!){calculateAglom(input:$input){message}}';

function coercionFailure(response) {
  const errors = expectErrors(response);
  assert.equal(response.body.data, undefined, 'invalid required input must not execute a resolver');
  assert.ok(errors.every(error => error.path === undefined));
}

test('BUG-10: live SDL keeps required names without defaults, including saved Aglom input', async () => {
  const url = new URL(process.env.GRAPHQL_TEST_URL);
  url.searchParams.set('sdl', '');
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  assert.equal(response.status, 200);
  const sdl = await response.text();
  for (const [kind, type, field, expected] of [
    ['input', 'ChargeComponentInput', 'name', 'String!'],
    ['type', 'AglomComponentResult', 'componentName', 'String!'],
    ['type', 'AglomChargeComponentSnapshot', 'name', 'String!'],
    ['input', 'MaterialInput', 'sourcename', 'String!'],
    ['input', 'ComponentGuideInput', 'componentName', 'String!'],
    ['input', 'InputDataModelInput', 'coke', 'InputDataCokeInput!'],
    ['input', 'InputDataModelInput', 'iron', 'InputDataIronInput!'],
    ['input', 'InputDataModelInput', 'slag', 'InputDataSlagInput!'],
    ['input', 'InputDataModelInput', 'components', '[MaterialInput!]!'],
  ]) {
    const body = sdl.match(new RegExp(`\\b${kind} ${type} \\{([^}]+)\\}`))?.[1];
    assert.ok(body, type);
    const line = body.split('\n').find(line => line.trimStart().startsWith(`${field}:`));
    assert.equal(line?.trim(), `${field}: ${expected}`, `${type}.${field} must stay required with no default`);
  }
});

test('BUG-10: Aglom missing/null names fail coercion; empty/whitespace names fail validation', async () => {
  for (const value of [undefined, null, '', ' \t\r\n ']) {
    const input = aglomInput();
    if (value === undefined) delete input.chargeComponents[0].name;
    else input.chargeComponents[0].name = value;
    const response = await graphql(aglomQuery, { input });
    if (value == null) coercionFailure(response);
    else expectErrors(response, { field: 'calculateAglom', code: 'VALIDATION_FAILED' });
  }
});

for (const fluxType of ['LIMESTONE', 'DOLOMITE']) {
  test(`BUG-10: ${fluxType} preserves complete named output and typed JSON snapshots`, async t => {
    const fixture = aglomFixture(t);
    const input = aglomInput();
    input.aglomParameters.fluxType = fluxType;
    // A distinctive input name must survive typed receipt/snapshot deserialization.
    // Output report names are DLL aggregate labels (e.g. «Шихта»), checked against the golden.
    input.chargeComponents[0].name = `BUG-10 ${fluxType} Руда №1`;
    const expected = { message: 'Расчёт выполнен', ...camel(aglomGolden.Runs.find(run => run.FluxType === fluxType).Result) };
    const result = await calculate(input);
    assert.deepEqual(mathematicalResult(result), expected);
    assert.ok(result.components.every(row => typeof row.componentName === 'string' && row.componentName.trim()));
    const saved = await fixture.save(input, result);
    const reopened = await read(saved.id);
    for (const row of [saved, reopened]) {
      assert.deepEqual(row.input, input);
      assert.deepEqual(mathematicalResult(row.result), expected);
    }
    assert.deepEqual(mathematicalResult(await calculate(reopened.input)), expected);
  });
}

test('BUG-10: slag required objects and material names retain coercion and validation', async () => {
  for (const field of ['coke', 'iron', 'slag', 'components']) {
    for (const value of [undefined, null]) {
      const variables = example('CalculateSlagMode');
      if (value === undefined) delete variables.input[field];
      else variables.input[field] = value;
      coercionFailure(await graphql(document('CalculateSlagMode'), variables));
    }
  }
  for (const value of [undefined, null, '', ' \t ']) {
    const variables = example('CalculateSlagMode');
    if (value === undefined) delete variables.input.components[0].sourcename;
    else variables.input.components[0].sourcename = value;
    const response = await graphql(document('CalculateSlagMode'), variables);
    if (value == null) coercionFailure(response);
    else expectErrors(response, { field: 'calculateSlagMode', code: 'VALIDATION_FAILED' });
  }
  const variables = example('CalculateSlagMode');
  const result = (await operation('CalculateSlagMode', variables)).calculateSlagMode;
  assert.deepEqual(result.materialParts.flat().map(part => part.key).sort(), variables.input.components.map(row => row.sourcename).sort());
  const total = variables.input.components.reduce((sum, row) => sum + row.consumption, 0);
  assert.ok(Math.abs(result.totalMat - total) < 1e-5, 'existing legacy mass tolerance');
  assert.equal(result.slagOut, result.balSlagMass);
});

test('BUG-10: slag reference calculation keeps independent golden results after DTO defaults', async () => {
  const source = referenceGolden.cases.find(row => row.caseId === 'historical-json/gas-plus-10');
  const result = (await success(referenceCalculation, { input: referenceInput(source.caseId) })).calculatePeriodPair;
  for (const [actual, expected] of [
    [result.base.balance.oreRate, source.baseResult.Balance.OreRate],
    [result.base.balance.slagMass, source.baseResult.Balance.SlagMass],
    [result.project.balance.oreRate, source.projectResult.Balance.OreRate],
    [result.project.balance.slagMass, source.projectResult.Balance.SlagMass],
    [result.project.finalSlag.eta1450, source.projectResult.FinalSlag.Eta1450],
    [result.project.finalSlag.tempAt7Poise, source.projectResult.FinalSlag.TempAt7Poise],
  ]) assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`);
});
