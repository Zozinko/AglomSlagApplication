import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProject, loadFixture } from './helpers.mjs';

const [excel, historical, recipe, observations] = await Promise.all([
  loadFixture('excel-cells.json'),
  loadFixture('historical-base.json'),
  loadFixture('project-scenarios.json'),
  loadFixture('reference-observations.json'),
]);
const base = historical.Base;
const scenario = id => recipe.scenarios.find(item => item.id === id);
function cell(month, sheet, row) {
  const data = excel.months[month][sheet];
  const address = `${data.column}${row}`;
  const found = data.cells.find(item => item.cell === address);
  assert.ok(found, `${month} ${sheet}!${address} must exist`);
  return found;
}
function close(actual, expected, message, tolerance = 1e-9) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `${message}: expected ${expected}, got ${actual}`);
}

// Independently transcribed from the address review in control-data.md.
// These are stored source values, not expected scientific model outputs.
const months = [
  { month: '2008-01', column: 'E', productivity: 3367.93, slag: 306, coke: 489.1,
    gas: 102.32, caO: 34.96, sulfur: 0.65, ore: 1687.3, agglomerate: 1032.6,
    screenings: 29.5, temperature: 1450, pressure: 2.67, znO: 0.022, slagSum: 97.28 },
  { month: '2025-11', column: 'HK', productivity: 3789.01, slag: 269.64, coke: 374.7,
    gas: 207.504, caO: 41.38, sulfur: 0.52, ore: 1645.7, agglomerate: 996.5,
    screenings: 32.2, temperature: 1450, pressure: 2.64, znO: 0.024, slagSum: 101.02 },
  { month: '2026-06', column: 'HR', productivity: 4102.1, slag: 240.5, coke: 372.7,
    gas: 192.5, caO: 42.36, sulfur: 0.54, ore: 1654.6, agglomerate: 919.8,
    screenings: 30.6, temperature: 1456, pressure: 2.75, znO: 0.026, slagSum: 100.11 },
];

for (const expected of months) {
  const { month, column } = expected;
  test(`${month}: source coordinates, cached values and unnormalized analyses`, () => {
    assert.equal(excel.months[month]['Шлак'].headerCell, `${column}5`);
    assert.equal(excel.months[month]['Отчетные данные'].headerCell, `${column}4`);
    const controls = [
      ['Отчетные данные', 17, expected.productivity],
      ['Шлак', 8, expected.slag], ['Шлак', 50, expected.coke],
      ['Шлак', 13, expected.gas], ['Шлак', 20, expected.caO],
      ['Шлак', 24, expected.sulfur], ['Шлак', 552, expected.ore],
      ['Шлак', 550, expected.agglomerate], ['Шлак', 42, expected.screenings],
      ['Шлак', 51, expected.temperature], ['Отчетные данные', 14, 1420],
      ['Шлак', 10, expected.pressure], ['Шлак', 63, expected.znO],
    ];
    for (const [sheet, row, value] of controls) {
      close(cell(month, sheet, row).value, value, `${month} ${sheet}!${column}${row}`);
    }
    const oreTotal = Array.from({ length: 18 }, (_, i) => cell(month, 'Шлак', i + 26).value)
      .reduce((sum, value) => sum + value, 0);
    close(oreTotal, expected.ore, 'Sum of all 18 ore source rows');
    const slagTotal = [20, 21, 22, 23, 24, 25].reduce((sum, row) =>
      sum + cell(month, 'Шлак', row).value, 0)
      + cell(month, 'Отчетные данные', 73).value
      + cell(month, 'Отчетные данные', 74).value;
    close(slagTotal, expected.slagSum, 'Published analyses must not be normalized');
  });

  test(`${month}: missing limestone and screenings remain distinct from explicit zero`, () => {
    assert.equal(cell(month, 'Шлак', 45).value, null);
    assert.equal(cell(month, 'Шлак', 45).rawValue, null);
    assert.equal(cell(month, 'Отчетные данные', 41).value, 0);
    assert.equal(cell(month, 'Отчетные данные', 41).rawValue, '0');
    for (let row = 293; row <= 307; row++) {
      assert.equal(cell(month, 'Шлак', row).value, null, `screenings analysis row ${row}`);
      assert.equal(cell(month, 'Шлак', row).rawValue, null);
    }
    assert.ok(cell(month, 'Шлак', 42).value > 0);
  });
}

