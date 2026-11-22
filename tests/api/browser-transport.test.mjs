import test from 'node:test';
import assert from 'node:assert/strict';
import { createApi, typedInput } from '../../Soft/AglomSlagServer/wwwroot/api.js';

const response = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const authFailure = () => response({ errors: [{ message: 'Войдите', extensions: { code: 'AUTH_NOT_AUTHENTICATED' } }] });
const pair = (token = 'access', id = -1, expires = '2030-01-01T00:00:00Z') => ({
  accessToken: token, refreshToken: `refresh-${token}`, accessExpiresAt: expires,
  refreshExpiresAt: '2031-01-01T00:00:00Z', user: { userId: id, userName: 'Name', userEmail: 'user@example.invalid', admin: id === -2 }
});
const loginResponse = value => response({ data: { login: value } });
const body = options => JSON.parse(options.body);
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

function client(handler, now, getSessionStorage) {
  const calls = [];
  const api = createApi({ now, getSessionStorage, fetchImpl: async (path, options) => {
    calls.push({ path, options }); return handler(path, options, calls.length);
  } });
  return { api, calls };
}

function tabStorage() {
  const entries = new Map();
  return {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key)
  };
}

test('WEB-01 transport: credentials remain in memory; user copy and reset subscription expose no tokens', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get() { assert.fail('memory transport must not use sessionStorage'); } });
  const localOriginal = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { assert.fail('memory transport must not use localStorage'); } });
  try {
    const { api, calls } = client(() => loginResponse(pair()));
    await api.restoreSession();
    assert.equal(api.user, null); let resets = 0;
    const unsubscribe = api.onReset(() => resets++);
    const user = await api.login('user@example.invalid', 'password');
    assert.deepEqual(user, pair().user); assert.equal(resets, 1);
    api.user.userId = 999;
    assert.equal(api.user.userId, -1);
    assert.equal(api.accessToken, undefined); assert.equal(api.refreshToken, undefined);
    assert.deepEqual(body(calls[0].options).variables.input, { email: 'user@example.invalid', password: 'password' });
    assert.equal(calls[0].options.credentials, 'omit'); assert.ok(!calls[0].path.includes('password'));
    unsubscribe();
    assert.equal(createApi().user, null, 'a new client has no persisted session');
  } finally {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original); else delete globalThis.sessionStorage;
    if (localOriginal) Object.defineProperty(globalThis, 'localStorage', localOriginal); else delete globalThis.localStorage;
  }
});

test('WEB-01 transport: simultaneous expiry shares a single refresh and uses the rotated token', async () => {
  const pending = deferred(); let refreshes = 0;
  const { api, calls } = client((path, options) => {
    const input = body(options).variables?.input;
    if (input?.email) return loginResponse(pair('old', -1, '2020-01-01T00:00:00Z'));
    if (input?.refreshToken) { refreshes++; return pending.promise; }
    assert.equal(options.headers.get('Authorization'), 'Bearer new');
    return response({ data: { blastFurnaces: [] } });
  }, () => Date.parse('2026-01-01T00:00:00Z'));
  await api.login('user', 'pass');
  const first = api.furnaces(), second = api.furnaces(); await tick();
  assert.equal(refreshes, 1); assert.equal(calls.length, 2);
  pending.resolve(loginResponse(pair('new')));
  assert.deepEqual(await Promise.all([first, second]), [[], []]);
  assert.equal(calls.length, 4);
});

test('WEB-01 transport: explicit rejection retries once, resets after second rejection, and never loops', async () => {
  let refreshes = 0, writes = 0, resets = 0;
  const { api } = client((path, options) => {
    const input = body(options).variables?.input;
    if (input?.email) return loginResponse(pair());
    if (input?.refreshToken) { refreshes++; return loginResponse(pair('rotated')); }
    writes++; return authFailure();
  });
  api.onReset(() => resets++); await api.login('user', 'pass');
  await assert.rejects(api.delete(0, 1), { code: 'AUTH_NOT_AUTHENTICATED' });
  assert.equal(refreshes, 1); assert.equal(writes, 2); assert.equal(api.user, null); assert.equal(resets, 2);
});

