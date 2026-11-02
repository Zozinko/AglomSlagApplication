import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const catalog = JSON.parse(read('tests/fixtures/ref01/model-catalog.json'));
const historical = JSON.parse(read('tests/fixtures/ref01/historical-base.json'));

// These are auto-properties in the inspected current models, not a general C# parser.
function properties(source) {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').replace(/,\s*/g, ',');
  return Object.fromEntries([...withoutComments.matchAll(
    /public\s+(?:required\s+)?([\w<>?,]+)\s+(\w+)\s*\{\s*get\s*;/g,
  )].map(([, type, name]) => [name, type]));
}

function leaves(value, prefix = '') {
  if (Array.isArray(value)) {
    assert.ok(value.length, `fixture must exercise ${prefix}`);
    return [...new Set(value.flatMap(row => leaves(row, `${prefix}[]`)))];
  }
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([name, child]) =>
      leaves(child, prefix ? `${prefix}.${name}` : name));
  }
  return [prefix];
}

function targetExists(target) {
  const [model, property] = target.split('.');
  assert.ok(catalog.currentModels[model], `unknown mapped model ${model}`);
  assert.ok(Object.hasOwn(catalog.currentModels[model].properties, property),
    `missing mapped property ${target}`);
}

test('catalog accounts for exact current EF, save/read DTO and DLL-input property inventories and types', () => {
  for (const [name, model] of Object.entries(catalog.currentModels)) {
    const source = read(model.path);
    const body = model.className ? source.match(new RegExp(`public (?:sealed |abstract )?class ${model.className}\\b[^\\{]*\\{([\\s\\S]*?)^\\}`, 'm'))?.[1] : source;
    assert.ok(body, `missing inspected class ${model.className ?? name}`);
    assert.deepEqual(properties(body), model.properties,
      `${name} changed: review mapping, precision and unknown-value policy`);
  }
});

test('every historical PeriodData leaf has one explicit mapping or missing/derived classification', () => {
  const paths = catalog.periodFields.map(row => row.referencePath);
  assert.equal(new Set(paths).size, paths.length, 'duplicate reference mappings');
  for (const path of leaves(historical.Base)) {
    assert.ok(paths.includes(path), `unclassified historical field ${path}`);
  }
  for (const row of catalog.periodFields) {
    assert.ok(row.unit && row.role && row.note, `${row.referencePath}: incomplete classification`);
    if (row.storage) targetExists(row.storage);
    if (row.dllInput) targetExists(row.dllInput);
    if (row.snapshot) targetExists(row.snapshot);
    else assert.equal(row.role, 'derived-not-input', `${row.referencePath}: full snapshot must represent every independent/factual field`);
  }
  for (const row of catalog.ourOnlyFields) {
    targetExists(row.storage);
    targetExists(row.dllInput);
  }
});

test('percentage and amount contracts keep known incompatible quantities explicit', () => {
  const field = path => {
    const found = catalog.periodFields.find(row => row.referencePath === path);
    assert.ok(found, path);
    return found;
  };
  assert.equal(field('IronOreMaterials[].Amount').unit, 'kg/tHM-base; fraction-project');
  assert.equal(field('Fluxes[].Amount').unit, 'kg/tHM');
  assert.equal(field('Fluxes[].Amount').dllInput, null,
    'current slag DLL input has no dedicated flux collection');
  assert.equal(field('Blast.PressureAti').unit, 'ati-gauge');
  assert.equal(field('TopGas.CO').unit, 'vol%');
  assert.equal(field('Coke.AshComposition.CaO').unit, 'mass%');
  assert.equal(field('Coke.AshComposition.CaO').dllInput, 'InputDataCoke.AshCaOFraction');
  assert.equal(field('HotMetal.P').dllInput, null);
  assert.equal(field('Slag.S').storage, 'CalcVariant.SlagSContent');
  assert.equal(field('Slag.S').dllInput, 'InputDataSlag.S');
  assert.equal(field('Slag.Basicity').role, 'derived-not-input');
  assert.equal(field('HotMetal.Fe').role, 'derived-not-input');
});