test('the selection contains exactly 107 unique source cells per month, 321 total', () => {
  assert.deepEqual(Object.keys(excel.months), ['2008-01', '2025-11', '2026-06']);
  let total = 0;
  for (const sheets of Object.values(excel.months)) {
    let monthTotal = 0;
    for (const data of Object.values(sheets)) {
      assert.equal(new Set(data.cells.map(item => item.cell)).size, data.cells.length);
      for (const item of data.cells) {
        assert.ok(item.formula === null || typeof item.formula === 'string');
        if (item.value === null) assert.equal(item.rawValue, null);
        else {
          assert.ok(Number.isFinite(item.value));
          assert.equal(Number(item.rawValue), item.value);
        }
      }
      monthTotal += data.cells.length;
    }
    assert.equal(monthTotal, 107);
    total += monthTotal;
  }
  assert.equal(total, 321);
  assert.match(cell('2025-11', 'Отчетные данные', 17).formula, /^INDEX\(/);
});

test('historical fixture retains the reviewed source input and explicit amount modes', () => {
  assert.equal(recipe.source, 'historical-base.json');
  assert.equal(recipe.baseOreAmountMode, 'kgPerTHm');
  assert.equal(recipe.projectOreAmountMode, 'fraction');
  assert.equal(recipe.fluxAmountMode, 'kgPerTHm');
  assert.equal(base.IronOreMaterials.length, 18);
  assert.equal(base.Fluxes.length, 4);
  close(base.IronOreMaterials.reduce((sum, item) => sum + item.Amount, 0), 1687.3, 'Base ore total');
  assert.equal(base.IronOreMaterials[0].Amount, 381.2);
  assert.equal(base.Blast.NaturalGasM3PerTHm, 102.32);
  assert.equal(base.Coke.RateKgPerTHm, 489.1);
  assert.equal(base.Slag.S, 0.65);
  assert.equal(historical.Coefficients.Coke.NaturalGasReplacement, 0.8);
  assert.equal(historical.Limits.DustFeOPct, 60);
});

test('unchanged project normalizes ore only and keeps all other input fields', () => {
  assert.deepEqual(scenario('unchanged').changes, []);
  const project = buildProject(base, scenario('unchanged'), recipe);
  close(project.IronOreMaterials.reduce((sum, item) => sum + item.Amount, 0), 1,
    'Ore fractions sum', 1e-14);
  close(project.IronOreMaterials[0].Amount, 0.22592307236413203, 'First unrounded fraction', 1e-15);
  assert.deepEqual(project.Fluxes, base.Fluxes);
  // Recover the input in kg/t to verify every composition and unrelated parameter.
  const recovered = structuredClone(project);
  recovered.Name = base.Name;
  recovered.IronOreMaterials.forEach((material, i) => {
    close(material.Amount * 1687.3, base.IronOreMaterials[i].Amount, `Ore row ${i}`);
    material.Amount = base.IronOreMaterials[i].Amount;
  });
  assert.deepEqual(recovered, base);
});

test('gas +10 modifies one project input, leaving source and sibling project independent', () => {
  const original = structuredClone(base);
  const unchanged = buildProject(base, scenario('unchanged'), recipe);
  const changed = buildProject(base, scenario('natural-gas-plus-10'), recipe);
  assert.deepEqual(scenario('natural-gas-plus-10').changes, [{
    path: 'Blast.NaturalGasM3PerTHm', operation: 'add', value: 10,
    unit: 'm3/t hot metal', expectedInputValue: 112.32,
  }]);
  close(changed.Blast.NaturalGasM3PerTHm, 112.32, 'Changed gas input');
  const restored = structuredClone(changed);
  restored.Blast.NaturalGasM3PerTHm = 102.32;
  assert.deepEqual(restored, unchanged);
  assert.deepEqual(base, original);

  // Mutate representative nested objects of every input group in one branch.
  changed.IronOreMaterials[0].Composition.Fe = -1;
  changed.Fluxes[0].Composition.CaO = -1;
  changed.Coke.AshComposition.Fe = -1;
  changed.Blast.TemperatureC = -1;
  changed.TopGas.CO = -1;
  changed.HotMetal.S = -1;
  changed.Slag.S = -1;
  changed.IronOreMaterials.push({ Name: 'branch-only' });
  assert.deepEqual(base, original);
  assert.deepEqual(unchanged, buildProject(original, scenario('unchanged'), recipe));
});

test('reference calculation observations record the user-accepted oracle and log precision', () => {
  assert.equal(observations.acceptedReference, true);
  assert.equal(observations.purpose, 'user-accepted-reference-oracle');
  assert.equal(observations.oracle, 'user-accepted-reference-core');
  assert.equal(observations.acceptance.absoluteTolerance, 0.0000005);
});
