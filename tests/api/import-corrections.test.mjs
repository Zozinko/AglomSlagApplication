import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { graphql } from './helpers.mjs';
import { importFixture, tokens, ids, counts, receipt, sourceFile, changeCell, mutateXlsx, sql, literal } from './imports-helper.mjs';

const period = '2008-01', screenings = 'mmk.dp1.ore.agglomerate-screenings';
const edit = (field, value, rowId, reason = 'Проверено по лабораторному журналу') => ({ period, field, ...(rowId ? { rowId } : {}), value, reason });
const extra = corrections => ({ corrections: JSON.stringify(corrections) });
const emptyReasons = [{}, { reason: null }, { reason: '' }, { reason: ' \t\n\u00a0' }];
function replaceXml(xml, pattern, replacement) {
  assert.match(xml, pattern, 'mutation matches the actual source XML');
  const changed = xml.replace(pattern, replacement);
  assert.notEqual(changed, xml, 'mutation changes target XML, not only the ZIP encoding');
  return changed;
}
const analysis = ['Fe', 'FeO', 'Fe2O3', 'SiO2', 'Al2O3', 'CaO', 'MgO', 'P', 'S', 'MnO', 'ZnO', 'LossOnIgnition', 'H2O', 'TiO2', 'Cr']
  .map(field => edit(`Composition.${field}`, field === 'Fe' ? 57 : field === 'ZnO' ? .05 : 0, screenings));
async function snapshot(id, token) {
  const response = await graphql('query($id:Int!){calcVariantById(variantId:$id){snapshotJson}}', { id }, token);
  assert.equal(response.body.errors, undefined, JSON.stringify(response.body.errors));
  return JSON.parse(response.body.data.calcVariantById.snapshotJson);
}

