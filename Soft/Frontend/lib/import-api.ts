export type ImportRequest = (path: string, options?: {
  method?: 'POST';
  body?: FormData;
  signal?: AbortSignal;
}) => Promise<unknown>;

export type ImportCorrection = {
  period: string;
  field: string;
  rowId?: string;
  value: number;
  reason?: string;
};

export type ImportReceipt = {
  batchId: string;
  createdAt: string;
  source: { bfId: number; fileName: string; useAgglomerateScreeningsProxy: boolean };
  months: { period: string; variantId: number; repeated: boolean; originalBatchId: string; report: unknown }[];
};

export type ImportDiagnostic = {
  message: string;
  code: string;
  period?: string | null;
  source?: string | null;
  rowId?: string | null;
  missingFields?: string[] | null;
};

export function importForm(file: File, bfId: number, periods: string[], proxy: boolean, corrections: ImportCorrection[]) {
  const form = new FormData();
  form.append('file', file);
  form.append('bfId', String(bfId));
  form.append('periods', JSON.stringify(periods));
  form.append('useAgglomerateScreeningsProxy', String(proxy));
  if (corrections.length) form.append('corrections', JSON.stringify(corrections));
  return form;
}

export function importDiagnostics(error: unknown): ImportDiagnostic[] {
  if (!error || typeof error !== 'object' || !('details' in error)) return [];
  const details = error.details;
  if (!details || typeof details !== 'object' || !('errors' in details) || !Array.isArray(details.errors)) return [];
  return details.errors.filter(issue => typeof issue?.message === 'string' && typeof issue?.code === 'string');
}

export function readImportReceipt(value: unknown): ImportReceipt {
  const receipt = value as ImportReceipt | null;
  if (!receipt || typeof receipt.batchId !== 'string' || typeof receipt.createdAt !== 'string'
    || typeof receipt.source?.fileName !== 'string' || !Array.isArray(receipt.months) || !receipt.months.length
    || receipt.months.some(month => !month || typeof month.period !== 'string'
      || !Number.isInteger(month.variantId) || typeof month.repeated !== 'boolean')) {
    throw new Error('Сервер вернул неполный отчёт об импорте.');
  }
  return receipt;
}
