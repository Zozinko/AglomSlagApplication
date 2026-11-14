import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { document, example, expectErrors, graphql } from './helpers.mjs';
import { fullInput, fullUpdate, inputSnapshot, success } from './full-variant-data.mjs';
import { importFixture, tokens } from './imports-helper.mjs';

const createManualBaseVariant = document('CreateManualBaseVariant');
const readQuery = `query($id:Int!){calcVariantById(variantId:$id){
  variantId userId bfId calcDate revision isImport parentId snapshotJson
  children { variantId } calculation { modelVersion inputHash resultJson }
}}`;
const read = async (id, token) => (await success(readQuery, { id }, token)).calcVariantById;
const deleteVariant = 'mutation($id:Int!,$expectedVersion:Int!){deleteCalcVariant(variantId:$id,expectedVersion:$expectedVersion)}';

test('FE-CALC-01: a manual base child retains the imported snapshot and provenance for both roles', async t => {
  const auth = await tokens();
  const fixture = importFixture(t);
  const bfId = await fixture.furnace(auth.admin);
  const period = '2026-06';
  const report = JSON.parse(readFileSync(new URL(`../../examples/import/monthly-json/monthly-${period}.json`, import.meta.url), 'utf8'));
  report.FutureReportValue = { precision: 0.1234567890123456 };
  report.BasePeriod.FuturePhysical = { readings: [null, 0, 0.1234567890123456] };
  const upload = await fixture.post({ bfId, token: auth.user, periods: [period], name: 'monthly.json', bytes: JSON.stringify(report) });
  assert.equal(upload.status, 200);
  const sourceId = upload.body.months[0].variantId;
  const original = await read(sourceId, auth.user);
  const originalSnapshot = JSON.parse(original.snapshotJson);
  const args = { ...example('CreateManualBaseVariant'), sourceVariantId: sourceId };
  assert.equal(args.expectedSourceVersion, original.revision);
  const children = [];
  try {
    expectErrors(await graphql(createManualBaseVariant, { ...args, expectedSourceVersion: original.revision + 1 }, auth.user), { code: 'VERSION_CONFLICT' });
    expectErrors(await graphql(createManualBaseVariant, args, null));
    for (const [token, owner] of [[auth.user, -1], [auth.admin, -2]]) {
      const child = (await success(createManualBaseVariant, args, token)).createManualBaseVariant;
      children.push({ id: child.variantId, token, revision: child.revision });
      assert.notEqual(child.variantId, sourceId);
      assert.equal(child.parentId, sourceId);
      assert.equal(child.userId, owner);
      assert.equal(child.bfId, original.bfId);
      assert.equal(child.calcDate, original.calcDate);
      assert.equal(child.isImport, false);
      assert.equal(child.snapshot.periodKind, 'BASE');
      assert.equal(child.snapshot.oreAmountMode, 'KG_PER_T_HM');
      assert.equal(child.snapshot.source.sourceVariantId, sourceId);
      assert.equal(child.snapshot.source.sourceRevision, original.revision);
      assert.equal((await read(child.variantId, token)).calculation, null);
      assert.deepEqual(JSON.parse(child.snapshotJson), {
        ...originalSnapshot, source: { ...originalSnapshot.source, kind: 'manual', sourceVariantId: sourceId, sourceRevision: original.revision }
      });

      const update = inputSnapshot(JSON.parse(child.snapshotJson));
      delete update.baseline.FuturePhysical;
      delete update.importedReportExtensions;
      update.baseline.productivityTDay += 1;
      const changed = (await success(fullUpdate, {
        id: child.variantId, expectedVersion: child.revision,
        input: { userId: 0, ...fullInput(update, { bfId, calcDate: child.calcDate, variantName: child.variantName }) }
      }, token)).updateCalcVariant;
      children.at(-1).revision = changed.revision;
      const changedSnapshot = JSON.parse(changed.snapshotJson);
      assert.equal(changedSnapshot.baseline.productivityTDay, update.baseline.productivityTDay);
      assert.deepEqual(changedSnapshot.baseline.FuturePhysical, report.BasePeriod.FuturePhysical);
      assert.deepEqual(changedSnapshot.importedReportExtensions.FutureReportValue, report.FutureReportValue);
      assert.equal((await read(sourceId, token)).snapshotJson, original.snapshotJson);
      expectErrors(await graphql(createManualBaseVariant, { ...args, sourceVariantId: child.variantId }, token), { code: 'VALIDATION_FAILED' });
    }

    const asUser = await read(sourceId, auth.user);
    assert.deepEqual(asUser.children.map(child => child.variantId), [children[0].id]);
    assert.equal(await read(children[1].id, auth.user), null);
    assert.equal((await read(sourceId, auth.admin)).children.length, 2);
    expectErrors(await graphql(deleteVariant, { id: sourceId, expectedVersion: original.revision }, auth.admin), { code: 'IMPORTED_DATA_DELETE_FORBIDDEN' });

    const adminImport = await fixture.post({ bfId, token: auth.admin, periods: [period], name: 'monthly.json', bytes: JSON.stringify(report) });
    assert.equal(adminImport.status, 200);
    expectErrors(await graphql(createManualBaseVariant,
      { ...args, sourceVariantId: adminImport.body.months[0].variantId }, auth.user), { code: 'REFERENCE_NOT_FOUND' });
  } finally {
    for (const { id, token, revision } of children) {
      await success(deleteVariant, { id, expectedVersion: revision }, token);
    }
  }
});
