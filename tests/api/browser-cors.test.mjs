import test from 'node:test';
import assert from 'node:assert/strict';
import { graphql, expectErrors } from './helpers.mjs';

const allowed = 'http://localhost:4173'; // Explicit test-only origin in compose.api-tests.yml.
const outside = 'http://outside.invalid:4173';
const endpoint = () => process.env.GRAPHQL_TEST_URL;
const apiUrl = path => new URL(path, endpoint());
const authDocument = 'mutation($input:LoginInput!){login(input:$input){accessToken refreshToken user{userId}}}';
const post = (query, variables, token, origin = allowed) => fetch(endpoint(), { method: 'POST',
  headers: { 'content-type': 'application/json', origin, ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify({ query, variables }) });

test('WEB-01: anonymous preflight permits configured origin/header/method without running business code', async () => {
  const before = await graphql('{calcVariants{totalCount}}');
  assert.equal(before.body.errors, undefined);
  for (const path of ['/graphql', '/api/imports', '/api/imports/specification', '/api/scenarios/import']) {
    const response = await fetch(apiUrl(path), { method: 'OPTIONS', headers: {
      origin: allowed, 'access-control-request-method': path.endsWith('specification') ? 'GET' : 'POST',
      'access-control-request-headers': 'authorization,content-type'
    } });
    assert.equal(response.status, 204, path);
    assert.equal(response.headers.get('access-control-allow-origin'), allowed);
    assert.match(response.headers.get('access-control-allow-methods'), /POST/);
    const headers = response.headers.get('access-control-allow-headers').toLowerCase();
    assert.ok(headers.includes('authorization') && headers.includes('content-type'));
    assert.equal(response.headers.get('access-control-allow-credentials'), null);
    assert.equal(await response.text(), '');
  }
  const after = await graphql('{calcVariants{totalCount}}');
  assert.deepEqual(after.body, before.body, 'OPTIONS does not insert/delete variants');
});

test('WEB-01: outsider/null origin and unsupported method/header receive no CORS permission', async () => {
  for (const origin of [outside, 'null']) {
    const response = await fetch(endpoint(), { method: 'OPTIONS', headers: {
      origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type'
    } });
    assert.equal(response.headers.get('access-control-allow-origin'), null);
    const actual = await post('{hello}', {}, process.env.API_TEST_ACCESS_TOKEN, origin);
    assert.equal(actual.headers.get('access-control-allow-origin'), null);
  }
  for (const [method, header] of [['DELETE', 'authorization'], ['POST', 'x-unapproved-header']]) {
    const response = await fetch(endpoint(), { method: 'OPTIONS', headers: {
      origin: allowed, 'access-control-request-method': method, 'access-control-request-headers': header
    } });
    const methods = response.headers.get('access-control-allow-methods') ?? '';
    const headers = response.headers.get('access-control-allow-headers') ?? '';
    assert.ok(!methods.includes(method) || !headers.toLowerCase().includes(header), 'browser cannot authorize the unsupported request');
  }
});

test('WEB-01: allowed-origin login/read/refresh/logout works while business JWT remains required', async () => {
  const anonymous = await post('{calcVariants{totalCount}}', {}, null);
  assert.equal(anonymous.headers.get('access-control-allow-origin'), allowed);
  expectErrors({ status: anonymous.status, body: await anonymous.json() }, { code: 'AUTH_NOT_AUTHENTICATED' });
  const login = await post(authDocument, { input: { email: process.env.API_TEST_USER_EMAIL, password: process.env.API_TEST_USER_PASSWORD } });
  assert.equal(login.headers.get('access-control-allow-origin'), allowed);
  let payload = await login.json(); assert.equal(payload.errors, undefined);
  let session = payload.data.login; assert.equal(session.user.userId, -1);
  const read = await post('{calcVariants{items{userId}totalCount}}', {}, session.accessToken);
  assert.equal(read.headers.get('access-control-allow-origin'), allowed);
  payload = await read.json(); assert.equal(payload.errors, undefined);
  assert.ok(payload.data.calcVariants.items.every(item => item.userId === -1));
  const refreshed = await post(authDocument, { input: { refreshToken: session.refreshToken } });
  assert.equal(refreshed.headers.get('access-control-allow-origin'), allowed);
  payload = await refreshed.json(); assert.equal(payload.errors, undefined);
  assert.notEqual(payload.data.login.refreshToken, session.refreshToken); session = payload.data.login;
  const logout = await post('mutation{logout}', {}, session.accessToken);
  assert.equal(logout.headers.get('access-control-allow-origin'), allowed);
  assert.deepEqual(await logout.json(), { data: { logout: true } });
  const original = await fetch(apiUrl('/api/imports/specification'), { headers: { origin: allowed } });
  assert.equal(original.status, 401);
});

test('WEB-01: import specification is versioned pure map metadata with stable material IDs', async () => {
  const response = await fetch(apiUrl('/api/imports/specification'), { headers: { origin: allowed, authorization: `Bearer ${process.env.API_TEST_ACCESS_TOKEN}` } });
  assert.equal(response.status, 200); assert.equal(response.headers.get('access-control-allow-origin'), allowed);
  const spec = await response.json();
  assert.equal(spec.version, 'mmk-dp1-preview.v1');
  assert.equal(spec.corrections.reasonRequired, false);
  assert.equal(spec.corrections.maxReasonLength, 1000);
  assert.equal(spec.scalars.find(x => x.path === 'HotMetalTemperatureC').row, 51);
  assert.equal(spec.scalars.find(x => x.path === 'HotMetalTemperatureC').unit, 'C');
  assert.equal(spec.materials.length, 22);
  assert.equal(new Set(spec.materials.map(x => x.rowId)).size, 22);
  assert.equal(spec.materials.find(x => x.key === 'agglomerate-screenings').rowId, 'mmk.dp1.ore.agglomerate-screenings');
  assert.equal(spec.options.useAgglomerateScreeningsProxy, false);
  assert.equal(spec.limits.maxFileBytes, 32 * 1024 * 1024);
  assert.ok(spec.template.some(x => x.sheet === 'Шлак' && x.row === 51 && x.label));
  assert.ok(spec.sheets.every(x => x.firstMonthColumn === 5 && x.lastMonthColumn === 226));
  assert.equal(spec.constants.temperatureTolerance, 0.01);
  assert.ok(!('file' in spec) && !('snapshot' in spec));
});
