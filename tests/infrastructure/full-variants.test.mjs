import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { graphqlWithCurrentVersion as graphql, example, componentInput, expectErrors } from '../api/helpers.mjs';
import { fullFixture, fullInput, fullAdd, fullUpdate, fullRead, projectCreate, success,
  inputSnapshot, roleTokens } from '../api/full-variant-data.mjs';

const project = process.env.API_TEST_COMPOSE_PROJECT;
const composeFile = process.env.API_TEST_COMPOSE_FILE;
assert.match(project ?? '', /^aglom-api-tests-[a-f0-9]{12}$/);
assert.ok(composeFile);
const prefix = ['compose', '-p', project, '-f', composeFile];
const docker = (...args) => execFileSync('docker', [...prefix, ...args], { encoding: 'utf8', timeout: 180_000, maxBuffer: 8 * 1024 * 1024 });
const sql = (query, database = 'SlagMode') => execFileSync('docker', [...prefix, 'exec', '-T', 'postgres', 'psql', '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', database], { input: query, encoding: 'utf8', timeout: 30_000 }).trim();
const literal = value => "'" + value.replaceAll("'", "''") + "'";
const stored = id => sql(`SELECT jsonb_build_object('variant',to_jsonb(v),'components',(SELECT jsonb_agg(to_jsonb(c) ORDER BY c."ComponentId") FROM "ComponentVariants" c WHERE c."VariantId"=v."VariantId"))::text FROM "CalcVariants" v WHERE v."VariantId"=${id};`);

// Every mutation below is restricted to fixtures in the runner's isolated PostgreSQL.
test('REF-02: upgrading a populated legacy database preserves retained rows and independent components', () => {
  const database = 'ApiFullPeriodUpgrade';
  const password = process.env.API_TEST_DB_PASSWORD;
  assert.ok(password);
  const connection = `Host=postgres;Database=${database};Username=postgres;Password="${password.replaceAll('"', '""')}";Timeout=2`;
  const args = ['--context', 'SlagModeContext', '--project', 'DBStructure', '--startup-project', 'AglomSlagServer', '--connection', connection];
  const migrate = (...target) => docker('run', '--rm', '--no-deps', '--entrypoint', 'dotnet', 'migrator', 'ef', 'database', 'update', ...target, ...args);
  sql(`CREATE DATABASE "${database}";`, 'postgres');
  try {
    migrate('20261026125625_VariantOwnership');
    sql(`INSERT INTO "CalcVariants" SELECT (jsonb_populate_record(NULL::"CalcVariants",to_jsonb(v)||'{"VariantId":101,"VariantName":"legacy-owned","UserId":451,"ParentId":-1,"SlagSContent":0.37}'::jsonb)).* FROM "CalcVariants" v WHERE v."VariantId"=-1;
      INSERT INTO "ComponentVariants" SELECT (jsonb_populate_record(NULL::"ComponentVariants",to_jsonb(c)||'{"VariantId":101,"Consumption":1234.567}'::jsonb)).* FROM "ComponentVariants" c WHERE c."VariantId"=-1 AND c."ComponentId"=-1;`, database);
    const state = (upgraded = false) => sql(`
      SELECT jsonb_build_object(
        'variants', ARRAY(SELECT to_jsonb(v) FROM "CalcVariants" v ORDER BY "VariantId"),
        'components', ARRAY(SELECT to_jsonb(c) FROM "ComponentVariants" c ORDER BY "VariantId","ComponentId"),
        'guides', ARRAY(SELECT to_jsonb(g) FROM "ComponentsGuide" g ORDER BY "ComponentId")
        ${upgraded ? `, 'history', ARRAY(SELECT to_jsonb(h) FROM "VariantHistories" h ORDER BY "VariantId","Revision")` : ''}
      )::text;`, database);
    const retained = ({ variants, components }) => ({
      variants: variants.filter(v => [-2, 101].includes(v.VariantId))
        .map(({ SnapshotJson, CalculationJson, Revision, ...variant }) => variant),
      components: components.filter(c => c.VariantId !== -1),
    });
    const expected = retained(JSON.parse(state()));
    const child = expected.variants.find(v => v.VariantId === 101);
    assert.equal(child.ParentId, -1);
    assert.equal(expected.components.length, 1);
    child.ParentId = null;
    migrate();
    const postState = state(true);
    const upgraded = JSON.parse(postState);
    assert.deepEqual(retained(upgraded), expected);
    const catalogPath = new URL('../../Soft/DBStructure/SeedData/SlagMode/Catalog/V2/component-guide.json', import.meta.url);
    const expectedGuides = JSON.parse(readFileSync(catalogPath, 'utf8'))
      .map(guide => Object.fromEntries(Object.entries(guide).map(([field, value]) => [field[0].toUpperCase() + field.slice(1), value])))
      .sort((a, b) => a.ComponentId - b.ComponentId);
    assert.equal(expectedGuides.length, 8);
    assert.deepEqual(upgraded.guides, expectedGuides, 'all guide rows and fields match the V2 catalog');
    assert.equal(sql('SELECT count(*) FROM "CalcVariants";', database), '4');
    assert.equal(sql('SELECT count(*) FROM "ComponentVariants" WHERE "VariantId"=-1;', database), '0');
    assert.equal(sql('SELECT count(*) FROM "CalcVariants" WHERE "VariantId" IN (-101,-102) AND "SnapshotJson" IS NOT NULL;', database), '2');
    assert.equal(sql('SELECT count(*) FROM "CalcVariants" WHERE "VariantId" IN (-2,101) AND "SnapshotJson" IS NOT NULL;', database), '0');
    assert.equal(sql('SELECT count(*) FROM "CalcVariants" WHERE "Revision"<>1 OR "CalculationJson" IS NOT NULL;', database), '0');
    assert.equal(sql(`SELECT count(*) FROM information_schema.columns WHERE table_name='CalcVariants' AND data_type='real' AND is_nullable='YES';`, database), '20');
    assert.equal(sql(`SELECT data_type||':'||is_nullable FROM information_schema.columns WHERE table_name='CalcVariants' AND column_name='SnapshotJson';`, database), 'jsonb:YES');
    assert.equal(sql(`SELECT column_default IS NULL FROM information_schema.columns WHERE table_name='CalcVariants' AND column_name='SlagSContent';`, database), 't');
    migrate();
    assert.equal(state(true), postState, 'repeated migration preserves the entire upgraded state');
  } finally { sql(`DROP DATABASE "${database}" WITH (FORCE);`, 'postgres'); }
});