test('WEB-01 transport: refresh success retries the rejected request with rotated credentials', async () => {
  let reads = 0;
  const { api } = client((path, options) => {
    const input = body(options).variables?.input;
    if (input?.email) return loginResponse(pair());
    if (input?.refreshToken) return loginResponse(pair('new'));
    if (++reads === 1) return authFailure();
    assert.equal(options.headers.get('Authorization'), 'Bearer new');
    return response({ data: { blastFurnaces: [{ bfId: 0, bfName: 'zero' }] } });
  });
  await api.login('user', 'pass'); assert.equal((await api.furnaces())[0].bfId, 0); assert.equal(reads, 2);
});

test('WEB-01 transport: network failure never retries a write or refreshes credentials', async () => {
  const { api, calls } = client((path, options) => body(options).variables?.input?.email
    ? loginResponse(pair()) : Promise.reject(new TypeError('network gone')));
  await api.login('user', 'pass');
  await assert.rejects(api.delete(-1, 1), /network gone/);
  assert.equal(calls.length, 2); assert.equal(api.user.userId, -1);
});

test('WEB-01 transport: logout revokes before resetting even when server rejects', async () => {
  const pending = deferred(); let resets = 0;
  const { api } = client((path, options) => body(options).variables?.input?.email ? loginResponse(pair()) : pending.promise);
  api.onReset(() => resets++); await api.login('user', 'pass');
  const logout = api.logout(); await tick();
  assert.equal(api.user.userId, -1); assert.equal(resets, 1);
  pending.resolve(response({ message: 'failure' }, 500));
  await assert.rejects(logout); assert.equal(api.user, null); assert.equal(resets, 2);
});

test('WEB-01 transport: a stale read/refresh and logout cannot overwrite a new account', async () => {
  for (const operation of ['read', 'refresh', 'logout']) {
    const pending = deferred(); let logins = 0;
    const { api } = client((path, options) => {
      if (body(options).variables?.input?.email) return loginResponse(pair(`login-${++logins}`, logins === 1 ? -1 : -2));
      return pending.promise;
    });
    await api.login('old', 'pass');
    const old = operation === 'read' ? api.furnaces() : operation === 'refresh' ? api.refresh() : api.logout();
    const rejection = assert.rejects(old, { code: 'ACCOUNT_CHANGED' }); await tick();
    await api.login('new', 'pass');
    pending.resolve(operation === 'refresh' ? loginResponse(pair('stale', -1)) : response({ data: { logout: true, blastFurnaces: [] } }));
    await rejection; assert.equal(api.user.userId, -2, operation);
  }
});

test('FE-AUTH-RELOAD-01: a stale login, refresh or logout cannot change the saved account', async t => {
  for (const [operation, lateResponse] of [
    ['login', () => loginResponse(pair('stale'))],
    ['refresh', () => loginResponse(pair('stale'))],
    ['refresh denial', authFailure],
    ['logout', () => response({ data: { logout: true } })]
  ]) await t.test(operation, async () => {
    const storage = tabStorage();
    const pending = deferred();
    const now = () => Date.parse('2026-01-01T00:00:00Z');
    const newAccount = pair('new', -2);
    const { api } = client((path, options) => {
      const { variables } = body(options);
      if (variables?.input?.email === 'old') return loginResponse(pair('old'));
      if (variables?.input?.email === 'new') return loginResponse(newAccount);
      return pending.promise;
    }, now, () => storage);
    await api.login('old', 'pass');

    const stale = operation === 'login' ? api.login('delayed', 'pass')
      : operation === 'logout' ? api.logout() : api.refresh();
    const rejected = assert.rejects(stale, { code: 'ACCOUNT_CHANGED' });
    assert.equal(storage.getItem('aglomslag.session'), null);
    await api.login('new', 'pass');
    pending.resolve(lateResponse());
    await rejected;

    assert.deepEqual(api.user, newAccount.user);
    assert.deepEqual(JSON.parse(storage.getItem('aglomslag.session')), newAccount);
  });
});

