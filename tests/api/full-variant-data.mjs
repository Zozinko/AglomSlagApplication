import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { graphql, graphqlWithCurrentVersion } from './helpers.mjs';

export const fullFields = `revision variantId userId bfId calcDate saveTime variantName isImport parentId
  cokeConsumption cokeSContent slagSContent ciSContent ciTemperature
  snapshotJson snapshot { schemaVersion periodKind oreAmountMode baseline { productivityTDay coke { ashPct } } }
  componentVariants { componentId }`;
export const fullRead = `query($id:Int!){calcVariantById(variantId:$id){${fullFields}}}`;
export const fullAdd = `mutation($input:CalcVariantInput!){addCalcVariant(input:$input){${fullFields}}}`;
export const fullUpdate = `mutation($id:Int!,$input:CalcVariantInput!,$expectedVersion:Int){updateCalcVariant(variantId:$id,input:$input,expectedVersion:$expectedVersion){${fullFields}}}`;
export const projectCreate = `mutation($id:Int!,$name:String!){createProjectVariant(sourceVariantId:$id,name:$name){${fullFields}}}`;
export async function success(query, variables = {}, token = process.env.API_TEST_ACCESS_TOKEN) {
  const result = await graphqlWithCurrentVersion(query, variables, token);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.errors, undefined, JSON.stringify(result.body.errors));
  return result.body.data;
}
export async function roleTokens() {
  const tokens = {};
  for (const role of ['USER', 'ADMIN']) {
    const result = await success('mutation($input:LoginInput!){login(input:$input){accessToken}}', {
      input: { email: process.env[`API_TEST_${role}_EMAIL`], password: process.env[`API_TEST_${role}_PASSWORD`] },
    }, null);
    tokens[role.toLowerCase()] = result.login.accessToken;
  }
  return tokens;
}
export const composition = (overrides = {}) => ({
  fe: 57.1234567890123, feO: 7.1234567890123, fe2O3: null, siO2: 5.8, al2O3: 1.7,
  caO: 8.72, mgO: 1.6, mnO: 0.19, tiO2: 0.24, p: null, s: 0, zn: null,
  lossOnIgnition: 0, h2O: null, cr: 0, ...overrides,
});
const material = (rowId, amount) => ({ rowId, componentGuideId: null, name: rowId, amount,
  moisturePct: null, reducibility: 0, composition: composition() });
export const snapshot = () => ({
  schemaVersion: 1, periodKind: 'BASE', oreAmountMode: 'KG_PER_T_HM',
  baseline: {
    name: 'Precision baseline', productivityTDay: 1234.567890123456, slagRateKgPerTHm: null,
    dustKgPerTHm: 0, hotMetalTemperatureC: 1450.123456789012,
    blast: { flowM3Min: null, pressureAti: null, temperatureC: 1200, humidityGm3: null, oxygenPct: 21, naturalGasM3PerTHm: 0 },
    topGas: { co: null, co2: 0, h2: null },
    hotMetal: { si: 0.512345678901234, s: null, mn: 0.2, c: 4.7, p: null, ti: 0, cr: 0 },
    slag: { caO: null, siO2: null, al2O3: null, mgO: null, s: null, tiO2: 0, mnO: null, feO: null },
    coke: { rateKgPerTHm: null, ashPct: 12.71234567890123, sulfurPct: 0, volatilesPct: null,
      durabilityM25: null, abrasionM10: null, hotStrength: null, reactivity: null, fractionOver80: null,
      ashComposition: composition({ fe: null, caO: 7.8 }) },
    ironOreMaterials: [material('ore:one', 1000.123456789012), material('ore:two', 500.9876543210987)],
    fluxes: [material('flux:lime', 25.12345678901234)],
  },
  projectInputs: null,
  coefficients: { version: 'ref02-test', coke: [{ key: 'NaturalGasReplacement', value: -0.1234567890123456 }], productivity: [{ key: 'HotBlast', value: 0 }] },
  limits: { minViscosity1450: null, normalViscosity1450: 4, maxViscosity1450: 8,
    maxGradient7To25: null, maxGradient1400To1500: null, dustFeOPct: null },
  source: { kind: 'manual', fileName: null, fileSha256: null, description: 'test', sourceVariantId: null, comparisonBaseVariantId: null, sourceRevision: null, comparisonBaseRevision: null, sourceId: null, batchId: null, period: null, datePrecision: null, templateVersion: null },
  values: [{ path: 'baseline.coke.ashPct', origin: 'USER_INPUT', value: 12.71234567890123, reason: null }],
  userComment: 'double precision, null and zero',
});
export const fullInput = (data = snapshot(), overrides = {}) => ({
  bfId: -1, calcDate: '2026-01-02T03:04:05Z', variantName: `full-${randomUUID()}`, isImport: false,
  snapshot: data, ...overrides,
});
// GraphQL uses co2; System.Text.Json camel-cases CO2 to cO2. Enums also differ.
export function inputSnapshot(json) {
  const result = structuredClone(json);
  const clean = value => {
    if (Array.isArray(value)) { value.forEach(clean); return; }
    if (!value || typeof value !== 'object') return;
    for (const key of Object.keys(value)) {
      if (key.startsWith('future')) delete value[key];
      else clean(value[key]);
    }
    if (Object.hasOwn(value, 'cO2')) { value.co2 = value.cO2; delete value.cO2; }
  };
  clean(result);
  result.periodKind = result.periodKind.toUpperCase();
  result.oreAmountMode = result.oreAmountMode === 'fraction' ? 'FRACTION' : 'KG_PER_T_HM';
  for (const item of result.values) item.origin = ({ userInput: 'USER_INPUT', legacyUnknown: 'LEGACY_UNKNOWN' })[item.origin] ?? item.origin.toUpperCase();
  return result;
}
export function fullFixture(t, token) {
  const ids = [];
  t.after(async () => {
    for (const id of ids.toReversed()) await success('mutation($id:Int!){deleteCalcVariant(variantId:$id)}', { id }, token);
  });
  return {
    ids,
    async add(input = fullInput()) {
      const row = (await success(fullAdd, { input }, token)).addCalcVariant;
      ids.push(row.variantId); return row;
    },
    async project(id, name = `project-${randomUUID()}`) {
      const row = (await success(projectCreate, { id, name }, token)).createProjectVariant;
      ids.push(row.variantId); return row;
    },
    async read(id) { return (await success(fullRead, { id }, token)).calcVariantById; },
    async update(row, data, overrides = {}) {
      return (await success(fullUpdate, { id: row.variantId, input: fullInput(data, { bfId: row.bfId, variantName: row.variantName, calcDate: row.calcDate, ...overrides }) }, token)).updateCalcVariant;
    },
  };
}

export function storageSnapshot(input) {
  const result = structuredClone(input);
  if (Object.hasOwn(result.baseline.topGas, 'co2')) { result.baseline.topGas.cO2 = result.baseline.topGas.co2; delete result.baseline.topGas.co2; }
  result.periodKind = result.periodKind.toLowerCase();
  result.oreAmountMode = result.oreAmountMode === 'FRACTION' ? 'fraction' : 'kgPerTHm';
  for (const item of result.values) item.origin = ({ USER_INPUT: 'userInput', LEGACY_UNKNOWN: 'legacyUnknown' })[item.origin] ?? item.origin.toLowerCase();
  return result;
}
