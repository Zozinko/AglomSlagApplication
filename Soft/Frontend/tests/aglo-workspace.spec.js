import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

test.use({ timezoneId: 'Asia/Yekaterinburg' });

const { input: defaultInput } = JSON.parse(readFileSync(new URL('../../../requests/examples/CalculateAglom.variables.json', import.meta.url), 'utf8'));
const origin = 'http://aglo.test';
const engineer = { userId: 12, userName: 'Инженер', userEmail: 'engineer@example.test', admin: false };
const admin = { userId: 7, userName: 'Администратор', userEmail: 'admin@example.test', admin: true };
const flux = { caO: 42, siO2: 1.3, al2O3: 0.6, mgO: 1.1 };
const input = {
  compositionOfCokeAsh: { fe: 4, ...flux, p: 0.18 },
  compositionOfCoke: { consumption: 20, percentAsh: 12, percentSulfur: 0.35, percentVolatiles: 2 },
  fluxAdditions: { limestone: flux, dolomite: { ...flux, caO: 27, mgO: 20 } },
  aglomParameters: { basicity: 1.87, feOinAgl: 11, fluxType: 'DOLOMITE' },
  chargeComponents: [{ name: 'Руда', weight: 100, wet: 8, pmpp: 3, fe: 52, feO: 9, ...flux, tiO2: 0.2, s: 0.04, p: 0.05, cr: 0, zn: 0, mnO: 0.42 }]
};
const result = {
  message: 'Расчёт выполнен', calculationReceipt: 'test-receipt', totalCharge: 100,
  totalFe: 52, totalS: 0.04, totalP: 0.05, totalFeO: 9, totalFe2O3: 60, totalCaO: 10,
  totalSiO2: 5, totalAl2O3: 0.6, totalMgO: 1.1, totalMnO: 0.42, totalTiO2: 0.2,
  totalZn: 0, totalPMPP: 3, caOSiO2: 2, totalOxides: 82,
  components: [{ componentName: 'Итог', reportComponentOfCharge: 100, reportFe: 52, reportS: 0.04,
    reportP: 0.05, reportFeO: 9, reportFe2O3: 60, reportCaO: 10, reportSiO2: 5,
    reportAl2O3: 0.6, reportMgO: 1.1, reportMnO: 0.42, reportTiO2: 0.2,
    reportZn: 0, reportPMPP: 3, reportCaO_SiO2: 2, reportOxideSum: 82 }]
};
const composition = { feContent: 52, siO2Content: 5, al2O3Content: 0.6, caOContent: 10,
  mgOContent: 1.1, sContent: 0.04, mnOContent: 0.42, tiO2Content: 0.2 };
const material = { componentId: 8, userId: engineer.userId, componentName: 'Тестовый итог', ...composition };

function row(id, name, parentId = null, userId = engineer.userId) {
  return { id, name, parentId, userId, createdAt: '2026-01-03T12:00:00Z' };
}

function data(field, value) { return { data: { [field]: value } }; }
function failure(code, message) { return { errors: [{ message, extensions: { code } }] }; }
function agloPage(rows, { page, pageSize }) {
  return data('aglomCalculations', { totalCount: rows.length, items: rows.slice((page - 1) * pageSize, page * pageSize) });
}

async function setup(page, section, handler) {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const filename = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (url.pathname === '/' || url.pathname.startsWith('/_next/static/')) {
      return route.fulfill({ path: fileURLToPath(new URL(`../out/${filename}`, import.meta.url)) });
    }
    return route.abort();
  });
  await page.route(`${origin}/graphql`, async route => {
    const request = route.request();
    const { query, variables } = request.postDataJSON();
    if (query.includes('login(')) {
      const user = variables.input.email === admin.userEmail ? admin : engineer;
      return route.fulfill({ json: data('login', { user, accessToken: String(user.userId),
        refreshToken: 'test-refresh', accessExpiresAt: new Date(Date.now() + 3600000).toISOString() }) });
    }
    if (query.includes('logout')) return route.fulfill({ json: data('logout', true) });
    const auth = request.headers().authorization;
    const user = auth === `Bearer ${admin.userId}` ? admin : engineer;
    expect(auth).toBe(`Bearer ${user.userId}`);
    const json = await handler(query, variables, user);
    if (!json) throw new Error(`Unexpected operation ${query}`);
    await route.fulfill({ json });
  });
  await page.goto(`${origin}/?section=${section}`);
}

async function login(page, user = engineer) {
  await page.getByLabel('Электронная почта').fill(user.userEmail);
  await page.getByLabel('Пароль').fill('fixture-password');
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
}

async function openSnapshot(page, name) {
  const recent = page.getByRole('complementary').getByRole('button', { name: new RegExp(`^${name}`) });
  await recent.click();
  const snapshot = page.getByRole('region', { name, exact: true });
  await expect(snapshot.getByRole('heading', { name: 'Сохранённый результат' })).toBeVisible();
  await expect(snapshot.getByRole('heading', { name, exact: true })).toBeFocused();
  await expect(recent).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  return snapshot;
}

async function save(page, title, name, initialName) {
  await page.getByRole('button', { name: title, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: title });
  const textbox = dialog.getByRole('textbox');
  if (initialName !== undefined) await expect(textbox).toHaveValue(initialName);
  if (name !== undefined) await textbox.fill(name);
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click();
}

