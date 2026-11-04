import assert from 'node:assert/strict';
import { success } from './aglom-helper.mjs';
export const materialFields = 'componentId componentName userId feContent siO2Content al2O3Content caOContent mgOContent sContent mnOContent tiO2Content';
export const materialQuery = `mutation($input:CalculateAglomInput!,$receipt:String!,$name:String){saveAglomMaterial(input:$input,calculationReceipt:$receipt,name:$name){${materialFields}}}`;
export const chemicalFields = ['fe','siO2','al2O3','caO','mgO','s','mnO','tiO2'];
export async function material(input, result, name, token) {
  return (await success(materialQuery, { input, receipt: result.calculationReceipt, name }, token)).saveAglomMaterial;
}
export async function guides(token) { return (await success(`{componentGuides{${materialFields}}}`, {}, token)).componentGuides; }
export async function deleteMaterial(id, token) {
  return (await success('mutation($id:Int!){deleteComponentGuide(componentId:$id)}', { id }, token)).deleteComponentGuide;
}
export async function updateMaterial(row, name, token) {
  const { componentId, ...input } = row;
  return (await success(`mutation($id:Int!,$input:ComponentGuideInput!){updateComponentGuide(componentId:$id,input:$input){${materialFields}}}`,
    { id: componentId, input: { ...input, componentName: name } }, token)).updateComponentGuide;
}
export function assertChemistry(row, result) {
  const total = result.components.find(x => x.componentName === 'Итог');
  for (const field of chemicalFields) {
    const report = 'report' + field[0].toUpperCase() + field.slice(1);
    assert.equal(Math.fround(row[field + 'Content']), Math.fround(total[report]), field);
  }
}
