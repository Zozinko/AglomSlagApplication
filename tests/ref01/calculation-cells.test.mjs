import test from 'node:test';
import assert from 'node:assert/strict';
import { loadFixture } from './helpers.mjs';

const [method, source] = await Promise.all([
  loadFixture('calculation-method-cells.json'),
  loadFixture('excel-cells.json'),
]);
const close = (actual, expected, label, tolerance = 1e-8) => {
  assert.ok(Number.isFinite(actual) && Number.isFinite(expected)
    && Math.abs(actual - expected) <= tolerance,
  `${label}: expected ${expected}, got ${actual}`);
};
const sourceValue = (month, row) => {
  const sheet = source.months[month]['Шлак'];
  const cell = sheet.cells.find(item => item.cell === `${sheet.column}${row}`);
  assert.ok(cell && Number.isFinite(cell.value), `required source Шлак row ${row}, ${month}`);
  return cell.value;
};

// This independently evaluates selected, fully transcribed arithmetic equations.
// It verifies cached observations and units, not native Excel recalculation,
// the entire workbook, or scientific validity of the underlying correlations.
for (const month of ['2008-01', '2025-11', '2026-06']) {
  const rows = method.months[month];
  const value = row => rows[row].value;
  test(`${month}: calculation cells retain formula, cache, coordinate and unit`, () => {
    assert.equal(method.sha256, source.sha256);
    assert.equal(method.sheet, 'Шлак');
    assert.equal(Object.keys(rows).length, 29);
    for (const [row, cell] of Object.entries(rows)) {
      assert.equal(cell.cell, `${source.months[month]['Шлак'].column}${row}`);
      assert.ok(cell.label?.length > 0);
      assert.ok(cell.unit?.length > 0);
      assert.ok(Number.isFinite(cell.value), `${cell.cell} cached numeric value`);
      if (row === '51') assert.equal(cell.formula, null, 'entered temperature is a source value');
      else {
        assert.ok(cell.formula?.startsWith('='), `${cell.cell} expanded formula`);
        assert.doesNotMatch(cell.formula, /#REF!/, `${cell.cell} references`);
      }
    }
  });
  test(`${month}: workbook gradient is poise per degree, not a raw difference`, () => {
    assert.equal(rows[724].unit, 'пуаз/°C');
    assert.match(rows[724].formula, /\$709-[A-Z]+\$710\)\/\(1500-1400\)/);
    close((value(709) - value(710)) / 100, value(724), 'corrected gradient divided by 100');
    assert.ok(Math.abs((value(709) - value(710)) - value(724)) > 0.1,
      'a Core-style raw difference cannot be labelled as this workbook gradient');
  });
  test(`${month}: selected source equations reproduce stored observations`, () => {
    close(10 ** (0.11 * value(610) + 0.006 * value(610) ** 2), value(611), 'sulfur activity');
    close(0.57 - 0.00214 * sourceValue(month, 13), value(612), 'linear direct reduction degree');
    const si = sourceValue(month, 14);
    close(value(51) + 80 * si - 10 * si ** 2, value(607), 'working slag temperature');
    close(value(548) * 1000 / value(573), value(626), 'actual-Fe ore balance');
    close(10 ** value(631), value(632), 'Ls from its base-10 logarithm');
  });
  test(`${month}: simple polytherm inverts to workbook 7/25-poise temperatures`, () => {
    const loglog = eta => Math.log10(Math.log10(eta));
    const b = -0.01 * (loglog(value(596)) - loglog(value(597)));
    const a = loglog(value(597)) - 1500 * b;
    close(10 ** (10 ** (a + b * 1450)), value(602), 'eta1450 from simple branch');
    close((a - loglog(7)) / -b, value(605), 'T7 from simple branch');
    close((a - loglog(25)) / -b, value(606), 'T25 from simple branch');
    assert.match(rows[606].formula, /LOG10\(LOG10\(25\)\)/);
    assert.match(rows[719].formula, /LOG10\(LOG10\(25\)\)/);
  });
}