test('FE-AGLO-DEFAULTS-01: independent drafts calculate the published input immediately and reset after edits', async ({ page }) => {
  const calculated = [];
  await setup(page, 'aglo', (query, vars) => {
    if (query.includes('aglomCalculations(')) return agloPage([], vars);
    if (query.includes('calculateAglom(')) {
      calculated.push(vars.input);
      return data('calculateAglom', result);
    }
  });
  await login(page);
  const draft = page.locator('.aglo-draft');
  const basicity = draft.getByLabel('Основность CaO/SiO₂');
  const inputTab = draft.getByRole('tab', { name: 'Ввод' });
  const resultsTab = draft.getByRole('tab', { name: 'Результаты' });
  const calculate = draft.getByRole('button', { name: 'Рассчитать', exact: true });
  await expect(page.getByText('Сохранённых расчётов пока нет.')).toBeVisible();
  expect(calculated).toEqual([]);
  await calculate.click();
  await expect(resultsTab).toHaveAttribute('aria-selected', 'true');
  expect(calculated).toEqual([defaultInput]);

  await inputTab.click();
  await basicity.fill('2.345');
  await calculate.click();
  await expect(resultsTab).toHaveAttribute('aria-selected', 'true');
  expect(calculated[1]).toEqual({ ...defaultInput, aglomParameters: { ...defaultInput.aglomParameters, basicity: 2.345 } });
  await inputTab.click();
  const firstName = draft.getByRole('group', { name: 'Компонент 1', exact: true }).getByLabel('Название');
  const firstInput = await firstName.elementHandle();
  await draft.getByRole('button', { name: 'Добавить компонент', exact: true }).click();
  await expect(draft.getByRole('group', { name: 'Компонент 2', exact: true }).getByLabel('Название')).toBeEmpty();
  await expect(firstName).toHaveValue(defaultInput.chargeComponents[0].name);
  expect(await firstInput.evaluate(element => element.isConnected)).toBe(true);

  const cancel = draft.getByRole('button', { name: 'Отменить черновик', exact: true });
  page.once('dialog', dialog => dialog.dismiss());
  await cancel.click();
  await expect(basicity).toHaveValue('2.345');
  await expect(draft.getByRole('group', { name: 'Компонент 2', exact: true })).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await cancel.click();
  await expect(basicity).toHaveValue(String(defaultInput.aglomParameters.basicity));
  await expect(draft.getByRole('group', { name: 'Компонент 2', exact: true })).toHaveCount(0);
  await calculate.click();
  await expect(resultsTab).toHaveAttribute('aria-selected', 'true');
  expect(calculated[2]).toEqual(defaultInput);

  page.once('dialog', dialog => dialog.accept());
  await draft.getByRole('button', { name: 'Новый расчёт', exact: true }).click();
  await expect(inputTab).toHaveAttribute('aria-selected', 'true');
  await calculate.click();
  await expect(resultsTab).toHaveAttribute('aria-selected', 'true');
  expect(calculated).toEqual([defaultInput,
    { ...defaultInput, aglomParameters: { ...defaultInput.aglomParameters, basicity: 2.345 } },
    defaultInput, defaultInput]);
});

