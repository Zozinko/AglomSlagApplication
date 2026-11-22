import { typedInput } from '../../AglomSlagServer/wwwroot/api.js';
import type { CalculationSnapshot, ComponentGuide, SlagSaveInput, SlagSnapshot, SlagVariant } from './slag-types';
import type { WorkspaceApi } from './workspace-api';

const brief = 'variantId revision userId bfId calcDate saveTime variantName isImport parentId';
const full = `${brief} snapshotJson calculation { modelVersion inputHash resultJson }
  blastFurnace { bfId bfName } parent { ${brief} } children { ${brief} }
  cokeConsumption cokeSContent cokeAshAmount cokeAshCaOContent cokeAshSiO2Content cokeAshAl2O3Content cokeAshMgOContent
  slagSContent slagCaOContent slagSiO2Content slagTiO2Content slagAl2O3Content slagMgOContent
  ciTemperature ciSiContent ciSContent ciMnContent ciCContent ciTiContent ciCrContent
  componentVariants { variantId componentId componentName consumption feContent siO2Content al2O3Content caOContent mgOContent sContent mnOContent tiO2Content }`;

async function graph<T>(api: WorkspaceApi, query: string, variables: Record<string, unknown>): Promise<T> {
  const payload = await api.request('/graphql', { method: 'POST', body: { query, variables } }) as { data?: T } | null;
  if (!payload?.data) throw new Error('Сервер вернул неполный ответ.');
  return payload.data;
}

export async function readSlagVariant(api: WorkspaceApi, id: number) {
  const { calcVariantById } = await graph<{ calcVariantById: SlagVariant | null }>(
    api, `query($id:Int!){calcVariantById(variantId:$id){${full}}}`, { id }
  );
  if (!calcVariantById) throw new Error('Запись недоступна или удалена.');
  return calcVariantById;
}

export async function addSlagVariant(api: WorkspaceApi, input: SlagSaveInput & { userId: number }) {
  const { addCalcVariant } = await graph<{ addCalcVariant: SlagVariant }>(api,
    `mutation($input:CalcVariantInput!){addCalcVariant(input:$input,components:[]){${full}}}`,
    { input: typedInput('CalcVariantInput', { isImport: false, ...input }) }
  );
  return addCalcVariant;
}

export async function createManualBaseVariant(api: WorkspaceApi, id: number, version: number,
  draft: { variantName: string; snapshot: SlagSnapshot; calculation?: CalculationSnapshot }) {
  const { createManualBaseVariant } = await graph<{ createManualBaseVariant: SlagVariant }>(
    api, `mutation($id:Int!,$name:String!,$version:Int!,$snapshot:ScenarioSnapshotV1Input,$calculation:CalculationSnapshotV1Input){
      createManualBaseVariant(sourceVariantId:$id,name:$name,expectedSourceVersion:$version,snapshot:$snapshot,calculation:$calculation){${full}}
    }`, { id, name: draft.variantName, version, snapshot: typedInput('ScenarioSnapshotV1Input', draft.snapshot),
      calculation: typedInput('CalculationSnapshotV1Input', draft.calculation) }
  );
  return createManualBaseVariant;
}

export async function readSlagMaterials(api: WorkspaceApi) {
  const { componentGuides } = await graph<{ componentGuides: ComponentGuide[] }>(
    api, '{componentGuides{componentId componentName userId feContent siO2Content al2O3Content caOContent mgOContent sContent mnOContent tiO2Content}}',
    {}
  );
  return componentGuides;
}
