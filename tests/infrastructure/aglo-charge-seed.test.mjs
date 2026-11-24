import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { document, example } from '../api/helpers.mjs';

const project = process.env.API_TEST_COMPOSE_PROJECT;
assert.match(project ?? '', /^aglom-api-tests-[a-f0-9]{12}$/);
const compose = process.env.API_TEST_COMPOSE_FILE;
const password = process.env.API_TEST_DB_PASSWORD;
const token = process.env.API_TEST_ACCESS_TOKEN;
assert.ok(compose && password && token);

const prefix = ['compose', '-p', project, '-f', compose];
const options = { encoding: 'utf8', timeout: 90_000, stdio: ['pipe', 'pipe', 'pipe'] };
const direct = (...args) => execFileSync('docker', args, options).trim();
const fixture = (name, changes = {}) => ({ ...example('AddAgloChargeComponent').input, name, ...changes });

async function waitFor(check, reason) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await check()) return;
    await delay(200);
  }
  assert.fail(reason);
}

test('BE-AGLO-CHARGE-SEED-01: startup claims and applies the optional local catalogue atomically and only once', async t => {
  const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
  const database = `aglo_charge_seed_${suffix}`;
  const directory = mkdtempSync(join(tmpdir(), 'aglo-charge-seed-'));
  const containers = [];
  const lockArgs = [...prefix, 'exec', '-T', 'postgres', 'psql', '-XAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres'];
  const sql = (query, db = database) => execFileSync('docker', [...lockArgs, '-d', db], { ...options, input: query }).trim();
  const counts = () => sql('SELECT (SELECT count(*) FROM "AgloChargeComponents"), (SELECT count(*) FROM "AgloChargeSeedApplications")');
  const env = { ...process.env, CONNECTION_AGLO: `Host=postgres;Database=${database};Username=postgres;Password="${password.replaceAll('"', '""')}"` };
  const imageOptions = ['--no-deps', '-e', 'CONNECTION_AGLO', '-e', 'DEMO_BOOTSTRAP=false'];
  let lock;
  t.after(() => {
    if (lock && !lock.stdin.destroyed && !lock.stdin.writableEnded) lock.stdin.end('ROLLBACK;\n');
    try {
      for (const name of containers) direct('rm', '-f', name);
    } finally {
      try { sql(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`, 'postgres'); }
      finally { rmSync(directory, { recursive: true, force: true }); }
    }
  });

  sql(`CREATE DATABASE "${database}"`, 'postgres');
  execFileSync('docker', [...prefix, 'run', '--rm', '--no-deps', '-e', 'CONNECTION_AGLO',
    '--entrypoint', 'dotnet', 'migrator', 'ef', 'database', 'update', '--context', 'AgloContext',
    '--project', 'DBStructure', '--startup-project', 'AglomSlagServer'], { ...options, env });
  const mount = ['--volume', `${directory}:/app/private/aglo-charge:ro`];

  function start(label) {
    const name = `${project}-charge-${suffix}-${label}`;
    execFileSync('docker', [...prefix, 'run', '-d', ...imageOptions, ...mount, '--name', name,
      '--publish', '127.0.0.1::8080', 'api'], { ...options, env });
    containers.push(name);
    return name;
  }

  function rejectsStart(expected, path) {
    const envArgument = path ? ['-e', `AGLO_CHARGE_SEED_FILE=${path}`] : [];
    const result = spawnSync('docker', [...prefix, 'run', '--rm', ...imageOptions, ...mount, ...envArgument, 'api'], { ...options, env });
    assert.equal(result.status, 1, 'invalid seed must stop the API before listening');
    const log = result.stdout + result.stderr;
    assert.match(log, expected);
    assert.ok(!log.includes(password) && !log.includes('seed-test-payload'), 'startup output exposed seed or connection data');
    assert.equal(counts(), '0|0', 'failed startup persisted a component or seed marker');
  }

  async function apiFor(name) {
    const port = direct('port', name, '8080');
    assert.match(port, /^127\.0\.0\.1:\d+$/);
    const endpoint = `http://${port}/graphql`;
    await waitFor(async () => {
      try { return (await fetch(`${endpoint}?sdl`, { signal: AbortSignal.timeout(1000) })).ok; }
      catch { return false; }
    }, 'startup did not serve its schema');
    return async (operation, variables = {}) => {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ query: document(operation), variables }),
        signal: AbortSignal.timeout(15_000)
      });
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.equal(body.errors, undefined);
      return body.data;
    };
  }

  const catalog = async api => (await api('AgloChargeComponents')).agloChargeComponents;
  const initial = start('missing-default');
  assert.deepEqual(await catalog(await apiFor(initial)), []);
  assert.equal(counts(), '0|0');
  direct('stop', initial);
  rejectsStart(/seed cannot be read/i, '/app/private/aglo-charge/absent.json');

  const path = join(directory, 'catalog.json');
  const first = fixture('seed-test-payload first', { fe: 42.12345678901235 });
  const second = fixture('seed-test-payload second', { p: 1.0000000000000002e-18 });
  for (const malformed of [
    '[{"name":"seed-test-payload"',
    JSON.stringify([first, { ...second, wet: undefined }]),
    JSON.stringify([first, { ...second, fe: 101 }]),
    JSON.stringify([first, { ...second, weight: 22 }]),
    JSON.stringify([first, first])
  ]) {
    writeFileSync(path, malformed);
    rejectsStart(/seed is invalid/i);
  }

  writeFileSync(path, JSON.stringify([first, second]));
  // A valid second component causes a database failure after insertion starts.
  sql(`CREATE FUNCTION reject_seed_row() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW."Name" LIKE '%second' THEN RAISE EXCEPTION 'seed-test-payload database failure'; END IF;
        RETURN NEW;
      END $$;
    CREATE TRIGGER reject_seed_row BEFORE INSERT ON "AgloChargeComponents"
      FOR EACH ROW EXECUTE FUNCTION reject_seed_row();`);
  rejectsStart(/seed failed/i);
  sql('DROP TRIGGER reject_seed_row ON "AgloChargeComponents"; DROP FUNCTION reject_seed_row();');

  // Allow both startup checks to read an empty marker table, then block their INSERTs
  // until both contenders are waiting in PostgreSQL.
  lock = spawn('docker', [...lockArgs, '-d', database], { stdio: ['pipe', 'ignore', 'ignore'] });
  lock.stdin.on('error', () => {});
  lock.stdin.write('BEGIN; LOCK TABLE "AgloChargeSeedApplications" IN SHARE MODE;\n');
  await waitFor(() => sql(`SELECT count(*) FROM pg_locks
    WHERE relation = '"AgloChargeSeedApplications"'::regclass AND mode = 'ShareLock' AND granted`) === '1',
  'could not hold the seed marker lock');
  const left = start('parallel-first');
  const right = start('parallel-second');
  await waitFor(() => sql(`SELECT count(*) FROM pg_stat_activity WHERE datname = '${database}'
    AND wait_event_type = 'Lock' AND query LIKE '%INSERT INTO "AgloChargeSeedApplications"%'`) === '2',
  'both concurrent API starts must reach the same seed marker before the lock is released');
  lock.stdin.end('COMMIT;\n');

  const api = await apiFor(left);
  const rows = await catalog(api);
  assert.equal(counts(), '2|1');
  assert.deepEqual(rows.map(({ id, ...input }) => input), [first, second]);
  assert.deepEqual(await catalog(await apiFor(right)), rows);
  const edited = fixture('seed administrator edit', { siO2: 7.123456789012346 });
  const { updateAgloChargeComponent: updated } = await api('UpdateAgloChargeComponent', { componentId: rows[0].id, input: edited });
  assert.deepEqual(updated, { id: rows[0].id, ...edited });
  assert.equal((await api('DeleteAgloChargeComponent', { componentId: rows[1].id })).deleteAgloChargeComponent, true);
  direct('stop', left, right);

  writeFileSync(path, JSON.stringify([first, second, fixture('seed-test-payload newly added to file')]));
  const restarted = await apiFor(start('repeat'));
  assert.equal(counts(), '1|1');
  assert.deepEqual(await catalog(restarted), [updated], 'seed restart overwrote or restored catalogue rows');
  assert.equal((await restarted('DeleteAgloChargeComponent', { componentId: updated.id })).deleteAgloChargeComponent, true);
  assert.deepEqual(await catalog(await apiFor(start('after-clearing'))), []);
  assert.equal(counts(), '0|1', 'emptying the catalogue must not clear its seed marker');
});