test('Aglo calculates the full input, saves the result and material separately, and keeps branches independent', async ({ page }) => {
  const rows = [row(-1, 'Готовый пример')];
  const inputs = new Map([[-1, input]]);
  const calculated = [];
  const writes = [];
  let fail = false;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date('2026-01-03T12:07:00Z'));
  const suggestedName = 'Расчёт аглошихты 03.01.2026 17:07';
  await setup(page, 'aglo', (query, vars) => {
    if (query.includes('aglomCalculations(')) return agloPage(rows, vars);
    if (query.includes('aglomCalculationById(')) return data('aglomCalculationById', {
      ...rows.find(item => item.id === vars.calculationId), input: inputs.get(vars.calculationId), result
    });
    if (query.includes('aglomCalculationHistory(')) return data('aglomCalculationHistory', rows);
    if (query.includes('calculateAglom(')) {
      calculated.push(vars.input);
      return fail ? failure('INTERNAL_ERROR', 'Technical fixture') : data('calculateAglom', result);
    }
    if (query.includes('saveAglomCalculation(')) {
      writes.push(vars);
      const saved = row(writes.length, vars.name, vars.parentId);
      inputs.set(saved.id, vars.input);
      rows.unshift(saved);
      return data('saveAglomCalculation', saved);
    }
    if (query.includes('saveAglomMaterial(')) {
      expect(vars).toEqual({ input: calculated.at(-1), calculationReceipt: result.calculationReceipt, name: material.componentName });
      return data('saveAglomMaterial', material);
    }
    if (query.includes('renameAglomCalculation(')) {
      const saved = rows.find(item => item.id === vars.calculationId);
      saved.name = vars.name;
      return data('renameAglomCalculation', saved);
    }
    if (query.includes('deleteAglomCalculation(')) {
      expect(vars.calculationId).toBe(3);
      expect(rows.some(item => item.parentId === vars.calculationId)).toBe(false);
      rows.splice(rows.findIndex(item => item.id === vars.calculationId), 1);
      return data('deleteAglomCalculation', true);
    }
    if (query.includes('componentGuides')) return data('componentGuides', [material]);
  });
  await login(page);
  const draft = page.locator('.aglo-draft');
  const inputTab = draft.getByRole('tab', { name: 'Ввод' });
  const resultsTab = draft.getByRole('tab', { name: 'Результаты' });
  const basicity = draft.getByLabel('Основность CaO/SiO₂');
  const calculate = draft.getByRole('button', { name: 'Рассчитать', exact: true });
  const saveHistory = draft.getByRole('button', { name: 'Сохранить историю' });
  const saveMaterial = draft.getByRole('button', { name: 'Сохранить в справочник' });
  await basicity.fill('');
  await calculate.click();
  await expect(basicity).toHaveAttribute('aria-invalid', 'true');
  await expect(inputTab).toHaveAttribute('aria-selected', 'true');
  const example = await openSnapshot(page, 'Готовый пример');
  expect(calculated).toEqual([]);
  fail = true;
  await example.getByRole('button', { name: 'Рассчитать сохранённый ввод' }).click();
  await expect(example.getByRole('alert')).toHaveText('Сервер не смог выполнить запрос. Повторите попытку.');
  await expect(example.getByRole('tab', { name: 'Ввод' })).toHaveAttribute('aria-selected', 'true');
  await expect(example.getByRole('tabpanel', { name: 'Ввод' })).toContainText('1.87');
  fail = false;
  await example.getByRole('button', { name: 'Рассчитать сохранённый ввод' }).click();
  await expect(example.getByRole('tab', { name: 'Результаты' })).toHaveAttribute('aria-selected', 'true');
  await expect(example.getByRole('heading', { name: 'Повторный расчёт' })).toBeVisible();
  await expect(example.getByRole('heading', { name: 'Сохранённый результат' })).toBeVisible();
  expect(calculated).toEqual([input, input]);
  expect(writes).toEqual([]);
  page.once('dialog', dialog => dialog.accept());
  await example.getByRole('button', { name: 'Редактировать копию' }).click();
  await calculate.click();
  await expect(resultsTab).toHaveAttribute('aria-selected', 'true');
  await expect(resultsTab).toBeFocused();
  await expect(saveHistory).toBeEnabled();
  expect(calculated.at(-1)).toEqual(input);
  await resultsTab.press('ArrowLeft');
  await expect(inputTab).toBeFocused();
  await basicity.fill('2,001');
  await expect(draft.getByRole('status')).toContainText('Результат устарел.');
  await resultsTab.click();
  await expect(draft.getByRole('tabpanel', { name: 'Результаты' }).getByRole('status')).toContainText('Результат устарел.');
  await expect(saveHistory).toBeDisabled();
  await expect(saveMaterial).toBeDisabled();
  await inputTab.click();
  fail = true;
  await calculate.click();
  await expect(draft.getByRole('alert')).toHaveText('Сервер не смог выполнить запрос. Повторите попытку.');
  await expect(inputTab).toHaveAttribute('aria-selected', 'true');
  await expect(basicity).toHaveValue('2,001');
  fail = false;
  await calculate.click();
  await save(page, 'Сохранить в справочник', material.componentName);
  await expect(draft.getByRole('status').filter({ hasText: 'сохранён в справочнике' })).toBeVisible();
  await expect(saveMaterial).toBeFocused();
  expect(writes).toEqual([]);
  await save(page, 'Сохранить историю', 'Ветвь B', suggestedName);
  await expect(draft.getByRole('status').filter({ hasText: 'Ветвь B' })).toBeVisible();
  await expect(resultsTab).toBeFocused();
  expect(writes[0]).toEqual({ name: 'Ветвь B', input: { ...input, aglomParameters: { ...input.aglomParameters, basicity: 2.001 } },
    calculationReceipt: result.calculationReceipt, parentId: -1 });
  const original = await openSnapshot(page, 'Готовый пример');
  await original.getByRole('button', { name: 'Вернуться к черновику' }).click();
  await expect(resultsTab).toHaveAttribute('aria-selected', 'true');
  await expect(draft.getByRole('heading', { name: 'Результат расчёта' })).toBeVisible();
  await inputTab.click();
  await basicity.fill('2.1');
  await calculate.click();
  await save(page, 'Сохранить историю', undefined, suggestedName);
  await expect(draft.getByRole('status').filter({ hasText: suggestedName })).toBeVisible();
  expect(writes[1].name).toBe(suggestedName);
  const branch = await openSnapshot(page, 'Ветвь B');
  await branch.getByRole('button', { name: 'Редактировать копию' }).click();
  await expect(basicity).toHaveValue('2.001');
  await basicity.fill('2.2');
  await calculate.click();
  await save(page, 'Сохранить историю', 'Ветвь D');
  await expect(draft.getByRole('status').filter({ hasText: 'Ветвь D' })).toBeVisible();
  expect(writes.map(({ parentId }) => parentId)).toEqual([-1, -1, 1]);
  const leaf = await openSnapshot(page, 'Ветвь D');
  await leaf.getByRole('button', { name: 'Переименовать' }).click();
  const rename = page.getByRole('dialog', { name: 'Переименовать расчёт' });
  await rename.getByLabel('Название расчёта').fill('Новая ветвь D');
  await rename.getByRole('button', { name: 'Сохранить', exact: true }).click();
  const renamedLeaf = page.getByRole('region', { name: 'Новая ветвь D', exact: true });
  const deleteLeaf = renamedLeaf.getByRole('button', { name: 'Удалить', exact: true });
  await expect(renamedLeaf.getByRole('button', { name: 'Переименовать' })).toBeFocused();
  await deleteLeaf.click();
  const remove = page.getByRole('dialog', { name: 'Удалить расчёт' });
  await expect(remove).toContainText('Новая ветвь D');
  await remove.getByRole('button', { name: 'Отмена' }).click();
  await expect(renamedLeaf).toBeVisible();
  await expect(deleteLeaf).toBeFocused();
  await deleteLeaf.click();
  await remove.getByRole('button', { name: 'Удалить расчёт' }).click();
  await expect(page.getByRole('button', { name: 'Посмотреть всё (3)' })).toBeVisible();
  await inputTab.click();
  await basicity.fill('2.3');
  const readOnly = await openSnapshot(page, 'Готовый пример');
  await readOnly.getByRole('tab', { name: 'Ввод' }).click();
  await expect(readOnly.getByRole('tabpanel', { name: 'Ввод' })).toContainText('1.87');
  await expect(readOnly.getByRole('textbox')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(basicity).toHaveValue('2.3');
  await page.getByRole('link', { name: 'Справочник аглошихты', exact: true }).click();
  await expect(page.getByRole('row', { name: /Тестовый итог/ })).toBeVisible();
  await page.goBack();
  await expect(basicity).toHaveValue('2.3');
  await resultsTab.click();
  await expect(saveHistory).toBeDisabled();
  const navigation = page.getByRole('navigation', { name: 'Разделы приложения' });
  await expect(navigation.getByRole('link', { name: 'Расчёт аглошихты' })).toHaveAttribute('aria-current', 'page');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(navigation.getByRole('link', { name: 'Справочники', exact: true })).toBeInViewport();
});

