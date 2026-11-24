import { chargeCompositionFields, type ChargeComposition } from './aglo-input';
import type { ComponentGuide, ComponentGuideInput } from './slag-types';
import type { Furnace, WorkspaceApi } from './workspace-api';

export const materialComposition = {
  feContent: 'Fe', feOContent: 'FeO', siO2Content: 'SiO₂', al2O3Content: 'Al₂O₃', caOContent: 'CaO',
  mgOContent: 'MgO', sContent: 'S', mnOContent: 'MnO', tiO2Content: 'TiO₂'
} as const;

type CompositionKey = keyof typeof materialComposition;
export const materialKeys = Object.keys(materialComposition) as CompositionKey[];
export type Composition = Pick<ComponentGuide, CompositionKey>;
type ChargeInput = ChargeComposition & { name: string };
export type ChargeComponent = ChargeInput & { id: number };

const componentFields = `componentId componentName userId ${materialKeys.join(' ')}`;
const chargeFields = `id name ${chargeCompositionFields.map(field => field.key).join(' ')}`;

export class CatalogResponseError extends Error {}

export function createCatalogApi(api: WorkspaceApi, syncUser: () => void) {
  async function graph<T>(field: string, query: string, variables: object = {}): Promise<T> {
    const response = await api.request('/graphql', { method: 'POST', body: { query, variables } }) as
      { data?: Record<string, T> } | null;
    syncUser();
    if (!response?.data || !(field in response.data)) throw new CatalogResponseError('Сервер вернул неполный ответ.');
    return response.data[field];
  }

  return {
    async furnaces() {
      const furnaces = await api.furnaces();
      syncUser();
      return furnaces;
    },
    addFurnace(bfName: string) {
      return graph<Furnace>('addBlastFurnace', 'mutation AddBlastFurnace($bfName: String!) { addBlastFurnace(bfName: $bfName) { bfId bfName } }', { bfName });
    },
    updateFurnace(bfId: number, bfName: string) {
      return graph<Furnace | null>('updateBlastFurnace', 'mutation UpdateBlastFurnace($bfId: Int!, $bfName: String!) { updateBlastFurnace(bfId: $bfId, bfName: $bfName) { bfId bfName } }', { bfId, bfName });
    },
    deleteFurnace(bfId: number) {
      return graph<boolean>('deleteBlastFurnace', 'mutation DeleteBlastFurnace($bfId: Int!) { deleteBlastFurnace(bfId: $bfId) }', { bfId });
    },
    materials() {
      return graph<ComponentGuide[]>('componentGuides', `query ComponentGuides { componentGuides { ${componentFields} } }`);
    },
    addMaterial(input: ComponentGuideInput) {
      return graph<ComponentGuide>('addComponentGuide', `mutation AddComponentGuide($input: ComponentGuideInput!) {
        addComponentGuide(input: $input) { ${componentFields} }
      }`, { input });
    },
    updateMaterial(componentId: number, input: ComponentGuideInput) {
      return graph<ComponentGuide | null>('updateComponentGuide', `mutation UpdateComponentGuide($componentId: Int!, $input: ComponentGuideInput!) {
        updateComponentGuide(componentId: $componentId, input: $input) { ${componentFields} }
      }`, { componentId, input });
    },
    deleteMaterial(componentId: number) {
      return graph<boolean>('deleteComponentGuide', 'mutation DeleteComponentGuide($componentId: Int!) { deleteComponentGuide(componentId: $componentId) }', { componentId });
    },
    chargeComponents() {
      return graph<ChargeComponent[]>('agloChargeComponents', `query AgloChargeComponents { agloChargeComponents { ${chargeFields} } }`);
    },
    addChargeComponent(input: ChargeInput) {
      return graph<ChargeComponent>('addAgloChargeComponent', `mutation AddAgloChargeComponent($input: AgloChargeComponentInput!) {
        addAgloChargeComponent(input: $input) { ${chargeFields} }
      }`, { input });
    },
    updateChargeComponent(componentId: number, input: ChargeInput) {
      return graph<ChargeComponent | null>('updateAgloChargeComponent', `mutation UpdateAgloChargeComponent($componentId: Int!, $input: AgloChargeComponentInput!) {
        updateAgloChargeComponent(componentId: $componentId, input: $input) { ${chargeFields} }
      }`, { componentId, input });
    },
    deleteChargeComponent(componentId: number) {
      return graph<boolean>('deleteAgloChargeComponent', `mutation DeleteAgloChargeComponent($componentId: Int!) {
        deleteAgloChargeComponent(componentId: $componentId)
      }`, { componentId });
    }
  };
}
