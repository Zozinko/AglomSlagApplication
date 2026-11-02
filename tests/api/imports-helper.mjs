import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { inflateRawSync, deflateRawSync } from 'node:zlib';
import { graphql } from './helpers.mjs';

export const sourceFile = readFileSync(new URL('../fixtures/ref03/monthly-control.xlsx', import.meta.url));
export const months = ['2008-01', '2025-11', '2026-06'];
export const origin = () => new URL(process.env.GRAPHQL_TEST_URL).origin;
export async function tokens() {
  const result = {};
  for (const role of ['USER', 'ADMIN']) {
    const response = await graphql('mutation($input:LoginInput!){login(input:$input){accessToken}}', { input: {
      email: process.env[`API_TEST_${role}_EMAIL`], password: process.env[`API_TEST_${role}_PASSWORD`],
    } }, null);
    assert.equal(response.body.errors, undefined, 'test login failed');
    result[role.toLowerCase()] = response.body.data.login.accessToken;
  }
  return result;
}
export async function success(query, variables = {}, token) {
  const result = await graphql(query, variables, token);
  assert.equal(result.body.errors, undefined, JSON.stringify(result.body.errors));
  return result.body.data;
}
export async function upload({ bfId, token = process.env.API_TEST_ACCESS_TOKEN, bytes = sourceFile,
  periods = months, name = 'source.xlsx', proxy = true, extra = {}, signal } = {}) {
  const form = new FormData();
  form.set('bfId', String(bfId)); form.set('periods', JSON.stringify(periods));
  if (proxy !== undefined) form.set('useAgglomerateScreeningsProxy', String(proxy));
  for (const [key, value] of Object.entries(extra)) form.set(key, String(value));
  form.set('file', new File([bytes], name));
  const response = await fetch(`${origin()}/api/imports`, { method: 'POST', body: form,
    headers: token ? { authorization: `Bearer ${token}` } : {}, signal: signal ?? AbortSignal.timeout(60_000) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}
export async function receipt(id, token) {
  const response = await fetch(`${origin()}/api/imports/${id}`, { headers: token ? { authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(30_000) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}
export function sql(query) {
  const project = process.env.API_TEST_COMPOSE_PROJECT;
  assert.match(project ?? '', /^aglom-api-tests-[a-f0-9]{12}$/);
  assert.ok(process.env.API_TEST_COMPOSE_FILE);
  return execFileSync('docker', ['compose', '-p', project, '-f', process.env.API_TEST_COMPOSE_FILE,
    'exec', '-T', 'postgres', 'psql', '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'SlagMode'],
  { input: query, encoding: 'utf8', timeout: 30_000, maxBuffer: 8 * 1024 * 1024 }).trim();
}
export const literal = value => "'" + String(value).replaceAll("'", "''") + "'";
export function importFixture(t) {
  const batches = new Set(); const furnaces = [];
  t.after(() => {
    const scope = [batches.size ? `"BatchId" IN (${[...batches].map(literal).join(',')})` : 'false',
      furnaces.length ? `"BfId" IN (${furnaces.join(',')})` : 'false'].join(' OR ');
    // Only this test's accepted batches/private furnaces, inside the isolated runner DB.
    sql(`BEGIN;
      CREATE TEMP TABLE import_cleanup_batches AS SELECT "BatchId" FROM "ImportBatches" WHERE ${scope};
      CREATE TEMP TABLE import_cleanup_variants AS SELECT "VariantId" FROM "ImportedMonths" WHERE "FirstBatchId" IN (SELECT "BatchId" FROM import_cleanup_batches);
      DELETE FROM "ImportBatchItems" WHERE "BatchId" IN (SELECT "BatchId" FROM import_cleanup_batches) OR "VariantId" IN (SELECT "VariantId" FROM import_cleanup_variants);
      DELETE FROM "ImportedMonths" WHERE "VariantId" IN (SELECT "VariantId" FROM import_cleanup_variants);
      DELETE FROM "VariantHistories" WHERE "VariantId" IN (SELECT "VariantId" FROM import_cleanup_variants);
      DELETE FROM "CalcVariants" WHERE "VariantId" IN (SELECT "VariantId" FROM import_cleanup_variants);
      DELETE FROM "ImportBatches" WHERE "BatchId" IN (SELECT "BatchId" FROM import_cleanup_batches);
      ${furnaces.length ? `DELETE FROM "BlastFurnaces" WHERE "BfId" IN (${furnaces.join(',')});` : ''}
      COMMIT;`);
  });
  return {
    async furnace(token) {
      const data = await success('mutation($name:String!){addBlastFurnace(bfName:$name){bfId}}', { name: `import-test-${randomUUID()}` }, token);
      furnaces.push(data.addBlastFurnace.bfId); return data.addBlastFurnace.bfId;
    },
    async post(options) { const result = await upload(options); if (result.body?.batchId) batches.add(result.body.batchId); return result; },
  };
}
export const ids = response => response.body.months.map(m => m.variantId);
export const counts = bfId => sql(`SELECT jsonb_build_object('batches',(SELECT count(*) FROM "ImportBatches" WHERE "BfId"=${bfId}),'months',(SELECT count(*) FROM "ImportedMonths" WHERE "BfId"=${bfId}),'variants',(SELECT count(*) FROM "CalcVariants" WHERE "BfId"=${bfId}))::text;`);
export function jsonMonth(receiptBody, index = 0) { return Buffer.from(JSON.stringify(receiptBody.months[index].report)); }

// Tiny ZIP utility for this fixed ZIP32 fixture; no external tools/packages or fixture builder oracle.
function crc32(bytes) { let crc = 0xffffffff; for (const b of bytes) { crc ^= b; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); } return (crc ^ 0xffffffff) >>> 0; }
export function mutateXlsx(part, transform, bytes = sourceFile) {
  let end = bytes.length - 22; while (bytes.readUInt32LE(end) !== 0x06054b50) end--;
  const entries = []; let cursor = bytes.readUInt32LE(end + 16);
  for (let i = 0; i < bytes.readUInt16LE(end + 10); i++) {
    const method = bytes.readUInt16LE(cursor + 10), size = bytes.readUInt32LE(cursor + 20);
    const nameLength = bytes.readUInt16LE(cursor + 28), extra = bytes.readUInt16LE(cursor + 30), comment = bytes.readUInt16LE(cursor + 32);
    const name = bytes.toString('utf8', cursor + 46, cursor + 46 + nameLength), offset = bytes.readUInt32LE(cursor + 42);
    const start = offset + 30 + bytes.readUInt16LE(offset + 26) + bytes.readUInt16LE(offset + 28);
    let data = method === 8 ? inflateRawSync(bytes.subarray(start, start + size)) : bytes.subarray(start, start + size);
    if (name === part) data = Buffer.from(transform(data.toString('utf8')));
    entries.push({ name, data }); cursor += 46 + nameLength + extra + comment;
  }
  const local = [], central = []; let offset = 0;
  for (const { name, data } of entries) {
    const n = Buffer.from(name), packed = deflateRawSync(data), crc = crc32(data);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(packed.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    local.push(h, n, packed);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(packed.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, n); offset += h.length + n.length + packed.length;
  }
  const directory = Buffer.concat(central), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50); e.writeUInt16LE(entries.length, 8); e.writeUInt16LE(entries.length, 10); e.writeUInt32LE(directory.length, 12); e.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, e]);
}
export function changeCell(address, value, bytes = sourceFile, part = 'xl/worksheets/sheet1.xml') {
  return mutateXlsx(part, xml => {
    const regex = new RegExp(`(<[^ >]*c\\b[^>]*\\br="${address}"[^>]*>[\\s\\S]*?<[^ >]*v>)[^<]*(</[^ >]*v>)`);
    assert.match(xml, regex, `preserved source cell ${address}`); return xml.replace(regex, `$1${value}$2`);
  }, bytes);
}
