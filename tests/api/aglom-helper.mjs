import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { example, graphql } from './helpers.mjs';

export const summaryFields = 'id userId name parentId createdAt';
export const inputFields = `compositionOfCokeAsh{fe caO siO2 al2O3 mgO p}
  compositionOfCoke{consumption percentAsh percentSulfur percentVolatiles}
  fluxAdditions{limestone{caO siO2 al2O3 mgO} dolomite{caO siO2 al2O3 mgO}}
  chargeComponents{name weight wet pmpp fe feO caO siO2 mgO al2O3 tiO2 s p cr zn mnO}
  aglomParameters{basicity feOinAgl fluxType}`;
export const resultFields = `message calculationReceipt totalCharge totalFe totalS totalP totalFeO totalFe2O3
  totalCaO totalSiO2 totalAl2O3 totalMgO totalMnO totalTiO2 totalZn totalPMPP caOSiO2 totalOxides
  components{componentName reportComponentOfCharge reportFe reportS reportP reportFeO reportFe2O3
    reportCaO reportSiO2 reportAl2O3 reportMgO reportMnO reportTiO2 reportZn reportPMPP reportCaO_SiO2 reportOxideSum}`;
export const fullFields = `${summaryFields} input{${inputFields}} result{${resultFields}}`;
export const saveQuery = `mutation($name:String!,$input:CalculateAglomInput!,$receipt:String!,$parentId:Int){
  saveAglomCalculation(name:$name,input:$input,calculationReceipt:$receipt,parentId:$parentId){${fullFields}}}`;
export const aglomInput = (overrides = {}) => {
  const { userId, createPreset, ...input } = example('CalculateAglom').input;
  return { ...input, ...overrides };
};
export async function success(query, variables = {}, token = process.env.API_TEST_ACCESS_TOKEN) {
  const response = await graphql(query, variables, token);
  assert.equal(response.status, 200);
  // Avoid dumping potentially large signed receipts when reporting test failures.
  assert.equal(response.body.errors, undefined, JSON.stringify(response.body.errors));
  return response.body.data;
}
export async function calculate(input, token) {
  return (await success(`mutation($input:CalculateAglomInput!){calculateAglom(input:$input){${resultFields}}}`, { input }, token)).calculateAglom;
}
export async function save(input, result, name, parentId = null, token) {
  return (await success(saveQuery, { name, input, receipt: result.calculationReceipt, parentId }, token)).saveAglomCalculation;
}
export async function read(id, token) {
  return (await success(`query($id:Int!){aglomCalculationById(calculationId:$id){${fullFields}}}`, { id }, token)).aglomCalculationById;
}
export async function rename(id, name, token) {
  return (await success(`mutation($id:Int!,$name:String!){renameAglomCalculation(calculationId:$id,name:$name){${summaryFields}}}`, { id, name }, token)).renameAglomCalculation;
}
export async function remove(id, token) {
  return (await success('mutation($id:Int!){deleteAglomCalculation(calculationId:$id)}', { id }, token)).deleteAglomCalculation;
}
export function mathematicalResult(result) {
  const { calculationReceipt, ...snapshot } = result;
  return snapshot;
}
export function aglomFixture(t, token) {
  const ids = [];
  const name = () => `aglom-${randomUUID()}`;
  t.after(async () => {
    const failures = [];
    for (const id of ids.toReversed()) {
      try { await remove(id, token); } catch (error) { failures.push(error); }
    }
    if (failures.length) throw new AggregateError(failures, 'Aglom fixture cleanup failed');
  });
  return {
    ids, name,
    async save(input, result, displayName = name(), parentId = null) {
      const row = await save(input, result, displayName, parentId, token);
      ids.push(row.id);
      return row;
    },
  };
}
