import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const project = process.env.API_TEST_COMPOSE_PROJECT, compose = process.env.API_TEST_COMPOSE_FILE;
assert.match(project ?? '', /^aglom-api-tests-[a-f0-9]{12}$/); assert.ok(compose);
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 90_000, maxBuffer: 1024 * 1024 });
const composeArgs = ['compose', '-p', project, '-f', compose];

test('WEB-01: empty origins preserves same-origin/API auth and invalid origins fail configuration before serving', async () => {
  const name = `${project}-cors-${randomUUID().slice(0, 8)}`;
  try {
    docker(...composeArgs, 'run', '-d', '--no-deps', '--name', name, '--publish', '127.0.0.1::8080', '-e', 'CORS_ALLOWED_ORIGINS=', 'api');
    const port = docker('port', name, '8080').trim(); assert.match(port, /^127\.0\.0\.1:\d+$/);
    const endpoint = `http://${port}/graphql`;
    let ready = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      try {
        const result = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"query":"{__typename}"}', signal: AbortSignal.timeout(1000) });
        if (result.ok) { ready = true; break; }
      } catch { }
      await delay(100);
    }
    assert.equal(ready, true, 'same-origin-only API starts normally');
    const preflight = await fetch(endpoint, { method: 'OPTIONS', headers: { origin: 'http://localhost:4173', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' } });
    assert.equal(preflight.headers.get('access-control-allow-origin'), null);
    const read = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.API_TEST_ACCESS_TOKEN}` }, body: '{"query":"{hello}"}' });
    assert.equal((await read.json()).data.hello, 'Aglom GraphQL API');
    const anonymous = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"query":"{hello}"}' });
    assert.equal((await anonymous.json()).errors[0].extensions.code, 'AUTH_NOT_AUTHENTICATED');
  } finally { docker('rm', '-f', name); }
  for (const origin of ['*', 'http://localhost:4173/', 'http://localhost:4173/path', 'file:///tmp', 'https://user@example.invalid']) {
    let result;
    try { result = docker(...composeArgs, 'run', '--rm', '--no-deps', '-e', `CORS_ALLOWED_ORIGINS=${origin}`, 'api'); }
    catch (error) {
      assert.equal(error.status, 1); result = String(error.stdout) + String(error.stderr);
    }
    assert.match(result, /CORS_ALLOWED_ORIGINS:/);
  }
});