test('Aglo preserves a draft and an unconfirmed save while a saved snapshot is open', async ({ page }) => {
  const rows = [row(-1, 'Исходная запись')];
  const writes = [];
  await setup(page, 'aglo', (query, vars) => {
    if (query.includes('aglomCalculations(')) return agloPage(rows, vars);
    if (query.includes('aglomCalculationById(')) {
      const summary = rows.find(item => item.id === vars.calculationId);
      return data('aglomCalculationById', { ...summary, input: summary.id === -1 ? input : writes[0].input, result });
    }
    if (query.includes('aglomCalculationHistory(')) return data('aglomCalculationHistory', rows);
    if (query.includes('calculateAglom(')) return data('calculateAglom', result);
    if (query.includes('saveAglomCalculation(')) {
      writes.push(vars);
      rows.unshift(row(1, vars.name, vars.parentId));
      return { data: {} };
    }
  });
  await login(page);
  const source = await openSnapshot(page, 'Исходная запись');
  await source.getByRole('button', { name: 'Редактировать копию' }).click();
  const draft = page.locator('.aglo-draft');
  const basicity = draft.getByLabel('Основность CaO/SiO₂');
  await basicity.fill('2.35');
  await draft.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await save(page, 'Сохранить историю', 'Неподтверждённая запись');
  const unknown = draft.getByRole('alert');
  await expect(unknown).toContainText('Сервер не подтвердил сохранение «Неподтверждённая запись»');
  await expect(draft.getByRole('button', { name: 'Сохранить историю' })).toBeDisabled();

  const saved = await openSnapshot(page, 'Неподтверждённая запись');
  await saved.getByRole('button', { name: 'Вернуться к черновику' }).click();
  await expect(draft.getByRole('tab', { name: 'Результаты' })).toHaveAttribute('aria-selected', 'true');
  await expect(unknown).toBeVisible();
  await draft.getByRole('tab', { name: 'Ввод' }).click();
  await expect(basicity).toHaveValue('2.35');
  await draft.getByRole('button', { name: 'История проверена' }).click();
  const dialog = page.getByRole('dialog', { name: 'Сохранить историю' });
  await expect(dialog.getByRole('textbox')).toHaveValue('Неподтверждённая запись');
  await dialog.getByRole('button', { name: 'Отмена' }).click();
  expect(writes).toHaveLength(1);
});