test('FE-AUTH-RELOAD-01: logout keeps storage empty if a pending refresh succeeds or revocation fails', async () => {
  const storage = tabStorage();
  const rotation = deferred(), revocation = deferred();
  const now = () => Date.parse('2026-01-01T00:00:00Z');
  const { api, calls } = client((path, options) => {
    const { variables, query } = body(options);
    if (variables?.input?.email) return loginResponse(pair());
    if (variables?.input?.refreshToken) return rotation.promise;
    assert.match(query, /logout/);
    assert.equal(options.headers.get('Authorization'), 'Bearer access');
    return revocation.promise;
  }, now, () => storage);
  await api.login('old', 'pass');
  assert.ok(storage.getItem('aglomslag.session'));

  const refresh = api.refresh();
  const reload = createApi({ now, getSessionStorage: () => storage, fetchImpl: () => assert.fail('replayed refresh') });
  await reload.restoreSession();
  assert.equal(reload.user, null);
  const logout = api.logout();
  assert.equal(calls.length, 3);

  rotation.resolve(loginResponse(pair('rotated')));
  await refresh;
  assert.equal(storage.getItem('aglomslag.session'), null);
  revocation.resolve(response({ message: 'unavailable' }, 500));
  await assert.rejects(logout, { code: 'REQUEST_FAILED' });
  assert.equal(api.user, null);
  assert.equal(storage.getItem('aglomslag.session'), null);
});

test('WEB-01 typed inputs: numeric/camel enums, names, nulls and known values survive while extensions are omitted', () => {
  const input = { periodKind: 1, oreAmountMode: 0, baseline: { topGas: { CO2: 0, H2: null, unknown: 9 }, future: 2 },
    values: [{ path: 'x', origin: 2, value: null, reason: 'known', future: 1 }], futureRoot: { keepOnDraft: true } };
  const before = structuredClone(input);
  assert.deepEqual(typedInput('ScenarioSnapshotV1Input', input), { periodKind: 'PROJECT', oreAmountMode: 'KG_PER_T_HM',
    baseline: { topGas: { co2: 0, h2: null } }, values: [{ path: 'x', origin: 'USER_INPUT', value: null, reason: 'known' }] });
  assert.deepEqual(input, before);
  for (const [type, count] of [['PeriodKind', 2], ['OreAmountMode', 2], ['ValueOrigin', 6]])
    for (let value = 0; value < count; value++) assert.equal(typeof typedInput(type, value), 'string');
  assert.equal(typedInput('PeriodKind', 'base'), 'BASE');
  assert.equal(typedInput('OreAmountMode', 'kgPerTHm'), 'KG_PER_T_HM');
  assert.equal(typedInput('ValueOrigin', 'legacyUnknown'), 'LEGACY_UNKNOWN');
  assert.equal(typedInput('FluxType', 0), 0, 'unrelated enum ordinals are never guessed');
});

test('WEB-01 transport: exact calculation JSON and optimistic save preserve version/id, typed data and nullable zero', async () => {
  const exact = '{"base":{"value":0.1234567890123456},"inputSnapshot":{"periodKind":1}}';
  const { api, calls } = client((path, options) => {
    const request = body(options);
    if (request.variables?.input?.email) return loginResponse(pair());
    if (request.query.includes('calculatePeriodPair')) return response({ data: { calculatePeriodPair: { modelVersion: 'v1', inputHash: 'exact', resultJson: exact } } });
    return response({ data: { updateCalcVariant: { variantId: 0, revision: 8 } } });
  });
  await api.login('user', 'pass');
  const result = await api.calculate({ periodKind: 1, oreAmountMode: 'fraction', future: 10 });
  assert.equal(result.resultJson, exact); assert.equal(result.base.value, 0.1234567890123456);
  assert.deepEqual(body(calls[1].options).variables.input, { periodKind: 'PROJECT', oreAmountMode: 'FRACTION' });
  await api.save(0, { bfId: -1, variantName: 'zero', calcDate: '2026-01-01T00:00:00Z', snapshot: { periodKind: 0 }, calculation: result }, 7);
  const variables = body(calls[2].options).variables;
  assert.equal(variables.id, 0); assert.equal(variables.version, 7); assert.equal(variables.input.isImport, false);
  assert.deepEqual(variables.input.calculation, { modelVersion: 'v1', inputHash: 'exact', resultJson: exact });
});