test('storage precision and derived sulfur/temperature roles are not confused with DLL inputs', () => {
  assert.equal(catalog.currentModels.CalcVariant.properties.SlagSContent, 'float?');
  assert.equal(catalog.currentModels.CalcVariant.properties.SnapshotJson, 'string?');
  assert.equal(catalog.currentModels.CalcVariantInput.properties.Snapshot, 'ScenarioSnapshotV1?');
  assert.equal(catalog.currentModels.CalcVariantOutput.properties.Snapshot, 'ScenarioSnapshotV1?');
  assert.equal(catalog.currentModels.ChemicalCompositionV1.properties.Fe, 'double?');
  assert.equal(catalog.currentModels.PeriodDataV1.properties.ProductivityTDay, 'double?');
  assert.equal(catalog.currentModels.MaterialDataV1.properties.Amount, 'double?');
  assert.equal(catalog.currentModels.ExtensibleDataV1.properties.ExtensionData, 'Dictionary<string,JsonElement>?');
  assert.equal(catalog.currentModels.InputDataSlag.properties.S, 'double');
  assert.equal(catalog.currentModels.ComponentVariant.properties.Consumption, 'float');
  assert.equal(catalog.currentModels.Material.properties.Consumption, 'double');
  const solver = read('Soft/SlagModeSolver/SlagModeSolver.cs');
  assert.match(solver, /S\s*=\s*inputData\.Slag\.S\b/,
    'measured slag sulfur must reach BaseSlag');
  assert.match(solver, /data\.SContentInCastIron\s*=\s*calcModel\.BaseChugun\.S\s*;/,
    'current output is input sulfur, not project forecast');
  assert.match(solver, /CastIronTemp\s*=\s*inputData\.Iron\.Temp\b/);
});


test('REF-02 snapshot preserves complete chemistry and separates frozen facts from independent project inputs', () => {
  const models = catalog.currentModels;
  for (const type of ['ChemicalCompositionV1', 'BlastParametersV1', 'TopGasCompositionV1', 'HotMetalCompositionV1', 'SlagCompositionV1'])
    assert.ok(Object.values(models[type].properties).every(value => value === 'double?'), `${type}: missing differs from zero`);
  for (const property of ['FeO','Fe2O3','P','Zn','LossOnIgnition','H2O','Cr']) assert.equal(models.ChemicalCompositionV1.properties[property], 'double?');
  assert.equal(models.MaterialDataV1.properties.RowId, 'string');
  assert.equal(models.MaterialDataV1.properties.ComponentGuideId, 'int?');
  for (const derived of ['ProductivityTDay','SlagRateKgPerTHm','TopGas','Slag']) assert.equal(Object.hasOwn(models.ProjectInputsV1.properties, derived), false);
  assert.equal(Object.hasOwn(models.ProjectCokeInputsV1.properties, 'RateKgPerTHm'), false);
  assert.equal(Object.hasOwn(models.ProjectBlastInputsV1.properties, 'FlowM3Min'), false);
  assert.equal(Object.hasOwn(models.ProjectHotMetalInputsV1.properties, 'S'), false);
  assert.equal(Object.hasOwn(models.CalcVariantReference.properties, 'Snapshot'), false);
  assert.equal(Object.hasOwn(models.CalcVariantReference.properties, 'SnapshotJson'), false);
});


test('REF-08 versions/calculation/history extend storage deliberately and preserve provenance semantics', () => {
  const models = catalog.currentModels;
  assert.equal(models.CalcVariant.properties.Revision, 'int');
  assert.equal(models.CalcVariant.properties.CalculationJson, 'string?');
  assert.equal(models.CalcVariantInput.properties.Calculation, 'CalculationSnapshotV1?');
  assert.equal(models.CalcVariantOutput.properties.Revision, 'int');
  assert.equal(models.CalcVariantReference.properties.Revision, 'int');
  assert.equal(Object.hasOwn(models.CalcVariantReference.properties, 'Calculation'), false);
  assert.equal(models.VariantHistory.properties.OwnerUserId, 'int');
  assert.equal(models.VariantHistory.properties.SnapshotJson, 'string?');
  assert.equal(models.VariantHistory.properties.CalculationJson, 'string?');
  for (const name of ['SourceRevision','ComparisonBaseRevision']) assert.equal(models.SnapshotSourceV1.properties[name], 'int?');
  for (const name of ['SourceId','BatchId','Period','DatePrecision','TemplateVersion']) assert.equal(models.SnapshotSourceV1.properties[name], 'string?');
  const origins = read('Soft/SlagModeSolver/DTOs/Periods/ScenarioSnapshotV1.cs').match(/enum ValueOrigin\s*\{([^}]+)\}/)[1].split(',').map(x => x.trim());
  assert.deepEqual(origins, catalog.valueOrigins, 'Derived is appended; previous enum values remain stable');
});
