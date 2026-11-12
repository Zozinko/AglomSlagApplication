import { createApi as createLegacyApi } from '../../AglomSlagServer/wwwroot/api.js';

export type SessionIdentity = {
  userId: number;
  userName: string | null;
  userEmail: string;
  admin: boolean;
};

export type Furnace = {
  bfId: number;
  bfName: string;
};

export type Variant = {
  variantId: number;
  revision: number;
  userId: number;
  bfId: number;
  calcDate: string;
  saveTime: string | null;
  variantName: string;
  isImport: boolean;
  parentId: number | null;
};

export type VariantQueryFilters = {
  bfId?: number;
  isImport?: boolean;
  dateFrom?: string;
  dateTo?: string;
  userId?: number;
};

export type VariantPage = {
  items: Variant[];
  totalCount: number;
  page: number;
  pageSize: number;
};

export interface WorkspaceApi {
  readonly user: SessionIdentity | null;
  onReset(listener: () => void): () => void;
  login(email: string, password: string): Promise<SessionIdentity>;
  logout(): Promise<void>;
  furnaces(): Promise<Furnace[]>;
  listVariants(query: VariantQueryFilters & { page: number; pageSize: number }): Promise<VariantPage>;
}

// The transport is shared with the HTML client. These types describe the fields selected in api.js.
export const createApi: () => WorkspaceApi = createLegacyApi;