test('Aglo paginates and navigates branches on a narrow screen, and clears the workspace on logout', async ({ page }) => {
  const own = row(-1, 'Корень инженера');
  const firstBranch = row(101, 'Первая ветвь', own.id);
  const secondBranch = row(102, 'Вторая ветвь', own.id);
  const grandchild = row(103, 'Дочерняя версия второй ветви', secondBranch.id);
  const rows = [firstBranch, secondBranch, grandchild, ...Array.from({ length: 97 }, (_, index) => row(100 - index, `Расчёт ${index}`)),
    own, row(-2, 'Корень администратора', null, admin.userId)];
  const requests = [];
  const snapshotReads = [];
  let releaseRead;
  const pendingRead = new Promise(resolve => { releaseRead = resolve; });
  await page.setViewportSize({ width: 360, height: 800 });
  await setup(page, 'aglo', async (query, vars, user) => {
    const visible = rows.filter(item => user.admin || item.userId === user.userId);
    if (query.includes('aglomCalculations(')) {
      requests.push(vars);
      return agloPage(visible, vars);
    }
    if (query.includes('aglomCalculationById(')) {
      snapshotReads.push(vars.calculationId);
      if (vars.calculationId === firstBranch.id) await pendingRead;
      const summary = visible.find(item => item.id === vars.calculationId);
      return data('aglomCalculationById', summary ? { ...summary, input, result } : null);
    }
    if (query.includes('aglomCalculationHistory(')) return data('aglomCalculationHistory', [own, firstBranch, secondBranch, grandchild]);
    if (query.includes('calculateAglom(')) {
      expect(vars.input).toEqual(input);
      return data('calculateAglom', result);
    }
  });
  await login(page, admin);
  const draft = page.locator('.aglo-draft');
  const basicity = draft.getByLabel('Основность CaO/SiO₂');
  await basicity.fill('3.4');
  const history = page.getByRole('button', { name: 'Посмотреть всё (102)' });
  await expect(page.getByRole('complementary').locator('.record')).toHaveCount(5);
  await history.click();
  const tree = page.getByRole('dialog', { name: 'История аглошихты (102)' });
  await expect(tree.locator('.record')).toHaveCount(102);
  expect(requests).toEqual([{ page: 1, pageSize: 5 }, { page: 1, pageSize: 100 }, { page: 2, pageSize: 100 }]);

  const root = tree.getByRole('button', { name: /^Корень инженера/ });
  const first = tree.getByRole('button', { name: /^Первая ветвь/ });
  const second = tree.getByRole('button', { name: /^Вторая ветвь/ });
  const leaf = tree.getByRole('button', { name: /^Дочерняя версия второй ветви/ });
  const otherRoot = tree.getByRole('button', { name: /^Корень администратора/ });
  const [rootBox, firstBox, secondBox, leafBox] = await Promise.all([root, first, second, leaf].map(node => node.boundingBox()));
  expect(firstBox.x).toBeGreaterThan(rootBox.x);
  expect(secondBox.x).toBe(firstBox.x);
  expect(leafBox.x).toBeGreaterThan(secondBox.x);
  expect((await tree.boundingBox()).width).toBe(360);
  expect(await tree.evaluate(dialog => dialog.scrollWidth - dialog.clientWidth)).toBe(0);
  expect(await first.locator('xpath=ancestor::li[1]').evaluate(node => [
    getComputedStyle(node, '::before').borderInlineStartStyle, getComputedStyle(node, '::after').borderBlockStartStyle,
  ])).toEqual(['solid', 'solid']);

  const toggleRoot = tree.getByRole('button', { name: 'Ветвь «Корень инженера», № -1', exact: true });
  await toggleRoot.press('Space');
  await expect(toggleRoot).toHaveAttribute('aria-expanded', 'false');
  await expect(first).toBeHidden();
  await expect(leaf).toBeHidden();
  await expect(otherRoot).toBeVisible();
  await toggleRoot.press('Enter');
  await expect(toggleRoot).toHaveAttribute('aria-expanded', 'true');
  const toggleSecond = tree.getByRole('button', { name: 'Ветвь «Вторая ветвь», № 102', exact: true });
  await toggleSecond.press('Space');
  await expect(first).toBeVisible();
  await expect(leaf).toBeHidden();
  expect(snapshotReads).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(history).toBeFocused();
  await history.click();
  await root.press('Enter');
  await expect(tree).toBeHidden();
  const snapshot = page.getByRole('region', { name: 'Корень инженера', exact: true });
  await expect(snapshot.getByRole('heading', { name: 'Корень инженера' })).toBeFocused();
  await expect(history).toBeVisible();
  await expect(snapshot.getByRole('button', { name: 'Редактировать копию' })).toBeEnabled();
  await expect(snapshot).toContainText(`Владельцем новой версии будет пользователь № ${engineer.userId}.`);
  await expect(snapshot.getByRole('button', { name: 'Удалить', exact: true })).toBeDisabled();
  await snapshot.getByRole('button', { name: 'Рассчитать сохранённый ввод' }).click();
  await expect(snapshot.getByRole('heading', { name: 'Повторный расчёт' })).toBeVisible();
  await snapshot.getByRole('button', { name: 'Вернуться к черновику' }).click();
  await expect(history).toBeFocused();
  await expect(basicity).toHaveValue('3.4');

  await page.getByRole('complementary').getByRole('button', { name: /^Первая ветвь/ }).click();
  await expect.poll(() => snapshotReads).toEqual([own.id, firstBranch.id]);
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  await login(page);
  await expect(page.getByRole('button', { name: 'Посмотреть всё (101)' })).toBeVisible();
  const lateResponse = page.waitForResponse(response => response.request().postDataJSON()?.variables?.calculationId === firstBranch.id);
  releaseRead();
  await lateResponse;
  await expect(page.getByRole('region', { name: firstBranch.name, exact: true })).toHaveCount(0);
  await expect(basicity).toHaveValue(String(defaultInput.aglomParameters.basicity));
});

test('FE-AGLO-EDIT-02: an administrator edits a foreign leaf as a new child of that leaf', async ({ page }) => {
  const root = row(110, 'Корень инженера');
  const leaf = row(111, 'Расчёт инженера', root.id);
  const rows = [leaf, root];
  const requests = [];
  await setup(page, 'aglo', (query, vars, user) => {
    expect(user).toEqual(admin);
    if (query.includes('aglomCalculations(')) return agloPage(rows, vars);
    if (query.includes('aglomCalculationById(')) return data('aglomCalculationById', {
      ...rows.find(item => item.id === vars.calculationId), input, result,
    });
    if (query.includes('aglomCalculationHistory(')) return data('aglomCalculationHistory', rows);
    if (query.includes('calculateAglom(')) {
      requests.push('calculate');
      expect(vars.input.aglomParameters.basicity).toBe(2.25);
      return data('calculateAglom', result);
    }
    if (query.includes('saveAglomCalculation(')) {
      requests.push('save');
      expect(vars).toMatchObject({ parentId: leaf.id, calculationReceipt: result.calculationReceipt });
      expect(vars.input).not.toHaveProperty('userId');
      const saved = row(112, vars.name, leaf.id);
      rows.unshift(saved);
      return data('saveAglomCalculation', saved);
    }
  });
  await login(page, admin);
  const snapshot = await openSnapshot(page, leaf.name);
  await expect(snapshot).toContainText('При сохранении копия станет дочерней версией.');
  await snapshot.getByRole('button', { name: 'Редактировать копию' }).click();
  const draft = page.locator('.aglo-draft');
  await expect(draft).toContainText(`владельцем дочерней версии будет пользователь № ${engineer.userId}.`);
  const basicity = draft.getByLabel('Основность CaO/SiO₂');
  await expect(basicity).toHaveValue(String(input.aglomParameters.basicity));
  await basicity.fill('2,25');
  expect(requests).toEqual([]);
  await draft.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(draft.getByRole('tab', { name: 'Результаты' })).toHaveAttribute('aria-selected', 'true');
  expect(requests).toEqual(['calculate']);
  await save(page, 'Сохранить историю', 'Правка администратора');
  await expect(page.getByRole('complementary').getByRole('button', { name: /Правка администратора/ })).toBeVisible();
  expect(requests).toEqual(['calculate', 'save']);
});