// Each test owns private furnace IDs and accepted batches in the isolated runner DB.
test('FE-IMPORT-EDIT-01 / BE-IMPORT-REASON-01: XLSX chemistry and range corrections, optional reasons and immutable source for both roles', async t => {
  const auth = await tokens(), f = importFixture(t), bfId = await f.furnace(auth.admin);
  const bytes = changeCell('E17', '-6'), productivity = { period, field: 'ProductivityTDay', value: 3400 };
  const corrections = [productivity, ...analysis.map(correction => {
    if (correction.field === 'Composition.ZnO') return { ...correction, reason: 'x'.repeat(1000) };
    if (correction.field === 'Composition.Fe') return { ...correction, reason: `  ${correction.reason}\t` };
    return correction;
  })];
  for (const token of [auth.user, auth.admin]) {
    const options = { bfId, token, bytes, periods: [period], proxy: false, extra: extra(corrections) };
    const first = await f.post(options);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const report = first.body.months[0].report;
    assert.equal(report.BasePeriod.ProductivityTDay, 3400);
    assert.equal(report.BasePeriod.IronOreMaterials[16].Composition.Fe, 57);
    assert.ok(Math.abs(report.BasePeriod.IronOreMaterials[16].Composition.Zn - .05 * 65.38 / 81.379) < 1e-12);
    assert.equal(report.Corrections.length, corrections.length);
    assert.deepEqual(report.Corrections.find(c => c.Field === productivity.field), {
      Period: period, Field: productivity.field, RowId: null, Value: 3400, Reason: null, OriginalValue: -6,
    });
    assert.ok(report.Corrections.filter(c => c.RowId === screenings).every(c => c.OriginalValue === null));
    assert.ok(!report.Issues.some(i => i.Severity === 'Blocking' || i.Code === 'AgglomerateScreeningsProxy'));
    const original = report.CellSources.find(s => s.Field === 'ProductivityTDay');
    assert.equal(original.Origin, 'source'); assert.equal(original.Cells[0].RawValue, '-6');
    const compositionSources = report.CellSources.filter(s => s.RowId === screenings && s.Origin === 'source'
      && s.Field.startsWith(`IronOreMaterials[${screenings}].Composition.`));
    assert.equal(compositionSources.length, 15, 'all original composition fields are checked');
    for (const source of compositionSources) {
      assert.equal(source.Cells.length, 1); assert.equal(source.Cells[0].Status, 'blank'); assert.equal(source.Cells[0].RawValue, null);
    }
    const amountSource = report.CellSources.find(s => s.Field === `IronOreMaterials[${screenings}].Amount`);
    assert.equal(amountSource.Origin, 'source'); assert.equal(amountSource.Cells.length, 1);
    assert.equal(amountSource.Cells[0].Status, 'number'); assert.equal(Number(amountSource.Cells[0].RawValue), 29.5);
    assert.equal(report.BasePeriod.IronOreMaterials[16].Amount, Number(amountSource.Cells[0].RawValue), 'physical amount matches unchanged original reading');
    const storedHash = sql(`SELECT encode(sha256("OriginalBytes"),'hex') FROM "ImportBatches" WHERE "BatchId"=${literal(first.body.batchId)};`);
    assert.equal(storedHash, createHash('sha256').update(bytes).digest('hex'));
    const saved = await snapshot(ids(first)[0], token);
    for (const correction of corrections) {
      const path = correction.rowId ? `baseline.IronOreMaterials[${correction.rowId}].${correction.field}` : `baseline.${correction.field}`;
      const actual = saved.values.find(v => v.path === (correction.field === 'Composition.ZnO' ? path.replace('baseline.', 'sourceValues.') : path));
      assert.ok(actual, path); assert.equal(actual.origin, 'userInput'); assert.equal(actual.value, correction.value);
      assert.equal(actual.reason, correction.reason?.trim() ?? null);
    }
    const zn = saved.values.find(v => v.path === `baseline.IronOreMaterials[${screenings}].Composition.Zn`);
    assert.equal(zn.origin, 'userInput'); assert.equal(zn.reason, 'x'.repeat(1000));
    assert.deepEqual(saved.importCorrections, report.Corrections);
    assert.deepEqual((await receipt(first.body.batchId, token)).body, first.body);
    const normalizedAnalysis = corrections.slice(1).map(c => ({ ...c, reason: c.reason.trim() }));
    for (const reason of emptyReasons) {
      const reordered = [...normalizedAnalysis, { ...productivity, ...reason }].reverse();
      const replay = await f.post({ ...options, extra: extra(reordered) });
      assert.equal(replay.status, 200, JSON.stringify(replay.body));
      assert.deepEqual(ids(replay), ids(first)); assert.ok(replay.body.months[0].repeated);
      assert.equal(replay.body.months[0].originalBatchId, first.body.batchId);
      assert.deepEqual(replay.body.months[0].report.Corrections, report.Corrections);
    }
    const before = counts(bfId), stored = sql(`SELECT "SnapshotJson"::text FROM "CalcVariants" WHERE "VariantId"=${ids(first)[0]};`);
    for (const changed of [
      [{ ...productivity, value: 3401 }, ...normalizedAnalysis],
      [{ ...productivity, reason: 'Добавлена причина' }, ...normalizedAnalysis],
      [productivity, ...normalizedAnalysis.map(c => c.field === 'Composition.Fe' ? { ...c, reason: 'Другая причина' } : c)],
    ]) {
      const conflict = await f.post({ ...options, extra: extra(changed) });
      assert.equal(conflict.status, 409, JSON.stringify(conflict.body)); assert.equal(conflict.body.code, 'IMPORT_MONTH_CONFLICT'); assert.equal(counts(bfId), before);
    }
    assert.equal(sql(`SELECT "SnapshotJson"::text FROM "CalcVariants" WHERE "VariantId"=${ids(first)[0]};`), stored, 'accepted original is never updated');
  }
});

