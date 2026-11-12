import type { Variant, VariantPage, VariantQueryFilters, WorkspaceApi } from './workspace-api';

const apiPageSize = 100;

type VariantFilterValues = {
  bfId?: string;
  kind?: string;
  from?: string;
  to?: string;
  userId?: string;
};

export type VariantList = Pick<VariantPage, 'items' | 'totalCount'>;

export function variantFilters(values: VariantFilterValues, isAdmin: boolean): VariantQueryFilters {
  const { bfId = '', kind = '', from = '', to = '', userId = '' } = values;

  if (from && to && from >= to) {
    throw new Error('Дата окончания должна быть позже даты начала.');
  }

  return {
    bfId: bfId === '' ? undefined : Number(bfId),
    isImport: kind === '' ? undefined : kind === 'import',
    dateFrom: from ? `${from}T00:00:00.000Z` : undefined,
    dateTo: to ? `${to}T00:00:00.000Z` : undefined,
    userId: isAdmin && userId !== '' ? Number(userId) : undefined
  };
}

function savedAt(variant: Variant) {
  const date = variant.saveTime ?? variant.calcDate;
  // Date.parse keeps milliseconds. Compare the remaining DateTime digits on ties.
  const fraction = (date.match(/\.\d{3}(\d+)/)?.[1] ?? '').padEnd(4, '0');
  return { variant, milliseconds: Date.parse(date), fraction };
}

export async function loadVariants(
  api: Pick<WorkspaceApi, 'listVariants'>,
  filters: VariantQueryFilters,
  isCurrent: () => boolean
): Promise<VariantList | null> {
  const items = new Map<number, Variant>();
  let totalCount: number | undefined;

  for (let page = 1; ; page++) {
    const result = await api.listVariants({ ...filters, page, pageSize: apiPageSize });
    if (!isCurrent()) return null;

    totalCount ??= result.totalCount;
    if (result.totalCount !== totalCount) {
      throw new Error('Список изменился во время загрузки. Обновите данные.');
    }

    for (const variant of result.items) items.set(variant.variantId, variant);
    if (page * apiPageSize >= totalCount) break;
  }

  if (items.size !== totalCount) {
    throw new Error('Список изменился во время загрузки. Обновите данные.');
  }

  const bySaveTime = Array.from(items.values(), savedAt)
    .sort((left, right) => right.milliseconds - left.milliseconds
      || right.fraction.localeCompare(left.fraction)
      || right.variant.variantId - left.variant.variantId)
    .map(({ variant }) => variant);

  return { items: bySaveTime, totalCount };
}
