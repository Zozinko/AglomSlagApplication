import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const project = process.env.API_TEST_COMPOSE_PROJECT;
assert.match(project ?? '', /^aglom-api-tests-[a-f0-9]{12}$/);
const prefix = ['compose', '-p', project, '-f', process.env.API_TEST_COMPOSE_FILE];
const docker = (...args) => execFileSync('docker', [...prefix, ...args], { encoding: 'utf8', timeout: 180_000, maxBuffer: 8 * 1024 * 1024 });
const direct = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 180_000 });
const password = process.env.API_TEST_DB_PASSWORD;
assert.ok(password);

test('AGLO-01/05, FE-DEMO-01: ordinary migrator and PostgreSQL restart preserve populated Aglo/SlagMode snapshots', async () => {
  // The runner's primary PostgreSQL uses tmpfs: restarting it would destroy the suite.
  // Give this independent container its own disposable volume and no published port.
  const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
  const container = `${project}-aglo-${suffix}`;
  const volume = `${container}-data`;
  const database = `AgloUpgrade_${suffix}`;
  const primary = docker('ps', '-q', 'postgres').trim();
  const image = direct('inspect', '--format', '{{.Config.Image}}', primary).trim();
  const network = direct('inspect', '--format', '{{range $name, $value := .NetworkSettings.Networks}}{{$name}}{{end}}', primary).trim();
  assert.ok(network.startsWith(project + '_'));
  const sql = (query, db = 'postgres') => execFileSync('docker', ['exec', '-i', container, 'psql', '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', db],
    { input: query, encoding: 'utf8', timeout: 30_000, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  const ready = async () => {
    for (let i = 0; i < 100; i++) {
      try {
        // initdb's temporary server accepts socket connections only. Wait for the
        // final TCP listener before using the socket for the actual SQL checks.
        execFileSync('docker', ['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-q'],
          { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] });
        if (sql('SELECT 1') === '1') return;
      } catch { }
      await delay(200);
    }
    assert.fail('Independent storage PostgreSQL did not become ready');
  };
  const migrate = () => {
    // No connection/password CLI arguments. The default entrypoint migrates all DBs.
    const logs = execFileSync('docker', [...prefix, 'run', '--rm', '--no-deps', '-e', `DB_HOST=${container}`, '-e', 'CONNECTION_AGLO', 'migrator'],
      { encoding: 'utf8', timeout: 180_000, env: { ...process.env, CONNECTION_AGLO: `Host=${container};Database=${database};Username=postgres;Password="${password.replaceAll('"', '""')}"` } });
    assert.ok(!logs.includes(password), 'Migrator output leaked test credentials');
    assert.match(logs, /Applying migrations for AgloContext/);
  };
  try {
    direct('volume', 'create', volume);
    execFileSync('docker', ['run', '-d', '--name', container, '--network', network, '--mount', `type=volume,src=${volume},dst=/var/lib/postgresql/data`,
      '-e', 'POSTGRES_USER=postgres', '-e', 'POSTGRES_PASSWORD', image],
      { encoding: 'utf8', timeout: 60_000, env: { ...process.env, POSTGRES_PASSWORD: password } });
    await ready();
    sql('CREATE DATABASE "SlagMode"; CREATE DATABASE "Auth";');
    for (const db of ['SlagMode', 'Auth']) sql("CREATE TABLE upgrade_marker (value text NOT NULL); INSERT INTO upgrade_marker VALUES ('preserve-me');", db);
    assert.equal(sql(`SELECT count(*) FROM pg_database WHERE datname='${database}'`), '0');
    migrate();
    for (const db of ['SlagMode', 'Auth']) assert.equal(sql('SELECT value FROM upgrade_marker', db), 'preserve-me');
    assert.equal(sql('SELECT count(*) FROM "CalcVariants" WHERE "VariantId" IN (-101,-102) AND "SnapshotJson" IS NOT NULL AND "SaveTime" IS NOT NULL', 'SlagMode'), '2');
    assert.equal(sql('SELECT count(*) FROM "CalcVariants" WHERE "VariantId"=-1', 'SlagMode'), '0');
    // Preserve edits to the remaining legacy demo and the full demo across restart.
    sql(`UPDATE "CalcVariants" SET "VariantName"='legacy changed before restart' WHERE "VariantId"=-2;
      UPDATE "CalcVariants" SET "VariantName"='full demo changed before restart' WHERE "VariantId"=-101;`, 'SlagMode');
    assert.equal(sql(`SELECT count(*) FROM "CalcVariants" WHERE
      ("VariantId"=-2 AND "VariantName"='legacy changed before restart') OR
      ("VariantId"=-101 AND "VariantName"='full demo changed before restart');`, 'SlagMode'), '2');
    const slagRoot = Number(sql(`INSERT INTO "CalcVariants"
      SELECT (jsonb_populate_record(NULL::"CalcVariants",to_jsonb(v)||jsonb_build_object(
        'VariantId',nextval(pg_get_serial_sequence('"CalcVariants"','VariantId')),
        'VariantName','restart custom root','SnapshotJson','{"custom":true,"precise":0.1234567890123456789}'::jsonb))).*
      FROM "CalcVariants" v WHERE "VariantId"=-101 RETURNING "VariantId"`, 'SlagMode').split('\n')[0]);
    assert.ok(Number.isInteger(slagRoot) && slagRoot > 0);
    const readSlag = () => sql(`SELECT jsonb_build_object(
      'variants',(SELECT jsonb_agg(to_jsonb(v) ORDER BY "VariantId") FROM "CalcVariants" v),
      'history',(SELECT jsonb_agg(to_jsonb(h) ORDER BY "VariantId","Revision") FROM "VariantHistories" h),
      'components',(SELECT jsonb_agg(to_jsonb(c) ORDER BY "VariantId","ComponentId") FROM "ComponentVariants" c))::text`, 'SlagMode');
    const slagBefore = readSlag();
    assert.equal(sql('SELECT count(*) FROM "__EFMigrationsHistory"', database), '3');
    assert.equal(sql('SELECT count(*) FROM "AglomCalculations"', database), '2');
    assert.equal(sql('SELECT string_agg("Id"::text || \':\' || "UserId"::text, \',\' ORDER BY "Id" DESC) FROM "AglomCalculations"', database), '-1:-1,-2:-2');
    sql(`UPDATE "AglomCalculations" SET "Name"='renamed demo survives migrator' WHERE "Id"=-1`, database);
    const root = Number(sql(`INSERT INTO "AglomCalculations" ("UserId","Name","InputJson","ResultJson")
      VALUES (-1,'restart root','{"precise":0.12345678901234567890123456789}','{"Total":9007199254740993}') RETURNING "Id"`, database).split('\n')[0]);
    assert.ok(Number.isInteger(root) && root > 0);
    sql(`INSERT INTO "AglomCalculations" ("UserId","Name","ParentId","InputJson","ResultJson") VALUES (-1,'child',${root},'{}','{}')`, database);
    const read = () => sql('SELECT jsonb_agg(to_jsonb(c) ORDER BY "Id")::text FROM "AglomCalculations" c', database);
    const before = read();
    migrate();
    assert.equal(read(), before, 'Repeat migrator changed a populated tree');
    assert.equal(readSlag(), slagBefore, 'Repeat migrator changed SlagMode snapshots or demo edits');
    direct('restart', container);
    await ready();
    assert.equal(read(), before, 'PostgreSQL restart changed saved snapshots/metadata');
    assert.equal(readSlag(), slagBefore, 'PostgreSQL restart changed SlagMode snapshots/metadata');
    for (const db of ['SlagMode', 'Auth']) assert.equal(sql('SELECT value FROM upgrade_marker', db), 'preserve-me');
  } finally {
    direct('rm', '-f', container);
    direct('volume', 'rm', volume);
  }
});