test('FE-IMPORT-EDIT-01 / BE-IMPORT-REASON-01: monthly JSON invalid physical value, optional reason, original audit and legacy replay', async t => {
  const auth = await tokens(), f = importFixture(t), sourceBf = await f.furnace(auth.admin);
  const original = await f.post({ bfId: sourceBf, token: auth.user, periods: [period] });
  assert.equal(original.status, 200, JSON.stringify(original.body));
  const legacy = await f.post({ bfId: sourceBf, token: auth.user, periods: [period], extra: extra([]) });
  assert.equal(legacy.status, 200); assert.deepEqual(ids(legacy), ids(original)); assert.equal(legacy.body.months[0].repeated, true);
  assert.ok(!Object.hasOwn(legacy.body.months[0].report, 'Corrections'));
  const targetBf = await f.furnace(auth.admin), raw = structuredClone(original.body.months[0].report);
  raw.BasePeriod.Blast.PressureAti = -5;
  const options = { bfId: targetBf, token: auth.user, periods: [period], name: 'raw-invalid.json', bytes: JSON.stringify(raw) };
  assert.equal((await f.post(options)).status, 422, 'plain physical validation rejects invalid JSON scalar');
  const correction = { period, field: 'Blast.PressureAti', value: 2.5 };
  const fixed = await f.post({ ...options, extra: extra([{ ...correction, reason: null }]) });
  assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
  assert.equal(fixed.body.months[0].report.BasePeriod.Blast.PressureAti, 2.5);
  assert.deepEqual(fixed.body.months[0].report.Corrections, [{
    Period: period, Field: correction.field, RowId: null, Value: 2.5, Reason: null, OriginalValue: -5,
  }]);
  assert.deepEqual(fixed.body.months[0].report.CellSources, raw.CellSources);
  const audited = await snapshot(ids(fixed)[0], auth.user);
  assert.deepEqual(audited.values.find(v => v.path === 'baseline.Blast.PressureAti'), {
    path: 'baseline.Blast.PressureAti', origin: 'userInput', value: 2.5, reason: null,
  });
  assert.deepEqual(audited.importCorrections, fixed.body.months[0].report.Corrections);
  for (const reason of emptyReasons) {
    const replay = await f.post({ ...options, extra: extra([{ ...correction, ...reason }]) });
    assert.equal(replay.status, 200, JSON.stringify(replay.body));
    assert.deepEqual(ids(replay), ids(fixed)); assert.ok(replay.body.months[0].repeated);
    assert.equal(replay.body.months[0].originalBatchId, fixed.body.batchId);
    assert.deepEqual(replay.body.months[0].report.Corrections, fixed.body.months[0].report.Corrections);
  }
  const before = counts(targetBf);
  const embedded = await f.post({ ...options, bytes: JSON.stringify(fixed.body.months[0].report) });
  assert.equal(embedded.status, 422); assert.equal(embedded.body.code, 'IMPORT_CORRECTIONS_IN_FILE'); assert.equal(counts(targetBf), before);
  const cacheBf = await f.furnace(auth.admin);
  const cacheBytes = mutateXlsx('xl/worksheets/sheet1.xml', xml => replaceXml(xml, /(<[^ >]*c\b[^>]*\br="E17"[^>]*>[\s\S]*?)<[^ >]*v>[^<]*<\/[^ >]*v>/, '$1'));
  assert.notDeepEqual(cacheBytes, sourceFile);
  const cache = await f.post({ bfId: cacheBf, token: auth.admin, periods: [period], bytes: cacheBytes, extra: extra([edit('ProductivityTDay', 3500)]) });
  assert.equal(cache.status, 200, JSON.stringify(cache.body));
  const source = cache.body.months[0].report.CellSources.find(s => s.Field === 'ProductivityTDay').Cells[0];
  assert.equal(source.Status, 'missingFormulaCache'); assert.equal(source.HasFormula, true); assert.equal(source.RawValue, null);
});

test('FE-IMPORT-EDIT-01: strict request allowlist, invalid numbers and unselected periods never write', async t => {
  const auth = await tokens(), f = importFixture(t), bfId = await f.furnace(auth.admin), before = counts(bfId);
  const valid = edit('Blast.PressureAti', 2);
  const invalid = [
    [{ ...valid, field: 'UserId' }], [{ ...valid, field: 'Coefficients.Coke' }], [{ ...valid, field: 'Source.FileName' }],
    [{ ...valid, field: 'Reference.OreRateKgPerTHm' }], [{ ...valid, rowId: 'unknown' }], [{ ...valid, rowId: 'mmk.dp1.ore.af2' }],
    [{ ...valid, field: 'Composition.Zn', rowId: screenings }], [{ ...valid, isImport: false }],
    [{ ...valid, field: 'IronOreMaterials[mmk.dp1.ore.af2].Amount' }], [valid, valid],
    [{ ...valid, period: '2025-11' }], [{ ...valid, period: 'unknown' }],
    [{ ...valid, value: -1 }], [{ ...valid, value: null }], [{ ...valid, value: 'NaN' }],
    [{ period, field: 'Slag.CaO', value: 101 }], [{ ...valid, reason: true }], [{ ...valid, reason: {} }],
    [{ ...valid, reason: 'x'.repeat(1001) }], [{ ...valid, reason: ' ' + 'x'.repeat(1000) }],
    [{ period, field: 'Blast.PressureAti' }], [{ field: 'Blast.PressureAti', value: 2 }], [{ period, value: 2 }],
  ];
  const rawCases = [...invalid.map(JSON.stringify), '[{"period":"2008-01","field":"Blast.PressureAti","field":"Slag.CaO","value":2,"reason":"duplicate key"}]',
    '[{"period":"2008-01","field":"Blast.PressureAti","value":2,"reason":null,"reason":""}]',
    '[{"period":"2008-01","field":"Blast.PressureAti","value":NaN,"reason":"invalid JSON"}]', '{}', 'null'];
  for (const token of [auth.user, auth.admin]) for (const corrections of rawCases) {
    const result = await f.post({ bfId, token, periods: [period], extra: { corrections } });
    assert.equal(result.status, 400, `${corrections}: ${JSON.stringify(result.body)}`); assert.equal(counts(bfId), before);
  }
});