test('catalogs enforce permissions and recover an interrupted edit without reopening the modal', async ({ page }) => {
  let guides = [material];
  let furnaces = [{ bfId: 2, bfName: 'Печь стенда' }];
  await setup(page, 'catalogs', (query, vars, user) => {
    if (query.includes('blastFurnaces')) return data('blastFurnaces', furnaces);
    if (query.includes('componentGuides')) return data('componentGuides', guides);
    if (query.includes('agloChargeComponents')) return data('agloChargeComponents', []);
    if (query.includes('addComponentGuide(')) {
      expect(vars.input).toEqual({ ...composition, userId: engineer.userId, componentName: 'Новый материал', feContent: 52.25 });
      const saved = { componentId: 21, ...vars.input };
      guides = [...guides, saved];
      return data('addComponentGuide', saved);
    }
    if (query.includes('updateComponentGuide(')) {
      const saved = { componentId: vars.componentId, ...vars.input };
      guides = guides.map(item => item.componentId === saved.componentId ? saved : item);
      return data('updateComponentGuide', saved);
    }
    if (query.includes('deleteComponentGuide(')) {
      if (vars.componentId === 8) return failure('REFERENCE_CONFLICT', 'Компонент используется в вариантах расчёта.');
      guides = guides.filter(item => item.componentId !== vars.componentId);
      return data('deleteComponentGuide', true);
    }
    if (query.includes('addBlastFurnace(')) {
      expect(user).toEqual(admin);
      const saved = { bfId: 3, bfName: vars.bfName };
      furnaces = [...furnaces, saved];
      return data('addBlastFurnace', saved);
    }
    if (query.includes('updateBlastFurnace(')) {
      expect(user).toEqual(admin);
      furnaces = furnaces.map(item => item.bfId === vars.bfId ? vars : item);
      return data('updateBlastFurnace', vars);
    }
    if (query.includes('deleteBlastFurnace(')) {
      expect(user).toEqual(admin);
      furnaces = furnaces.filter(item => item.bfId !== vars.bfId);
      return data('deleteBlastFurnace', true);
    }
  });
  await login(page);
  const group = page.locator('summary').filter({ hasText: 'Шлаковый режим' });
  await group.click();
  await expect(page.getByRole('row', { name: /Печь стенда/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Добавить печь' })).toHaveCount(0);
  await page.locator('summary').filter({ hasText: 'Аглошихта' }).click();
  await page.getByRole('link', { name: 'Открыть справочник аглошихты' }).click();
  await page.getByRole('button', { name: 'Добавить материал' }).click();
  const editor = page.getByRole('dialog', { name: 'Добавить запись' });
  await editor.getByLabel('Название').fill('Новый материал');
  await expect(editor.getByRole('group', { name: 'Химический состав, %' }).getByRole('textbox')).toHaveCount(9);
  await expect(editor.getByLabel('FeO', { exact: true })).toBeEmpty();
  await editor.getByLabel('Fe', { exact: true }).fill('101');
  await editor.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(editor.getByLabel('Fe', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  await page.goBack();
  await expect(group).toBeVisible();
  await page.goForward();
  await expect(editor).toBeHidden();
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click();
  await expect(editor.getByLabel('Название')).toHaveValue('Новый материал');
  for (const [name, value] of Object.entries({ Fe: '52,25', 'SiO₂': '5', 'Al₂O₃': '0.6', CaO: '10', MgO: '1.1', S: '0.04', MnO: '0.42', 'TiO₂': '0.2' })) {
    await editor.getByLabel(name, { exact: true }).fill(value);
  }
  await editor.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.getByRole('row', { name: /Новый материал/ })).toContainText('52,25');
  await page.getByRole('button', { name: 'Изменить «Новый материал»' }).click();
  const edit = page.getByRole('dialog', { name: 'Изменить запись' });
  await edit.getByLabel('Название').fill('Переименованный материал');
  await edit.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await page.getByRole('button', { name: 'Удалить «Переименованный материал»' }).click();
  const remove = page.getByRole('dialog', { name: 'Удалить запись' });
  await remove.getByRole('button', { name: 'Удалить запись' }).click();
  await expect(page.getByRole('row', { name: /Переименованный материал/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Удалить «Тестовый итог»' }).click();
  await remove.getByRole('button', { name: 'Удалить запись' }).click();
  await expect(remove.getByRole('alert')).toHaveText('Компонент используется в вариантах расчёта.');
  await remove.getByRole('button', { name: 'Отмена' }).click();
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  await login(page, admin);
  await page.getByRole('link', { name: 'Справочники', exact: true }).click();
  await group.click();
  await page.getByRole('button', { name: 'Добавить печь' }).click();
  await editor.getByLabel('Название').fill('Новая печь');
  await editor.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await page.getByRole('button', { name: 'Изменить «Новая печь»' }).click();
  await edit.getByLabel('Название').fill('Печь 3');
  await edit.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await page.getByRole('button', { name: 'Удалить «Печь 3»' }).click();
  await remove.getByRole('button', { name: 'Удалить запись' }).click();
  await expect(page.getByRole('row', { name: /Печь 3/ })).toHaveCount(0);
});

const { weight, ...chargeComposition } = input.chargeComponents[0];
const chargeFixture = {
  ...chargeComposition, id: 41, name: 'Учебный компонент', fe: 56.123456789012344, wet: 1.0000000000000002e-18
};

async function openChargeCatalog(page) {
  const group = page.locator('summary').filter({ hasText: /^Аглошихта$/ });
  if (await group.locator('..').getAttribute('open') === null) await group.click();
  return page.locator('section[aria-label="Шихтовые компоненты"]');
}

test('charge components are read-only for engineers and selection copies exact values into the current draft row', async ({ page }) => {
  const incomplete = { ...chargeFixture, feO: null, p: undefined, mgO: 0 };
  const other = { ...chargeFixture, id: 45, name: 'Другой агломерат', fe: 49.87 };
  let entries = [incomplete, other];
  let fail = false;
  const calculated = [];
  const saved = row(42, 'Снимок для выбора');
  await page.setViewportSize({ width: 365, height: 800 });
  await setup(page, 'catalogs', (query, vars) => {
    if (query.includes('agloChargeComponents')) return fail ? failure('INTERNAL_ERROR', 'Ошибка справочника') : data('agloChargeComponents', entries);
    if (query.includes('aglomCalculations(')) return agloPage([saved], vars);
    if (query.includes('aglomCalculationById(')) return data('aglomCalculationById', { ...saved, input, result });
    if (query.includes('aglomCalculationHistory(')) return data('aglomCalculationHistory', [saved]);
    if (query.includes('calculateAglom(')) {
      calculated.push(vars.input.chargeComponents);
      return data('calculateAglom', result);
    }
  });
  await login(page);
  const catalog = await openChargeCatalog(page);
  await expect(catalog.getByRole('row', { name: /Учебный компонент/ })).toBeVisible();
  await expect(catalog.getByRole('button', { name: 'Добавить компонент' })).toHaveCount(0);
  await expect(catalog.getByRole('button', { name: /Изменить|Удалить/ })).toHaveCount(0);
  const exact = catalog.getByRole('button', { name: 'Учебный компонент, Fe, 56,12', exact: true });
  await exact.focus();
  await expect(catalog.getByRole('textbox', { name: 'Полное значение, %' })).toHaveValue(String(chargeFixture.fe));

  const toAglo = page.getByRole('link', { name: 'Расчёт аглошихты', exact: true });
  await toAglo.click();
  const snapshot = await openSnapshot(page, saved.name);
  await snapshot.getByRole('button', { name: 'Редактировать копию' }).click();
  const draft = page.locator('.aglo-draft');
  const mass = draft.getByLabel('Масса', { exact: true });
  await mass.fill('155,4321');
  const calculate = draft.getByRole('button', { name: 'Рассчитать', exact: true });
  await calculate.click();
  const results = draft.getByRole('tab', { name: 'Результаты' });
  await expect(results).toHaveAttribute('aria-selected', 'true');
  expect(calculated[0]).toEqual([{ ...chargeComposition, weight: 155.4321 }]);
  await draft.getByRole('tab', { name: 'Ввод' }).click();
  const name = draft.getByRole('group', { name: 'Компонент 1' }).getByLabel('Название');
  const originalInput = await name.elementHandle();
  const pickerButton = draft.getByRole('button', { name: 'Выбрать из справочника' });
  const picker = page.getByRole('dialog', { name: 'Шихтовый компонент из справочника' });
  const search = picker.getByRole('searchbox', { name: 'Поиск по названию' });
  const apply = picker.getByRole('button', { name: 'Подставить компонент' });
  await pickerButton.click();
  await expect(search).toBeFocused();
  const table = picker.getByRole('region', { name: 'Составы из справочника' });
  await expect(table.getByRole('columnheader')).toHaveCount(15);
  await expect(table.getByRole('row')).toHaveCount(3);
  expect(await table.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
  expect((await picker.boundingBox()).width).toBeLessThan(365);
  await expect(apply).toBeDisabled();
  await picker.getByRole('button', { name: 'Учебный компонент, Fe, %, 56,12', exact: true }).focus();
  await expect(picker.getByRole('textbox', { name: 'Полное значение, %' })).toHaveValue(String(chargeFixture.fe));
  await picker.getByRole('radio', { name: /Учебный компонент/ }).press('Space');
  await expect(apply).toBeEnabled();
  await search.fill('другой');
  await expect(table.getByRole('row')).toHaveCount(2);
  await expect(apply).toBeDisabled();
  await search.fill('нет такого материала');
  await expect(picker).toContainText('По этому названию ничего не найдено.');
  await picker.getByRole('button', { name: 'Отмена' }).click();
  await expect(name).toHaveValue(input.chargeComponents[0].name);
  await expect(draft.getByText('Результат устарел.', { exact: false })).toHaveCount(0);
  expect(calculated).toHaveLength(1);

  await pickerButton.click();
  await expect(search).toBeEmpty();
  await search.fill(' УЧЕБНЫЙ ');
  await picker.getByRole('radio', { name: /Учебный компонент/ }).check();
  await apply.click();
  await expect(name).toHaveValue(chargeFixture.name);
  await expect(mass).toHaveValue('155,4321');
  await expect(draft.getByLabel('Fe, %', { exact: true }).first()).toHaveValue(String(chargeFixture.fe));
  expect(await originalInput.evaluate(element => element.isConnected)).toBe(true);
  await expect(draft.locator('.aglo-stale').first()).toContainText('Результат устарел.');
  await results.click();
  await expect(draft.getByRole('button', { name: 'Сохранить историю' })).toBeDisabled();
  await draft.getByRole('tab', { name: 'Ввод' }).click();
  await calculate.click();
  await expect(results).toHaveAttribute('aria-selected', 'true');
  const { id, ...expected } = { ...incomplete, feO: 0, p: 0 };
  expect(calculated[1]).toEqual([{ ...expected, weight: 155.4321 }]);

  entries = [{ ...chargeFixture, name: 'Обновлённый учебный компонент', fe: 41.25 }];
  await page.getByRole('link', { name: 'Справочники', exact: true }).click();
  await expect(catalog.getByRole('row', { name: /Обновлённый учебный компонент/ })).toBeVisible();
  await toAglo.click();
  await draft.getByRole('tab', { name: 'Ввод' }).click();
  await expect(name).toHaveValue(chargeFixture.name);
  await expect(mass).toHaveValue('155,4321');
  fail = true;
  await pickerButton.click();
  await expect(picker.getByRole('alert')).toContainText('Повторите попытку.');
  fail = false;
  await picker.getByRole('button', { name: 'Повторить' }).click();
  await expect(picker.getByRole('radio', { name: /Обновлённый учебный компонент/ })).toBeVisible();
  await picker.getByRole('button', { name: 'Отмена' }).click();
  entries = [];
  await pickerButton.click();
  await expect(picker).toContainText('Справочник пока пуст.');
  await expect(picker.getByRole('button', { name: 'Подставить компонент' })).toBeDisabled();
  await picker.press('Escape');
  await expect(picker).toBeHidden();
  await expect(name).toHaveValue(chargeFixture.name);
  await expect(mass).toHaveValue('155,4321');
});

test('administrators add, edit and delete a charge component with full composition', async ({ page }) => {
  let entries = [];
  const { id, ...component } = chargeFixture;
  const updated = { ...component, name: 'Компонент с правкой', feO: 5.987654321098765 };
  await setup(page, 'catalogs', (query, vars, user) => {
    if (query.includes('agloChargeComponents')) return data('agloChargeComponents', entries);
    expect(user).toEqual(admin);
    if (query.includes('addAgloChargeComponent(')) {
      expect(vars.input).toEqual(component);
      entries = [{ ...vars.input, id }];
      return data('addAgloChargeComponent', entries[0]);
    }
    if (query.includes('updateAgloChargeComponent(')) {
      expect(vars).toEqual({ componentId: id, input: updated });
      entries = [{ ...vars.input, id }];
      return data('updateAgloChargeComponent', entries[0]);
    }
    if (query.includes('deleteAgloChargeComponent(')) {
      expect(vars).toEqual({ componentId: id });
      entries = [];
      return data('deleteAgloChargeComponent', true);
    }
  });
  await login(page, admin);
  const catalog = await openChargeCatalog(page);
  await catalog.getByRole('button', { name: 'Добавить компонент' }).click();
  const add = page.getByRole('dialog', { name: 'Добавить запись' });
  await add.getByLabel('Название').fill(component.name);
  await add.getByLabel('Fe', { exact: true }).fill('101');
  await add.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(add.getByLabel('Fe', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  const labels = { wet: 'Влажность', pmpp: 'ПМПП', fe: 'Fe', feO: 'FeO', caO: 'CaO', siO2: 'SiO₂',
    al2O3: 'Al₂O₃', mgO: 'MgO', tiO2: 'TiO₂', s: 'S', p: 'P', cr: 'Cr', zn: 'Zn', mnO: 'MnO' };
  for (const [key, label] of Object.entries(labels)) {
    await add.getByLabel(label, { exact: true }).fill(String(component[key]));
  }
  await add.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await catalog.getByRole('button', { name: `Изменить «${component.name}»` }).click();
  const edit = page.getByRole('dialog', { name: 'Изменить запись' });
  await expect(edit.getByLabel('Fe', { exact: true })).toHaveValue(String(component.fe));
  await edit.getByLabel('Название').fill(updated.name);
  await edit.getByLabel('FeO', { exact: true }).fill(String(updated.feO).replace('.', ','));
  await edit.getByRole('button', { name: 'Сохранить', exact: true }).click();
  const deleteButton = catalog.getByRole('button', { name: `Удалить «${updated.name}»` });
  await deleteButton.click();
  const remove = page.getByRole('dialog', { name: 'Удалить запись' });
  await remove.getByRole('button', { name: 'Отмена' }).click();
  await expect(deleteButton).toBeVisible();
  await deleteButton.click();
  await remove.getByRole('button', { name: 'Удалить запись' }).click();
  await expect(page.getByText('Справочник пока пуст.', { exact: true })).toBeVisible();
});
