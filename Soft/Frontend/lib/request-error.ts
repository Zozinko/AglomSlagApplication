import { ApiError } from '../../AglomSlagServer/wwwroot/api.js';

export function requestErrorCode(error: unknown): string | undefined {
  return error instanceof ApiError ? error.code : undefined;
}

export function requestError(error: unknown): string {
  if (error instanceof TypeError) return 'Не удалось связаться с сервером. Повторите попытку.';
  return error instanceof Error ? error.message : 'Не удалось выполнить запрос.';
}

export function workspaceRequestError(error: unknown): string {
  const code = requestErrorCode(error);
  if (code === 'INTERNAL_ERROR' || code === 'REQUEST_FAILED' || code?.startsWith('HC')) {
    return 'Сервер не смог выполнить запрос. Повторите попытку.';
  }
  return requestError(error);
}