test('FE-IMPORT-EDIT-01: selected months are atomic and structural/file blockers survive corrections', async t => {
  const auth = await tokens(), f = importFixture(t), bfId = await f.furnace(auth.admin), before = counts(bfId);
  const partial = await f.post({ bfId, token: auth.user, periods: [period, '2025-11'], proxy: false,
    extra: extra([...analysis, { period, field: 'Blast.PressureAti', value: 2 }]) });
  assert.equal(partial.status, 422, JSON.stringify(partial.body));
  assert.ok(partial.body.errors.some(e => e.period === '2025-11' && e.code === 'MissingChemicalAnalysis'));
  assert.ok(!partial.body.errors.some(e => e.period === period)); assert.equal(counts(bfId), before);
  const template = mutateXlsx('xl/worksheets/sheet1.xml', xml => replaceXml(xml, /Суточная производительность печи по чугуну/, 'Changed template'));
  const reserve = mutateXlsx('xl/worksheets/sheet5.xml', xml => replaceXml(xml, /<([^ >]*c)\b[^>]*\br="E44"[^>]*\/>/, (_, tag) => `<${tag} r="E44"><${tag.slice(0, -1)}v>1</${tag.slice(0, -1)}v></${tag}>`));
  for (const bytes of [template, reserve]) {
    assert.notDeepEqual(bytes, sourceFile);
    const result = await f.post({ bfId, token: auth.user, periods: [period], bytes, extra: extra([edit('Blast.PressureAti', 2)]) });
    assert.equal(result.status, 422, JSON.stringify(result.body)); assert.equal(counts(bfId), before);
  }
});

test('FE-IMPORT-EDIT-01: legacy/unknown blockers and incompatible existing proxy are never hidden', async t => {
  const auth = await tokens(), f = importFixture(t), sourceBf = await f.furnace(auth.admin), targetBf = await f.furnace(auth.admin);
  const original = await f.post({ bfId: sourceBf, token: auth.user, periods: [period] }); assert.equal(original.status, 200);
  const base = original.body.months[0].report;
  const before = counts(targetBf);
  for (const correction of [edit('Blast.PressureAti', 2), edit('Amount', base.BasePeriod.IronOreMaterials[0].Amount, 'mmk.dp1.ore.af2')]) {
    const raw = structuredClone(base);
    raw.CellSources = raw.CellSources.filter(s => !s.Field.startsWith('Reference.'));
    raw.Issues.push({ Severity: 'Blocking', Code: 'OreRateMismatch', Message: 'Legacy control total unavailable', MissingFields: [] });
    raw.Issues.push({ Severity: 'Blocking', Code: 'ExternalLabBlock', Message: 'Original independent blocker', MissingFields: [] });
    const blocked = await f.post({ bfId: targetBf, token: auth.user, periods: [period], name: 'legacy.json', bytes: JSON.stringify(raw), extra: extra([correction]) });
    assert.equal(blocked.status, 422, JSON.stringify(blocked.body));
    for (const code of ['OreRateMismatch', 'ExternalLabBlock']) assert.ok(blocked.body.errors.some(e => e.code === code), code);
    assert.equal(counts(targetBf), before);
  }
  const mismatch = await f.post({ bfId: targetBf, token: auth.user, periods: [period], name: 'proxy.json', bytes: JSON.stringify(base), extra: extra([edit('Composition.Fe', 58, 'mmk.dp1.ore.af2')]) });
  assert.equal(mismatch.status, 422, JSON.stringify(mismatch.body)); assert.equal(counts(targetBf), before);
});