test('REF-02: real PostgreSQL failures roll back full add, project creation and legacy-to-full replacement atomically', async t => {
  const f = fullFixture(t);
  const legacyInput = { ...example('AddCalcVariant').input, bfId: -1, variantName: `full-rollback-legacy-${randomUUID()}` };
  const guide = (await success('{componentGuides{componentId componentName feContent siO2Content al2O3Content caOContent mgOContent sContent mnOContent tiO2Content}}')).componentGuides.find(x => x.componentId === -1);
  const legacy = (await success('mutation($input:CalcVariantInput!,$components:[ComponentVariantInput!]!){addCalcVariant(input:$input,components:$components){variantId}}', { input: legacyInput, components: [componentInput(guide)] })).addCalcVariant;
  f.ids.push(legacy.variantId);
  const base = await f.add();
  const before = stored(legacy.variantId);
  const failName = `full-failure-${randomUUID()}`;
  try {
    sql(`CREATE FUNCTION api_test_full_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'full fixture forced failure' USING ERRCODE='23505'; END $$;
      CREATE TRIGGER api_test_full_failure AFTER INSERT OR UPDATE ON "CalcVariants" FOR EACH ROW WHEN (NEW."VariantName"=${literal(failName)}) EXECUTE FUNCTION api_test_full_failure();`);
    for (const [query, variables, field] of [
      [fullAdd, { input: fullInput(undefined, { variantName: failName }) }, 'addCalcVariant'],
      [projectCreate, { id: base.variantId, name: failName }, 'createProjectVariant'],
      [fullUpdate, { id: legacy.variantId, input: fullInput(undefined, { variantName: failName }) }, 'updateCalcVariant'],
    ]) {
      const response = await graphql(query, variables);
      expectErrors(response, { code: 'REFERENCE_CONFLICT', field });
      assert.doesNotMatch(JSON.stringify(response.body), /forced failure|23505|Npgsql|INSERT |UPDATE |stackTrace/);
      assert.equal(sql(`SELECT count(*) FROM "CalcVariants" WHERE "VariantName"=${literal(failName)};`), '0');
      assert.equal(stored(legacy.variantId), before, 'scalars, owner, snapshot and deleted components all roll back');
      assert.equal(sql(`SELECT count(*) FROM "CalcVariants" WHERE "ParentId"=${base.variantId};`), '0');
    }
  } finally { sql('DROP TRIGGER IF EXISTS api_test_full_failure ON "CalcVariants"; DROP FUNCTION IF EXISTS api_test_full_failure();'); }
});

