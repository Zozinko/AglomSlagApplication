import type { AgloInput } from './aglo-input';
import type { WorkspaceApi } from './workspace-api';

export type AgloSummary = {
  id: number;
  userId: number;
  name: string;
  parentId: number | null;
  createdAt: string;
};

type AgloPage = { totalCount: number; items: AgloSummary[] };

export const agloTotals = {
  totalCharge: 'Шихта', totalFe: 'Fe', totalS: 'S', totalP: 'P', totalFeO: 'FeO',
  totalFe2O3: 'Fe₂O₃', totalCaO: 'CaO', totalSiO2: 'SiO₂', totalAl2O3: 'Al₂O₃',
  totalMgO: 'MgO', totalMnO: 'MnO', totalTiO2: 'TiO₂', totalZn: 'Zn', totalPMPP: 'ПМПП',
  caOSiO2: 'CaO/SiO₂', totalOxides: 'Сумма оксидов'
} as const;

export const agloComponentColumns = {
  reportComponentOfCharge: 'Шихта', reportFe: 'Fe', reportS: 'S', reportP: 'P', reportFeO: 'FeO',
  reportFe2O3: 'Fe₂O₃', reportCaO: 'CaO', reportSiO2: 'SiO₂', reportAl2O3: 'Al₂O₃',
  reportMgO: 'MgO', reportMnO: 'MnO', reportTiO2: 'TiO₂', reportZn: 'Zn', reportPMPP: 'ПМПП',
  reportCaO_SiO2: 'CaO/SiO₂', reportOxideSum: 'Сумма оксидов'
} as const;

export type AgloResult = Record<keyof typeof agloTotals, number> & {
  message: string;
  calculationReceipt: string;
  components: (Record<keyof typeof agloComponentColumns, number> & { componentName: string })[];
};

export type AgloSnapshot = AgloSummary & { input: AgloInput; result: AgloResult };
export type AgloCalculation = { input: AgloInput; result: AgloResult };

type AgloMaterial = {
  componentId: number;
  userId: number;
  componentName: string;
  feContent: number;
  siO2Content: number;
  al2O3Content: number;
  caOContent: number;
  mgOContent: number;
  sContent: number;
  mnOContent: number;
  tiO2Content: number;
};

const summary = 'id userId name parentId createdAt';
const inputFields = `compositionOfCokeAsh { fe caO siO2 al2O3 mgO p }
  compositionOfCoke { consumption percentAsh percentSulfur percentVolatiles }
  fluxAdditions { limestone { caO siO2 al2O3 mgO } dolomite { caO siO2 al2O3 mgO } }
  chargeComponents { name weight wet pmpp fe feO caO siO2 mgO al2O3 tiO2 s p cr zn mnO }
  aglomParameters { basicity feOinAgl fluxType }`;
const resultFields = `message calculationReceipt ${Object.keys(agloTotals).join(' ')}
  components { componentName ${Object.keys(agloComponentColumns).join(' ')} }`;

export class AgloResponseError extends Error {}

