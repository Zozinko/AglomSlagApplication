import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const endpoint = () => process.env.GRAPHQL_TEST_URL;
assert.ok(endpoint(), 'Set GRAPHQL_TEST_URL to an isolated test API; use tests/Run-ApiTests.ps1.');
const requests = new URL('../../requests/', import.meta.url);

export const document = name => readFileSync(new URL(`operations/${name}.graphql`, requests), 'utf8');
export const example = name => JSON.parse(readFileSync(new URL(`examples/${name}.variables.json`, requests), 'utf8'));

export async function graphql(query, variables = {}, accessToken = process.env.API_TEST_ACCESS_TOKEN) {
  const response = await fetch(endpoint(), {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}) },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(60_000),
  });
  return { status: response.status, body: await response.json() };
}

// Explicit compatibility helper for pre-version CRUD regression cases only.
// graphql() itself stays raw: version/concurrency tests always use fixed tokens.
export async function graphqlWithCurrentVersion(query, variables = {}, accessToken = process.env.API_TEST_ACCESS_TOKEN) {
  const call = query.match(/\b(updateCalcVariant|deleteCalcVariant)\s*\(([^)]*)\)/);
  if (!call) return graphql(query, variables, accessToken);
  const idArg = call[2].match(/variantId\s*:\s*(\$[A-Za-z_][A-Za-z_0-9]*|-?\d+)/)?.[1];
  assert.ok(idArg, 'CRUD regression helper needs an explicit variantId argument');
  const id = idArg.startsWith('$') ? variables[idArg.slice(1)] : Number(idArg);
  const supplied = call[2].match(/expectedVersion\s*:\s*(\$[A-Za-z_][A-Za-z_0-9]*|-?\d+|null)/)?.[1];
  if (supplied && supplied !== '$expectedVersion') return graphql(query, variables, accessToken);
  const next = { ...variables };
  if (!Object.hasOwn(next, 'expectedVersion')) {
    const current = await graphql('query($id:Int!){calcVariantById(variantId:$id){revision}}', { id }, accessToken);
    assert.equal(current.body.errors, undefined, JSON.stringify(current.body.errors));
    // Missing/private rows must retain null/false semantics independently of token.
    next.expectedVersion = current.body.data.calcVariantById?.revision ?? null;
  }
  if (!/expectedVersion\s*:/.test(call[2])) {
    query = query.replace(call[0], call[0].replace(/\)$/, ',expectedVersion:$expectedVersion)'));
    const declaration = query.match(/^(\s*mutation(?:\s+[A-Za-z_][A-Za-z_0-9]*)?)\s*(\([^)]*\))?/);
    assert.ok(declaration, 'CRUD helper supports mutation documents');
    query = query.replace(declaration[0], declaration[1] + (declaration[2] ? declaration[2].slice(0, -1) + ',$expectedVersion:Int)' : '($expectedVersion:Int)'));
  }
  return graphql(query, next, accessToken);
}

export async function operation(name, variables = example(name)) {
  const response = await (name === 'UpdateCalcVariant' || name === 'DeleteCalcVariant' ? graphqlWithCurrentVersion : graphql)(document(name), variables);
  assert.equal(response.status, 200, `${name}: ${JSON.stringify(response.body)}`);
  assert.equal(response.body.errors, undefined, `${name}: ${JSON.stringify(response.body.errors)}`);
  assert.ok(response.body.data, `${name}: no data`);
  return response.body.data;
}

export function expectErrors(response, { field, messagePattern, code } = {}) {
  assert.ok([200, 400].includes(response.status), `Unexpected HTTP status ${response.status}`);
  assert.ok(response.body.errors?.length, 'Expected GraphQL errors; response data omitted to protect credentials and tokens');
  if (field) assert.ok(response.body.errors.some(error => error.path?.includes(field)), JSON.stringify(response.body));
  if (messagePattern) assert.match(JSON.stringify(response.body.errors), messagePattern);
  if (code) assert.ok(response.body.errors.some(error => error.extensions?.code === code), JSON.stringify(response.body));
  return response.body.errors;
}

export function componentInput(guide, overrides = {}) {
  const { componentId, componentName, feContent, siO2Content, al2O3Content, caOContent, mgOContent, sContent, mnOContent, tiO2Content } = guide;
  return { componentId, componentName, consumption: 1653.4, feContent, siO2Content, al2O3Content, caOContent, mgOContent, sContent, mnOContent, tiO2Content, ...overrides };
}

export function fixture(t) {
  const ids = { variants: [], guides: [], furnaces: [] };
  const name = () => `api-test-${randomUUID()}`;
  t.after(async () => {
    // Try every cleanup even if one fails, and report all failures to the runner.
    const failures = [];
    for (const [kind, op, field] of [
      ['variants', 'DeleteCalcVariant', 'variantId'],
      ['guides', 'DeleteComponentGuide', 'componentId'],
      ['furnaces', 'DeleteBlastFurnace', 'bfId'],
    ]) {
      for (const id of ids[kind].toReversed()) {
        try { await operation(op, { [field]: id }); } catch (error) { failures.push(error); }
      }
    }
    if (failures.length) throw new AggregateError(failures, 'Test data cleanup failed');
  });
  return {
    async furnace(bfName = name()) {
      const { addBlastFurnace } = await operation('AddBlastFurnace', { bfName });
      ids.furnaces.push(addBlastFurnace.bfId);
      return addBlastFurnace;
    },
    async guide(overrides = {}) {
      const input = { ...example('AddComponentGuide').input, componentName: name(), ...overrides };
      const { addComponentGuide } = await operation('AddComponentGuide', { input });
      ids.guides.push(addComponentGuide.componentId);
      return addComponentGuide;
    },
    async variant(bfId, components = [], overrides = {}) {
      const input = { ...example('AddCalcVariant').input, bfId, variantName: name(), ...overrides };
      const { addCalcVariant } = await operation('AddCalcVariant', { input, components });
      ids.variants.push(addCalcVariant.variantId);
      return addCalcVariant;
    },
  };
}

// Regression helper explicitly walks bounded pages; production API has no unlimited path.
export async function allVariantItems(filters = {}, token = process.env.API_TEST_ACCESS_TOKEN,
  fields = 'variantId revision userId bfId calcDate saveTime variantName isImport parentId') {
  const items = [];
  for (let page = 1; page <= 1000; page++) {
    const result = await graphql(`query($page:Int!,$bfId:Int,$userId:Int,$isImport:Boolean,$dateFrom:DateTime,$dateTo:DateTime){
      calcVariants(page:$page,pageSize:100,bfId:$bfId,userId:$userId,isImport:$isImport,dateFrom:$dateFrom,dateTo:$dateTo){
        items{${fields}} totalCount page pageSize}}`, { ...filters, page }, token);
    assert.equal(result.body.errors, undefined, JSON.stringify(result.body.errors));
    const batch = result.body.data.calcVariants;
    assert.equal(batch.page, page); assert.equal(batch.pageSize, 100);
    items.push(...batch.items);
    if (items.length >= batch.totalCount) {
      assert.equal(items.length, batch.totalCount); return items;
    }
    assert.equal(batch.items.length, 100, 'intermediate pages are full');
  }
  assert.fail('regression fixtures unexpectedly exceed 100000 variants');
}