test('REF-02: typed GraphQL project update retains unknown JSON sections and baseline extensions', async t => {
  const f = fullFixture(t);
  const base = await f.add();
  const child = await f.project(base.variantId);
  const imported = JSON.parse(child.snapshotJson);
  imported.futureRoot = { version: 27, exact: 0.1234567890123456 };
  imported.baseline.futureReport = { explanation: 'not in current DTO', values: [null, 0, 1.23456789012345] };
  imported.baseline.ironOreMaterials[0].composition.futureAnalysis = { method: 'future-method', fe: 0.1234567890123456 };
  imported.projectInputs.ironOreMaterials[0].composition.futureProjectAnalysis = { independent: true };
  imported.coefficients.coke[0].futureCoefficient = { units: 'saved verbatim' };
  sql(`UPDATE "CalcVariants" SET "SnapshotJson"=${literal(JSON.stringify(imported))}::jsonb WHERE "VariantId"=${child.variantId};`);
  const read = await f.read(child.variantId);
  assert.deepEqual(JSON.parse(read.snapshotJson), imported);
  const edited = inputSnapshot(imported); // GraphQL input carries only its known fields.
  edited.projectInputs.coke.ashPct = 13.12345678901234;
  edited.projectInputs.ironOreMaterials[0].composition.fe = 60.12345678901234;
  edited.coefficients.coke[0].value = -0.6543210987654321;
  const saved = await f.update(read, edited);
  const result = JSON.parse(saved.snapshotJson);
  assert.deepEqual(result.baseline, imported.baseline, 'frozen baseline with hidden unknown fields survives a typed update');
  assert.deepEqual(result.futureRoot, imported.futureRoot);
  assert.deepEqual(result.projectInputs.ironOreMaterials[0].composition.futureProjectAnalysis, { independent: true });
  assert.deepEqual(result.coefficients.coke[0].futureCoefficient, imported.coefficients.coke[0].futureCoefficient);
  assert.equal(result.projectInputs.coke.ashPct, edited.projectInputs.coke.ashPct);
  assert.equal(result.projectInputs.ironOreMaterials[0].composition.fe, edited.projectInputs.ironOreMaterials[0].composition.fe);
  assert.equal(saved.saveTime, child.saveTime);
  assert.deepEqual(JSON.parse(sql(`SELECT "SnapshotJson"::text FROM "CalcVariants" WHERE "VariantId"=${child.variantId};`)), result);
});

test('REF-02: imported source creates editable independent project; inaccessible provenance IDs remain hidden in typed and JSON output', async t => {
  const auth = await roleTokens();
  const admin = fullFixture(t, auth.admin);
  const base = await admin.add();
  const legacy = (await success('mutation($input:CalcVariantInput!){addCalcVariant(input:$input,components:[{componentId:-1,componentName:"legacy imported ore",consumption:1234,feContent:58,siO2Content:6,al2O3Content:2,caOContent:8,mgOContent:1,sContent:0,mnOContent:0,tiO2Content:0}]){variantId}}', { input: { ...example('AddCalcVariant').input, bfId: -1, variantName: `legacy-import-${randomUUID()}` } }, auth.admin)).addCalcVariant;
  admin.ids.push(legacy.variantId);
  // Only isolated fixtures are promoted to imports; cleanup reverses the flag before deleting.
  sql(`UPDATE "CalcVariants" SET "IsImport"=true,"UserId"=-1 WHERE "VariantId" IN (${base.variantId},${legacy.variantId});`);
  // Reset flags in an explicit finally before fixture cleanup.
  try {
    for (const source of [base, legacy]) {
      const original = stored(source.variantId);
      const created = (await success(projectCreate, { id: source.variantId, name: `import-child-${randomUUID()}` }, auth.user)).createProjectVariant;
      admin.ids.push(created.variantId);
      assert.equal(created.userId, -1); assert.equal(created.isImport, false); assert.equal(created.parentId, source.variantId);
      const edited = inputSnapshot(JSON.parse(created.snapshotJson)); edited.projectInputs.coke.ashPct = 14.12345678901234;
      await success(fullUpdate, { id: created.variantId, input: fullInput(edited, { variantName: created.variantName }) }, auth.user);
      assert.equal(stored(source.variantId), original);
      sql(`UPDATE "CalcVariants" SET "UserId"=-2 WHERE "VariantId"=${source.variantId};`);
      const visible = (await success(`query($id:Int!){calcVariantById(variantId:$id){parentId parent{variantId} snapshot{source{sourceVariantId comparisonBaseVariantId}} snapshotJson}}`, { id: created.variantId }, auth.user)).calcVariantById;
      assert.equal(visible.parentId, null); assert.equal(visible.parent, null);
      assert.deepEqual(visible.snapshot.source, { sourceVariantId: null, comparisonBaseVariantId: null });
      assert.equal(JSON.parse(visible.snapshotJson).source.sourceVariantId, null);
      assert.equal(JSON.parse(visible.snapshotJson).source.comparisonBaseVariantId, null);
      const child = (await success(projectCreate, { id: created.variantId, name: 'continued without private base identifier' }, auth.user)).createProjectVariant;
      admin.ids.push(child.variantId);
      const data = JSON.parse(child.snapshotJson);
      assert.equal(child.parentId, created.variantId);
      assert.equal(data.source.comparisonBaseVariantId, null);
      assert.deepEqual(data.baseline, JSON.parse(created.snapshotJson).baseline);
      const privileged = (await success(fullRead, { id: created.variantId }, auth.admin)).calcVariantById;
      assert.equal(JSON.parse(privileged.snapshotJson).source.comparisonBaseVariantId, source.variantId);
    }
  } finally { sql(`UPDATE "CalcVariants" SET "IsImport"=false WHERE "VariantId" IN (${base.variantId},${legacy.variantId});`); }
});