export function createAgloApi(api: Pick<WorkspaceApi, 'request'>, syncUser: () => void) {
  async function graph<T>(field: string, query: string, variables: object): Promise<T> {
    const payload = await api.request('/graphql', { method: 'POST', body: { query, variables } }) as
      { data?: Record<string, T> } | null;
    syncUser();
    if (!payload?.data || !(field in payload.data)) {
      throw new AgloResponseError('Сервер вернул неполный ответ.');
    }
    return payload.data[field];
  }

  return {
    list(page: number, pageSize: number) {
      return graph<AgloPage>('aglomCalculations', `query AglomCalculations($page: Int!, $pageSize: Int!) {
        aglomCalculations(page: $page, pageSize: $pageSize) { totalCount items { ${summary} } }
      }`, { page, pageSize });
    },
    read(calculationId: number) {
      return graph<AgloSnapshot | null>('aglomCalculationById', `query AglomCalculationById($calculationId: Int!) {
        aglomCalculationById(calculationId: $calculationId) { ${summary} input { ${inputFields} } result { ${resultFields} } }
      }`, { calculationId });
    },
    branch(calculationId: number) {
      return graph<AgloSummary[]>('aglomCalculationHistory', `query AglomCalculationHistory($calculationId: Int!) {
        aglomCalculationHistory(calculationId: $calculationId) { ${summary} }
      }`, { calculationId });
    },
    calculate(input: AgloInput) {
      return graph<AgloResult>('calculateAglom', `mutation CalculateAglom($input: CalculateAglomInput!) {
        calculateAglom(input: $input) { ${resultFields} }
      }`, { input });
    },
    save({ input, result }: AgloCalculation, name: string, parentId: number | null) {
      return graph<AgloSummary>('saveAglomCalculation', `mutation SaveAglomCalculation(
        $name: String!, $input: CalculateAglomInput!, $calculationReceipt: String!, $parentId: Int
      ) {
        saveAglomCalculation(name: $name, input: $input, calculationReceipt: $calculationReceipt, parentId: $parentId) { ${summary} }
      }`, { name, input, calculationReceipt: result.calculationReceipt, parentId });
    },
    saveMaterial({ input, result }: AgloCalculation, name: string | null) {
      return graph<AgloMaterial>('saveAglomMaterial', `mutation SaveAglomMaterial(
        $input: CalculateAglomInput!, $calculationReceipt: String!, $name: String
      ) {
        saveAglomMaterial(input: $input, calculationReceipt: $calculationReceipt, name: $name) {
          componentId userId componentName feContent siO2Content al2O3Content caOContent mgOContent sContent mnOContent tiO2Content
        }
      }`, { input, calculationReceipt: result.calculationReceipt, name });
    },
    rename(calculationId: number, name: string) {
      return graph<AgloSummary | null>('renameAglomCalculation', `mutation RenameAglomCalculation($calculationId: Int!, $name: String!) {
        renameAglomCalculation(calculationId: $calculationId, name: $name) { ${summary} }
      }`, { calculationId, name });
    },
    remove(calculationId: number) {
      return graph<boolean>('deleteAglomCalculation', `mutation DeleteAglomCalculation($calculationId: Int!) {
        deleteAglomCalculation(calculationId: $calculationId)
      }`, { calculationId });
    }
  };
}

export type AgloApi = ReturnType<typeof createAgloApi>;

export async function loadAgloHistory(api: AgloApi, isCurrent: () => boolean) {
  const pageSize = 100;
  const first = await api.list(1, pageSize);
  const items = new Map(first.items.map(item => [item.id, item]));
  for (let page = 2; (page - 1) * pageSize < first.totalCount && isCurrent(); page++) {
    const next = await api.list(page, pageSize);
    if (next.totalCount !== first.totalCount) break;
    for (const item of next.items) items.set(item.id, item);
  }
  if (isCurrent() && items.size !== first.totalCount) {
    throw new Error('История изменилась во время загрузки. Повторите запрос.');
  }
  return { items: [...items.values()], totalCount: first.totalCount };
}

export function agloTree(items: AgloSummary[]) {
  const ids = new Set(items.map(item => item.id));
  const children = new Map<number, AgloSummary[]>();
  const roots: AgloSummary[] = [];
  for (const item of items) {
    if (item.parentId === null || !ids.has(item.parentId)) {
      roots.push(item);
    } else {
      const siblings = children.get(item.parentId) ?? [];
      siblings.push(item);
      children.set(item.parentId, siblings);
    }
  }
  const rows: { item: AgloSummary; depth: number }[] = [];
  const stack = roots.reverse().map(item => ({ item, depth: 0 }));
  while (stack.length > 0) {
    const row = stack.pop()!;
    rows.push(row);
    const descendants = children.get(row.item.id) ?? [];
    for (let index = descendants.length - 1; index >= 0; index--) {
      stack.push({ item: descendants[index], depth: row.depth + 1 });
    }
  }
  return rows;
}
