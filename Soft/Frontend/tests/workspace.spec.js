import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const origin = 'http://aglom.test';
const exportDirectory = new URL('../out/', import.meta.url);
const engineer = { userId: 12, userName: 'Инженер стенда', userEmail: 'engineer@example.test', admin: false };
const administrator = { userId: 7, userName: null, userEmail: 'admin@example.test', admin: true };
const testPassword = 'synthetic-test-input';
const furnaces = { data: { blastFurnaces: [{ bfId: 0, bfName: 'Тестовая печь' }] } };

function session(user, accessToken = `test-access-${user.userId}`, refreshToken = `test-refresh-${user.userId}`) {
  return { data: { login: {
    accessToken,
    accessExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    refreshToken,
    user
  } } };
}

function deferred() {
  let resolve;
  const promise = new Promise(ready => { resolve = ready; });
  return { promise, resolve };
}

function graphError(code, message) {
  return { errors: [{ message, extensions: { code } }] };
}

function record(variantId, overrides = {}) {
  return {
    variantId,
    revision: 1,
    variantName: `Вариант ${variantId}`,
    bfId: 0,
    userId: engineer.userId,
    calcDate: '2025-05-01T00:00:00Z',
    saveTime: '2025-05-02T00:00:00Z',
    isImport: false,
    parentId: null,
    ...overrides
  };
}

function variantPage(items, { page = 1, pageSize = 100 } = {}) {
  const start = (page - 1) * pageSize;
  return { data: { calcVariants: { items: items.slice(start, start + pageSize), totalCount: items.length, page, pageSize } } };
}

async function openExport(page, onGraphql) {
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/') {
      return route.fulfill({ path: fileURLToPath(new URL('index.html', exportDirectory)) });
    }
    if (url.pathname.startsWith('/_next/static/')) {
      return route.fulfill({ path: fileURLToPath(new URL(url.pathname.slice(1), exportDirectory)) });
    }
    return route.abort();
  });
  await page.route(`${origin}/graphql`, async route => {
    const request = route.request();
    expect(request.method()).toBe('POST');
    const json = await onGraphql({ ...request.postDataJSON(), auth: request.headers().authorization });
    await route.fulfill({ status: 200, json });
  });
  await page.goto(origin);
}

async function signIn(page, user, password = testPassword) {
  await page.getByLabel('Электронная почта').fill(user.userEmail);
  await page.getByLabel('Пароль').fill(password);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
}

test('login shows pending and handles GraphQL errors, then displays the real identity', async ({ page, context }) => {
  const rejectLogin = deferred();

  await openExport(page, async ({ query, variables, auth }) => {
    if (query.includes('login(')) {
      expect(auth).toBeUndefined();
      expect(variables.input.email).toBe(engineer.userEmail);
      if (variables.input.password === 'incorrect') {
        await rejectLogin.promise;
        return graphError('INVALID_CREDENTIALS', 'Неверные учётные данные или сессия.');
      }
      expect(variables.input.password).toBe(testPassword);
      return session(engineer);
    }
    expect(auth).toBe(`Bearer test-access-${engineer.userId}`);
    if (query.includes('blastFurnaces')) return furnaces;
    if (query.includes('calcVariants')) return variantPage([record(1)]);
    throw new Error(`Unexpected operation ${query}`);
  });

  await signIn(page, engineer, 'incorrect');
  const loginAlert = page.getByRole('main').getByRole('alert');
  await expect(page.getByRole('button', { name: 'Вход…' })).toBeDisabled();
  await expect(loginAlert).toHaveCount(0);
  rejectLogin.resolve();
  await expect(loginAlert).toHaveText('Проверьте электронную почту и пароль.');
  await expect(page.getByLabel('Пароль')).toBeEmpty();

  await signIn(page, engineer);
  await expect(page.getByRole('banner')).toContainText('Инженер стенда · ID 12 · Инженер');
  await expect(page.getByLabel('ID владельца')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Посмотреть всё (1)' })).toBeVisible();
  await expect(page).toHaveURL(`${origin}/`);
  expect(await context.storageState()).toEqual({ cookies: [], origins: [] });
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
});

test('logout clears filters and selection and ignores a prior account’s late response', async ({ page }) => {
  const oldRequest = deferred();
  const oldReply = deferred();
  const lateSnapshotRequest = deferred();
  const lateSnapshotReply = deferred();
  const logoutReply = deferred();

  await openExport(page, async ({ query, variables, auth }) => {
    if (query.includes('login(')) {
      return session(variables.input.email === engineer.userEmail ? engineer : administrator);
    }
    if (query.includes('blastFurnaces')) return furnaces;
    if (query.includes('referenceDefaultSettings')) return { data: { referenceDefaultSettings: preset } };
    if (query.includes('calcVariantById')) {
      expect(auth).toBe(`Bearer test-access-${engineer.userId}`);
      if (variables.id === 4) {
        lateSnapshotRequest.resolve();
        await lateSnapshotReply.promise;
        return { data: { calcVariantById: fullRecord(4, { variantName: 'Запоздалый снимок' }) } };
      }
      return { data: { calcVariantById: fullRecord(2, { variantName: 'Запись инженера' }) } };
    }
    if (query.includes('logout')) {
      expect(auth).toBe(`Bearer test-access-${engineer.userId}`);
      await logoutReply.promise;
      return { data: { logout: true } };
    }
    if (query.includes('calcVariants')) {
      if (auth === `Bearer test-access-${engineer.userId}`) {
        if (variables.isImport) {
          oldRequest.resolve();
          await oldReply.promise;
          return variantPage([record(1, { variantName: 'Запоздалая запись' })]);
        }
        return variantPage([record(2, { variantName: 'Запись инженера' }), record(4, { variantName: 'Второй вариант инженера' })]);
      }
      expect(auth).toBe(`Bearer test-access-${administrator.userId}`);
      expect(variables).toEqual({ page: 1, pageSize: 100 });
      return variantPage([record(3, { variantName: 'Запись администратора', userId: administrator.userId })]);
    }
    throw new Error(`Unexpected operation ${query}`);
  });

  await signIn(page, engineer);
  await page.getByRole('button', { name: /Запись инженера/ }).click();
  await expect(page.getByRole('heading', { name: 'Запись инженера' })).toBeVisible();
  await page.getByLabel('Название записи').fill('Несохранённый вариант');
  await page.getByRole('complementary').getByRole('button', { name: /Второй вариант инженера/ }).click();
  await lateSnapshotRequest.promise;
  await page.getByLabel('Тип записи').selectOption('import');
  await page.getByRole('button', { name: 'Показать', exact: true }).click();
  await oldRequest.promise;

  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Выход…' })).toBeDisabled();
  logoutReply.resolve();
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeEnabled();
  await signIn(page, administrator);
  await expect(page.getByRole('banner')).toContainText('admin@example.test · ID 7 · Администратор');
  await expect(page.getByLabel('Тип записи')).toHaveValue('');
  await expect(page.getByLabel('ID владельца')).toBeVisible();
  await expect(page.getByRole('button', { name: /Запись администратора/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Запись инженера' })).toHaveCount(0);

  const lateResponse = page.waitForResponse(response => response.url() === `${origin}/graphql`
    && response.request().postDataJSON().variables?.isImport === true);
  const lateSnapshot = page.waitForResponse(response => response.url() === `${origin}/graphql`
    && response.request().postDataJSON().variables?.id === 4);
  oldReply.resolve();
  lateSnapshotReply.resolve();
  await Promise.all([lateResponse.then(response => response.finished()), lateSnapshot.then(response => response.finished())]);
  await expect(page.getByRole('button', { name: /Запись администратора/ })).toBeVisible();
  await expect(page.getByText('Запоздалая запись')).toHaveCount(0);
  await expect(page.getByText('Запоздалый снимок')).toHaveCount(0);
  await expect(page.getByText('Несохранённый вариант')).toHaveCount(0);
});

test('parallel auth rejections refresh once, and a later refresh denial returns to login', async ({ page }) => {
  const parallelRejections = deferred();
  const refreshDenied = deferred();
  let expiredRequests = 0;
  let refreshes = 0;

  await openExport(page, async ({ query, variables, auth }) => {
    if (query.includes('login(')) {
      if (!variables.input.refreshToken) return session(engineer);
      expect(auth).toBeUndefined();
      refreshes++;
      if (refreshes === 1) {
        expect(variables.input).toEqual({ refreshToken: `test-refresh-${engineer.userId}` });
        await parallelRejections.promise;
        return session(engineer, 'rotated-access', 'rotated-refresh');
      }
      expect(variables.input).toEqual({ refreshToken: 'rotated-refresh' });
      await refreshDenied.promise;
      return graphError('INVALID_CREDENTIALS', 'Неверные учётные данные или сессия.');
    }
    if (auth === `Bearer test-access-${engineer.userId}`) {
      expiredRequests++;
      if (expiredRequests === 2) parallelRejections.resolve();
      return graphError('AUTH_NOT_AUTHENTICATED', 'Истёк access.');
    }
    expect(auth).toBe('Bearer rotated-access');
    if (query.includes('blastFurnaces')) return furnaces;
    if (query.includes('calcVariants')) {
      if (variables.isImport) return graphError('AUTH_NOT_AUTHENTICATED', 'Истёк access.');
      return variantPage([record(1)]);
    }
    throw new Error(`Unexpected operation ${query}`);
  });

  await signIn(page, engineer);
  await expect(page.getByRole('button', { name: 'Посмотреть всё (1)' })).toBeVisible();
  await expect(page.getByLabel('Доменная печь')).toBeEnabled();
  expect(refreshes).toBe(1);
  expect(expiredRequests).toBe(2);

  await page.getByLabel('Тип записи').selectOption('import');
  await page.getByRole('button', { name: 'Показать', exact: true }).click();
  await expect.poll(() => refreshes).toBe(2);
  refreshDenied.resolve();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Сессия завершилась. Войдите снова.');
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: /Вариант 1/ })).toHaveCount(0);
});

test('recents and the full tree include both API pages and use the filtered server count', async ({ page }) => {
  const rows = [
    record(100, { calcDate: '2025-06-01T00:00:00Z', saveTime: null }),
    ...Array.from({ length: 99 }, (_, index) => record(99 - index)),
    record(103, { calcDate: '2024-05-15T00:00:00Z', saveTime: '2026-01-01T12:00:00.123457Z' }),
    record(102, { calcDate: '2024-05-15T00:00:00Z', saveTime: '2026-01-01T12:00:00.123458Z' }),
    record(101, { calcDate: '2024-03-01T00:00:00Z', saveTime: '2025-07-01T00:00:00Z', userId: 0, parentId: 0 }),
    record(104, { calcDate: '2024-04-01T00:00:00Z', saveTime: '2024-04-01T00:00:00Z', userId: 0 })
  ];
  // The API sorts by calculation date and ID, independently of saveTime.
  rows.sort((left, right) => right.calcDate.localeCompare(left.calcDate) || right.variantId - left.variantId);
  const listRequests = [];
  let firstFailure = true;

  await openExport(page, ({ query, variables, auth }) => {
    if (query.includes('login(')) return session(administrator);
    expect(auth).toBe(`Bearer test-access-${administrator.userId}`);
    if (query.includes('blastFurnaces')) return furnaces;
    if (query.includes('calcVariants')) {
      listRequests.push(variables);
      if (variables.userId === 998 && firstFailure) {
        firstFailure = false;
        return graphError('REQUEST_FAILED', 'Тестовый отказ списка.');
      }
      const filtered = rows.filter(row => (variables.userId == null || variables.userId === row.userId)
        && (variables.bfId == null || variables.bfId === row.bfId)
        && (variables.isImport == null || variables.isImport === row.isImport)
        && (!variables.dateFrom || Date.parse(row.calcDate) >= Date.parse(variables.dateFrom))
        && (!variables.dateTo || Date.parse(row.calcDate) < Date.parse(variables.dateTo)));
      return variantPage(filtered, variables);
    }
    throw new Error(`Unexpected operation ${query}`);
  });

  await signIn(page, administrator);
  const allRecords = page.getByRole('button', { name: 'Посмотреть всё (104)' });
  await expect(allRecords).toBeVisible();
  await expect(page.getByRole('complementary').locator('.record strong'))
    .toHaveText(['Вариант 102', 'Вариант 103', 'Вариант 101', 'Вариант 100', 'Вариант 99']);
  expect(listRequests).toEqual([{ page: 1, pageSize: 100 }, { page: 2, pageSize: 100 }]);

  await allRecords.click();
  const dialog = page.getByRole('dialog', { name: 'Все сохранённые записи' });
  const tree = dialog.getByRole('list', { name: 'Дерево вариантов' });
  await expect(tree.getByRole('listitem')).toHaveCount(104);
  await expect(tree.getByRole('button', { name: /^Вариант 83\b/ })).toBeVisible();
  await expect(tree.getByRole('button', { name: /Вариант 101/ })).toContainText('Родитель 0 вне текущего списка');
  const bounds = await dialog.boundingBox();
  expect(bounds?.width).toBe(page.viewportSize().width);
  expect(bounds?.height).toBe(page.viewportSize().height);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(allRecords).toBeFocused();

  await page.getByLabel('Доменная печь').selectOption('0');
  await page.getByLabel('Тип записи').selectOption('manual');
  await page.getByLabel('С даты', { exact: true }).fill('2024-03-01');
  await page.getByLabel('До даты (не включая)', { exact: true }).fill('2024-04-01');
  await page.getByLabel('ID владельца').fill('0');
  await page.getByRole('button', { name: 'Показать', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Посмотреть всё (1)' })).toBeVisible();
  await expect(page.getByRole('complementary').getByRole('button', { name: /Вариант 101/ })).toContainText('Родитель 0');
  expect(listRequests.at(-1)).toEqual({
    page: 1, pageSize: 100, bfId: 0, isImport: false, userId: 0,
    dateFrom: '2024-03-01T00:00:00.000Z', dateTo: '2024-04-01T00:00:00.000Z'
  });

  await page.getByLabel('До даты (не включая)', { exact: true }).fill('2024-03-01');
  await page.getByRole('button', { name: 'Показать', exact: true }).click();
  await expect(page.getByRole('complementary').getByRole('alert')).toHaveText('Дата окончания должна быть позже даты начала.');
  expect(listRequests).toHaveLength(3);

  await page.getByLabel('До даты (не включая)', { exact: true }).fill('2024-04-01');
  await page.getByLabel('ID владельца').fill('998');
  await page.getByRole('button', { name: 'Показать', exact: true }).click();
  await expect(page.getByRole('complementary').getByRole('alert')).toHaveText('Тестовый отказ списка.');
  await expect(page.getByRole('button', { name: /Посмотреть всё/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Обновить список' }).click();
  const emptyTree = page.getByRole('button', { name: 'Посмотреть всё (0)' });
  await expect(emptyTree).toBeVisible();
  await emptyTree.click();
  await expect(dialog.getByText('Сохранённых записей по выбранным фильтрам нет.')).toBeVisible();
});

const preset = {
  id: 'reference-default-v1', description: 'Настройки тестового расчёта', modelVersion: 'reference-test',
  coefficientCatalog: [],
  coefficients: { coke: [{ key: 'NaturalGasReplacement', value: 0 }], productivity: [{ key: 'HotBlast', value: 0 }] },
  limits: { minViscosity1450: 2, normalViscosity1450: 4, maxViscosity1450: 8, maxGradient7To25: 10,
    maxGradient1400To1500: 10, dustFeOPct: 50 }
};

function savedSnapshot() {
  return {
    schemaVersion: 1, periodKind: 'base', oreAmountMode: 'kgPerTHm', projectInputs: null,
    baseline: {
      name: 'Тестовый период', productivityTDay: 3500, slagRateKgPerTHm: null, dustKgPerTHm: 0, hotMetalTemperatureC: 1460,
      blast: { pressureAti: 2.5, humidityGm3: 10, oxygenPct: 24, naturalGasM3PerTHm: 100 },
      topGas: { cO: null, cO2: 0 }, hotMetal: { si: 0.5, s: 0.1, mn: 0.5, c: 4.5, p: 0, ti: 0 },
      slag: { caO: 42, siO2: 34, al2O3: 14, mgO: 9, s: 0, tiO2: 1 },
      coke: { rateKgPerTHm: 400, ashPct: 0, sulfurPct: 0.5, volatilesPct: 1, ashComposition: {} },
      ironOreMaterials: [
        { name: 'Материал α', rowId: 'test.ore', amount: 1000, composition: { fe: 53, feO: 5, caO: 8, siO2: 6, al2O3: 2, mgO: 1, mnO: 0, tiO2: 0, s: 0 } }
      ],
      fluxes: []
    },
    source: { kind: 'manual' }, values: [], coefficients: preset.coefficients, limits: preset.limits
  };
}

function fullRecord(id, metadata = {}, snapshot = savedSnapshot(), calculation = null) {
  return record(id, { snapshotJson: snapshot && JSON.stringify(snapshot), calculation,
    blastFurnace: { bfId: 0, bfName: 'Тестовая печь' }, children: [], parent: null, componentVariants: [], ...metadata });
}

function calculated(input, eta = 5) {
  return {
    modelVersion: preset.modelVersion, inputHash: 'test-input-hash',
    resultJson: JSON.stringify({
      inputSnapshot: input, base: { finalSlag: {
        eta1450: eta, tempAt7Poise: 1450, tempAt25Poise: 1350, slagTemperature: 1460, etaAtSlagTemperature: 5,
        polytherm: [{ temperatureC: 1300, viscosityPoise: 120 }, { temperatureC: 1450, viscosityPoise: 5 }]
      } }, diagnostics: [{ code: 'REFERENCE_PHASE_CHECK_UNAVAILABLE', severity: 'Info', path: 'slag' },
        { code: 'REFERENCE_UNUSED_FIELD_ZERO', severity: 'Warning', path: 'baseline.topGas', message: 'Техническое замечание' }]
    })
  };
}

test('SlagMode separates tabs and retains edits after delayed calculation, save and a version conflict', async ({ page }) => {
  const calcStarted = deferred();
  const calcResponse = deferred();
  const saveStarted = deferred();
  const saveResponse = deferred();
  let firstCalculation = true;
  let firstSave = true;
  const current = new Map([[10, fullRecord(10)], [11, fullRecord(11)]]);
  const mutations = [];

  await openExport(page, async ({ query, variables }) => {
    if (query.includes('login(')) return session(engineer);
    if (query.includes('blastFurnaces')) return furnaces;
    if (query.includes('referenceDefaultSettings')) return { data: { referenceDefaultSettings: preset } };
    if (query.includes('calcVariants')) return variantPage(variables.isImport ? [] : [...current.values()], variables);
    if (query.includes('calcVariantById')) return { data: { calcVariantById: current.get(variables.id) } };
    if (query.includes('calculatePeriodPair')) {
      mutations.push(['calculate', variables.input]);
      if (firstCalculation) {
        firstCalculation = false;
        calcStarted.resolve();
        await calcResponse.promise;
      }
      return { data: { calculatePeriodPair: calculated(variables.input) } };
    }
    if (query.includes('updateCalcVariant')) {
      mutations.push(['save', variables]);
      if (!firstSave) {
        current.set(10, fullRecord(10, { revision: 3, variantName: 'Версия на сервере' }));
        return graphError('VERSION_CONFLICT', 'Уже изменено');
      }
      firstSave = false;
      saveStarted.resolve();
      await saveResponse.promise;
      const saved = fullRecord(10, { revision: 2, variantName: variables.input.variantName }, variables.input.snapshot, variables.input.calculation);
      current.set(10, saved);
      return { data: { updateCalcVariant: saved } };
    }
    throw new Error(`Unexpected operation ${query}`);
  });

  await signIn(page, engineer);
  const recent = page.getByRole('complementary');
  const tabs = page.getByRole('navigation', { name: 'Открытые варианты' });
  const rate = page.getByLabel('Производительность', { exact: true });
  const name = page.getByLabel('Название записи', { exact: true });
  await recent.getByRole('button', { name: /Вариант 10/ }).click();
  await expect(rate).toHaveValue('3500');
  await expect(page.getByLabel('Выход шлака')).toBeEmpty();
  await expect(page.getByLabel('Вынос пыли')).toHaveValue('0');
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await calcStarted.promise;
  await rate.fill('3501,125');
  await recent.getByRole('button', { name: /Вариант 11/ }).click();
  await expect(rate).toHaveValue('3500');
  calcResponse.resolve();
  await expect(page.getByRole('heading', { name: 'Вариант 11' })).toBeVisible();
  await tabs.getByRole('button', { name: /Вариант 10/, exact: false }).first().click();
  await expect(rate).toHaveValue('3501,125');
  await expect(page.getByText('Расчёт устарел')).toBeVisible();

  await page.getByLabel('Тип записи').selectOption('import');
  await page.getByRole('button', { name: 'Показать' }).click();
  await expect(recent.getByText('Доступных записей нет.')).toBeVisible();
  await expect(rate).toHaveValue('3501,125');

  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(page.getByText('Вязкость шлака при 1450 °C повышена, но находится в допустимом диапазоне.')).toBeVisible();
  await expect(page.getByText('Модель не проверяет фазовые границы шлака.')).toBeVisible();
  await expect(page.getByText('Техническое замечание')).toHaveCount(0);
  await page.getByRole('button', { name: 'Политермы' }).click();
  await expect(page.getByRole('img', { name: /Политерма вязкости/ })).toBeVisible();
  expect(Number(await page.getByLabel('Максимум, пуаз').inputValue())).toBeGreaterThan(120);

  await page.getByRole('button', { name: 'Исходные данные' }).click();
  await name.fill('Отправленное название');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await saveStarted.promise;
  await name.fill('Черновик после запроса');
  await rate.fill('не число');
  saveResponse.resolve();
  await expect(page.getByText('Отправленные изменения сохранены.', { exact: false })).toBeVisible();
  await expect(rate).toHaveValue('не число');
  await expect(rate).toHaveAttribute('aria-invalid', 'true');
  await rate.fill('3502');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.getByText('Введённые данные остались в этой вкладке.', { exact: false })).toBeVisible();
  expect(mutations[0][1].baseline.productivityTDay).toBe(3500);
  expect(mutations[1][1].baseline.productivityTDay).toBe(3501.125);
  expect(mutations[2][1]).toMatchObject({ id: 10, version: 1, input: { variantName: 'Отправленное название', calculation: { inputHash: 'test-input-hash' } } });
  expect(mutations[3][1]).toMatchObject({ id: 10, version: 2, input: { variantName: 'Черновик после запроса' } });
  expect(mutations[3][1].input.calculation).toBeUndefined();

  await page.getByRole('button', { name: 'Открыть актуальную версию отдельно' }).click();
  await expect(name).toHaveValue('Версия на сервере');
  await tabs.getByRole('button', { name: /^(Несохранённые изменения)?Черновик после запроса/ }).click();
  await expect(rate).toHaveValue('3502');
  await expect(name).toHaveValue('Черновик после запроса');
});

test('SlagMode opens legacy input, reads an imported original and edits its manual child independently', async ({ page }) => {
  const original = savedSnapshot();
  original.source = { kind: 'import', batchId: 'test-batch', period: '2025-05', fileName: 'test-month.xlsx' };
  original.coefficients = { coke: [], productivity: [] };
  original.limits = {};
  original.values = [
    { path: 'baseline.productivityTDay', origin: 'measured', value: 3500, reason: 'Скрытый адрес оригинала' },
    { path: 'sourceValues.test', origin: 'measured', value: 19, reason: 'Скрытое исходное значение' }
  ];
  const records = new Map([
    [20, fullRecord(20, { isImport: true, variantName: 'Импортный период' }, original)],
    [21, fullRecord(21, { variantName: 'Старая запись', ciTemperature: 1420, ciTiContent: 0 }, null)]
  ]);
  const copyRequests = [];

  await openExport(page, ({ query, variables }) => {
    if (query.includes('login(')) return session(engineer);
    if (query.includes('blastFurnaces')) return furnaces;
    if (query.includes('referenceDefaultSettings')) return { data: { referenceDefaultSettings: preset } };
    if (query.includes('calcVariants')) return variantPage([...records.values()], variables);
    if (query.includes('calcVariantById')) return { data: { calcVariantById: records.get(variables.id) } };
    if (query.includes('createManualBaseVariant')) {
      copyRequests.push(variables);
      const copy = structuredClone(original);
      copy.source = { ...copy.source, kind: 'manual', sourceVariantId: 20, sourceRevision: 1 };
      const child = fullRecord(22, { parentId: 20, variantName: variables.name }, copy);
      records.set(22, child);
      return { data: { createManualBaseVariant: child } };
    }
    if (query.includes('calculatePeriodPair')) {
      expect(variables.input.periodKind).toBe('BASE');
      expect(variables.input.limits).toEqual(preset.limits);
      return { data: { calculatePeriodPair: calculated(variables.input, 9) } };
    }
    throw new Error(`Unexpected operation ${query}`);
  });

  await signIn(page, engineer);
  const recent = page.getByRole('complementary');
  const tabs = page.getByRole('navigation', { name: 'Открытые варианты' });
  await recent.getByRole('button', { name: /Старая запись/ }).click();
  await expect(page.getByLabel('Температура чугуна', { exact: true })).toHaveValue('1420');
  await expect(page.getByLabel('Производительность', { exact: true })).toBeEmpty();
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Давление дутья — Заполните поле.');
  await expect(page.getByLabel('Давление дутья', { exact: true })).toHaveAttribute('aria-invalid', 'true');

  await recent.getByRole('button', { name: /Импортный период/ }).click();
  const rate = page.getByLabel('Производительность', { exact: true });
  await expect(rate).not.toBeEditable();
  await expect(page.getByRole('button', { name: 'Сохранить', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Удалить', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Применить эталонные настройки', exact: true }).filter({ visible: true }).click();
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(page.getByText('Вязкость шлака при 1450 °C выше верхней границы 8 пуаз.')).toBeVisible();

  await page.getByRole('button', { name: 'Создать ручную копию', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Название ручной копии').fill('Ручная копия');
  await dialog.getByRole('button', { name: 'Создать копию' }).click();
  await expect(page.getByRole('heading', { name: 'Ручная копия' })).toBeVisible();
  expect(copyRequests).toEqual([{ id: 20, version: 1, name: 'Ручная копия' }]);
  await expect(rate).toBeEditable();
  await expect(rate).toHaveValue('3500');
  await expect(page.getByText('Расчёт актуален')).toHaveCount(0);
  await rate.fill('3503');
  await page.getByRole('button', { name: 'Происхождение', exact: true }).click();
  await expect(page.getByText('Ручной ввод', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Скрытый адрес оригинала')).toHaveCount(0);
  await expect(page.getByText('Скрытое исходное значение')).toHaveCount(0);
  await expect(page.getByText('test-month.xlsx')).toHaveCount(0);

  await tabs.getByRole('button', { name: 'Импортный период', exact: true }).click();
  await page.getByRole('button', { name: 'Исходные данные' }).click();
  await expect(rate).toHaveValue('3500');
  await expect(rate).not.toBeEditable();
});

test('SlagMode sends a transient base calculation for an existing project and saves its original full input', async ({ page }) => {
  const original = savedSnapshot();
  original.periodKind = 'project';
  original.oreAmountMode = 'fraction';
  original.projectInputs = {
    dustKgPerTHm: 35, blast: {}, hotMetal: {}, coke: { ashComposition: {} },
    ironOreMaterials: [{ name: 'Проектный материал', amount: 1, rowId: 'project.ore', composition: {} }], fluxes: []
  };
  original.futureProjectExtension = { value: 123 };
  const saved = calculated(original);
  const variant = fullRecord(30, { variantName: 'Сохранённый проект' }, original, saved);
  let savedInput;

  await openExport(page, ({ query, variables }) => {
    if (query.includes('login(')) return session(administrator);
    if (query.includes('blastFurnaces')) return furnaces;
    if (query.includes('referenceDefaultSettings')) return { data: { referenceDefaultSettings: preset } };
    if (query.includes('calcVariants')) return variantPage([variant]);
    if (query.includes('calcVariantById')) return { data: { calcVariantById: variant } };
    if (query.includes('calculatePeriodPair')) {
      expect(variables.input).toMatchObject({ periodKind: 'BASE', oreAmountMode: 'KG_PER_T_HM', projectInputs: null });
      expect(variables.input.baseline.ironOreMaterials[0].amount).toBe(1000);
      return { data: { calculatePeriodPair: { ...calculated(variables.input), inputHash: 'transient-hash' } } };
    }
    if (query.includes('updateCalcVariant')) {
      savedInput = variables.input;
      return { data: { updateCalcVariant: fullRecord(30, { revision: 2, variantName: variables.input.variantName }, original, saved) } };
    }
    throw new Error(`Unexpected operation ${query}`);
  });
  await signIn(page, administrator);
  await page.getByRole('complementary').getByRole('button', { name: /Сохранённый проект/ }).click();
  await expect(page.getByLabel('Производительность', { exact: true })).not.toBeEditable();
  await expect(page.getByText('Проектный материал')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Создать проект' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(page.getByText('Расчёт выполнен.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Сохранить', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Исходные данные' }).click();
  await page.getByLabel('Название записи', { exact: true }).fill('Новое название проекта');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.getByText('Изменения сохранены.')).toBeVisible();
  expect(savedInput.snapshot).toMatchObject({ periodKind: 'PROJECT', oreAmountMode: 'FRACTION', projectInputs: {
    ironOreMaterials: [{ rowId: 'project.ore', amount: 1 }]
  } });
  expect(savedInput.calculation).toBeUndefined();
});

test('full variant tree opens its branches and revision modal keeps archive read-only', async ({ page }) => {
  const saved = savedSnapshot();
  const archived = {
    ...saved,
    baseline: { ...saved.baseline, productivityTDay: 3170.25 },
    source: { kind: 'manual', sourceVariantId: 2, batchId: 'private-source-batch' },
    values: [
      { path: 'baseline.productivityTDay', origin: 'userInput', value: 3170.25, reason: 'Ручной ввод' },
      { path: 'sourceValues.productivityTDay', origin: 'measured', value: 3099, reason: 'Шлак!E17' },
    ],
  };
  const entries = [fullRecord(1), fullRecord(2, { parentId: 1 }), fullRecord(3, { parentId: 1, revision: 3 }), fullRecord(4, { parentId: 3 })];
  const requests = [];
  await openExport(page, ({ query, variables }) => {
    if (query.includes('login(')) return session(engineer);
    if (query.includes('blastFurnaces')) return furnaces;
    if (query.includes('referenceDefaultSettings')) return { data: { referenceDefaultSettings: preset } };
    if (query.includes('calcVariants')) return variantPage(entries, variables);
    if (query.includes('calcVariantById')) {
      requests.push(variables.id);
      return { data: { calcVariantById: entries.find(row => row.variantId === variables.id) } };
    }
    if (query.includes('variantHistory')) {
      expect(variables.id).toBe(3);
      return { data: { variantHistory: [{
        variantId: 3, revision: 2, changedAt: '2025-06-01T00:00:00Z', operation: 'updated',
        metadataJson: JSON.stringify({ VariantName: 'Архивное имя', BfId: 0, CalcDate: '2025-05-01T00:00:00Z' }),
        snapshotJson: JSON.stringify(archived), componentsJson: '[]', calculation: calculated(archived, 6.5),
      }] } };
    }
    throw new Error(`Unexpected operation ${query}`);
  });
  await signIn(page, engineer);
  await page.getByRole('button', { name: 'Посмотреть всё (4)' }).click();
  const tree = page.getByRole('list', { name: 'Дерево вариантов' });
  await expect(tree.locator('strong')).toHaveText(['Вариант 1', 'Вариант 3', 'Вариант 4', 'Вариант 2']);
  await expect(tree.getByRole('button', { name: /^Вариант 4/ })).toContainText('Родитель 3');
  const indent = await tree.getByRole('listitem').evaluateAll(items =>
    items.map(item => parseFloat(getComputedStyle(item).paddingInlineStart)));
  expect(indent[1]).toBeGreaterThan(indent[0]);
  expect(indent[2]).toBeGreaterThan(indent[1]);
  expect(indent[3]).toBe(indent[1]);
  await tree.getByRole('button', { name: /^Вариант 3/ }).click();
  await expect(page.getByRole('heading', { name: 'Вариант 3', exact: true })).toBeVisible();
  const historyButton = page.getByRole('button', { name: 'История версий', exact: true });
  await historyButton.click();
  const history = page.getByRole('dialog', { name: 'История версий · Вариант 3' });
  await history.getByRole('button', { name: /^Версия 2/ }).click();
  await expect(history.getByRole('heading', { name: 'Архивное имя · версия 2' })).toBeVisible();
  await expect(history.getByRole('row', { name: /3170.25/ })).toBeVisible();
  await expect(history.getByRole('textbox')).toHaveCount(0);
  await history.getByRole('button', { name: 'Происхождение' }).click();
  await expect(history.getByRole('cell', { name: 'Ручной ввод', exact: true })).toBeVisible();
  await expect(history.getByText('Шлак!E17')).toHaveCount(0);
  await expect(history.getByRole('button', { name: 'Открыть исходный вариант' })).toHaveCount(0);
  await history.getByRole('button', { name: 'Сохранённый результат' }).click();
  await expect(history.getByRole('row', { name: /Вязкость при 1450 °C.*6,5/ })).toBeVisible();
  await history.getByRole('button', { name: 'К списку версий' }).click();
  await expect(history.getByRole('button', { name: /^Версия 2/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(history).toBeHidden();
  await expect(historyButton).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Вариант 3', exact: true })).toBeVisible();
  expect(requests).toEqual([3]);
});

test('export retains canonical saved strings, distinguishes drafts and offers base-only print', async ({ page }) => {
  const snapshot = { ...savedSnapshot(), extensionForRoundTrip: { known: false } };
  const canonical = JSON.stringify(snapshot, null, 4);
  const calculation = { ...calculated(snapshot), modelVersion: 'older-reference' };
  const saved = fullRecord(1, { snapshotJson: canonical }, snapshot, calculation);
  await openExport(page, ({ query, variables }) => {
    if (query.includes('login(')) return session(engineer);
    if (query.includes('blastFurnaces')) return furnaces;
    if (query.includes('referenceDefaultSettings')) return { data: { referenceDefaultSettings: preset } };
    if (query.includes('calcVariants')) return variantPage([saved], variables);
    if (query.includes('calcVariantById')) return { data: { calcVariantById: saved } };
    throw new Error(`Unexpected operation ${query}`);
  });
  const readDownload = async (button, name) => {
    const pending = page.waitForEvent('download');
    await button.click();
    const download = await pending;
    expect(download.suggestedFilename()).toBe(name);
    return readFile(await download.path());
  };

  await signIn(page, engineer);
  const empty = JSON.parse((await readDownload(page.getByRole('button', { name: 'JSON всех вкладок' }), 'набор-сценариев.json')).toString());
  expect(empty).toMatchObject({ format: 'aglom-scenario-set', version: 1, pairs: [] });
  await page.getByRole('complementary').getByRole('button', { name: /Вариант 1\b/ }).click();
  const savedChoice = page.getByRole('button', { name: 'Экспортировать сохранённые версии' });
  await page.getByRole('button', { name: 'JSON сценария', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('сохранённый результат рассчитан предыдущей версией модели');
  const savedJson = JSON.parse((await readDownload(savedChoice, 'сценарий.json')).toString());
  expect(savedJson.pairs[0]).toMatchObject({ state: 'saved', variant: { snapshotJson: canonical, calculation } });

  await page.getByRole('button', { name: 'CSV', exact: true }).click();
  const csv = await readDownload(savedChoice, 'сценарий.csv');
  expect(csv.toString()).toContain('"Ввод";"baseline.productivityTDay";"3500";"т/сут"');
  await page.getByRole('button', { name: 'XLSX', exact: true }).click();
  const xlsx = await readDownload(savedChoice, 'сценарий.xlsx');
  expect(xlsx.readUInt32LE(0)).toBe(0x04034b50);
  expect(xlsx.includes(Buffer.from('baseline.productivityTDay'))).toBe(true);

  await page.getByRole('button', { name: 'Печать', exact: true }).click();
  await savedChoice.click();
  const print = page.getByRole('dialog', { name: 'Отчёт для печати' });
  await expect(print.getByRole('row', { name: /baseline.productivityTDay/ })).toBeVisible();
  await expect(print.getByRole('columnheader', { name: 'Проект' })).toHaveCount(0);
  await print.getByRole('button', { name: 'Закрыть' }).click();

  await page.getByLabel('Производительность', { exact: false }).first().fill('3510,25');
  await page.getByRole('button', { name: 'JSON всех вкладок' }).click();
  const draft = JSON.parse((await readDownload(page.getByRole('button', { name: 'Экспортировать с черновиками без их результатов' }),
    'набор-сценариев.json')).toString());
  expect(draft.pairs[0]).toMatchObject({ state: 'unsaved-explicit', variant: { calculation: null } });
  expect(JSON.parse(draft.pairs[0].variant.snapshotJson).baseline.productivityTDay).toBe(3510.25);
  expect(JSON.parse(draft.pairs[0].variant.snapshotJson).extensionForRoundTrip).toEqual({ known: false });
});

test('scenario restore reconciles an uncertain reply before retrying and opens server IDs', async ({ page }) => {
  const saved = fullRecord(1);
  const restored = fullRecord(29, { variantName: 'Восстановленная база' });
  const document = { format: 'aglom-scenario-set', version: 1, pairs: [{ variant: { snapshotJson: saved.snapshotJson } }] };
  let posts = 0;
  await openExport(page, ({ query, variables }) => {
    if (query.includes('login(')) return session(engineer);
    if (query.includes('blastFurnaces')) return furnaces;
    if (query.includes('referenceDefaultSettings')) return { data: { referenceDefaultSettings: preset } };
    if (query.includes('calcVariants')) return variantPage(posts === 2 ? [saved, restored] : [saved], variables);
    if (query.includes('calcVariantById')) return { data: { calcVariantById: variables.id === 29 ? restored : saved } };
    throw new Error(`Unexpected operation ${query}`);
  });
  await page.route(`${origin}/api/scenarios/import`, async route => {
    expect(route.request().postDataJSON()).toEqual({ bfId: 0, document });
    expect(route.request().headers().authorization).toBe('Bearer test-access-12');
    posts++;
    if (posts === 1) return route.abort('failed');
    await route.fulfill({ json: { pairs: [{ baselineId: 29, projectId: null }] } });
  });
  await signIn(page, engineer);
  await page.getByRole('button', { name: 'Восстановить JSON' }).click();
  const dialog = page.getByRole('dialog', { name: 'Восстановить сценарии из JSON' });
  const file = dialog.getByLabel('JSON сценариев');
  await file.setInputFiles({ name: 'monthly.json', mimeType: 'application/json', buffer: Buffer.from('{"SchemaVersion":"aglocharge.monthly.v1"}') });
  await expect(dialog.getByRole('alert')).toContainText('Месячный отчёт импортируется отдельно.');
  await file.setInputFiles({ name: 'portable.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(document)) });
  await dialog.getByLabel('Печь для новых записей').selectOption('0');
  const restore = dialog.getByRole('button', { name: 'Восстановить', exact: true });
  await restore.click();
  await expect(dialog.getByRole('alert')).toContainText('Сервер не подтвердил восстановление.');
  await expect(restore).toBeDisabled();
  await dialog.getByRole('button', { name: 'К списку записей' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('complementary').getByRole('button', { name: /Вариант 1\b/ })).toBeVisible();
  await page.getByRole('button', { name: 'Вернуться к восстановлению' }).click();
  await expect(dialog.getByText(/portable.json.*сценариев 1/)).toBeVisible();
  await expect(restore).toBeDisabled();
  await dialog.getByRole('checkbox', { name: /Я проверил список/ }).check();
  await restore.click();
  await expect(dialog.getByRole('status')).toContainText('Восстановлено сценариев 1.');
  await expect(restore).toBeDisabled();
  await dialog.getByRole('button', { name: 'Открыть восстановленные записи' }).click();
  await expect(page.getByRole('heading', { name: 'Восстановленная база' })).toBeVisible();
  expect(posts).toBe(2);
});

test('SlagMode copies guide chemistry into the draft and deletes only the confirmed leaf', async ({ page }) => {
  const parent = fullRecord(40, { variantName: 'Родитель' });
  const leaf = fullRecord(41, { parentId: 40, variantName: 'Дочерний вариант' });
  parent.children = [leaf];
  const records = new Map([[40, parent], [41, leaf]]);
  const deleted = [];

  await openExport(page, ({ query, variables }) => {
    if (query.includes('login(')) return session(engineer);
    if (query.includes('blastFurnaces')) return furnaces;
    if (query.includes('referenceDefaultSettings')) return { data: { referenceDefaultSettings: preset } };
    if (query.includes('calcVariants')) return variantPage([...records.values()], variables);
    if (query.includes('calcVariantById')) return { data: { calcVariantById: records.get(variables.id) } };
    if (query.includes('componentGuides')) return { data: { componentGuides: [{
      componentId: 8, componentName: 'Агломерат из справочника', userId: engineer.userId,
      feContent: 56.25, siO2Content: 7.2, al2O3Content: 2, caOContent: 6, mgOContent: 0, sContent: 0.1, mnOContent: 0.2, tiO2Content: 0.3
    }] } };
    if (query.includes('deleteCalcVariant')) {
      deleted.push(variables);
      records.delete(variables.id);
      return { data: { deleteCalcVariant: true } };
    }
    throw new Error(`Unexpected operation ${query}`);
  });

  await signIn(page, engineer);
  const recent = page.getByRole('complementary');
  const tabs = page.getByRole('navigation', { name: 'Открытые варианты' });
  await recent.getByRole('button', { name: /Ручная запись Родитель/ }).click();
  await expect(page.getByRole('button', { name: 'Удалить', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Выбрать из справочника' }).click();
  await page.getByRole('dialog', { name: 'Железорудный материал из справочника' }).getByRole('combobox', { name: 'Материал' }).selectOption('8');
  await page.getByRole('dialog').getByRole('button', { name: 'Добавить материал' }).click();
  const material = page.getByRole('group', { name: 'Агломерат из справочника' });
  await expect(material.getByLabel('Fe', { exact: true })).toHaveValue('56.25');
  await expect(material.getByLabel('MgO', { exact: true })).toHaveValue('0');
  await expect(material.getByLabel('Расход', { exact: true })).toBeEmpty();
  await expect(material.getByLabel('FeO', { exact: true })).toBeEmpty();

  await recent.getByRole('button', { name: /Дочерний вариант/ }).click();
  await page.getByRole('button', { name: 'Удалить', exact: true }).click();
  const confirmation = page.getByRole('dialog');
  await expect(confirmation).toContainText('Дочерний вариант');
  await confirmation.getByRole('button', { name: 'Отмена' }).click();
  expect(deleted).toEqual([]);
  await page.getByRole('button', { name: 'Удалить', exact: true }).click();
  await confirmation.getByRole('button', { name: 'Удалить запись' }).click();
  await expect(page.getByRole('button', { name: 'Посмотреть всё (1)' })).toBeVisible();
  expect(deleted).toEqual([{ id: 41, version: 1 }]);
  await expect(tabs.getByRole('button', { name: /Дочерний вариант/ })).toHaveCount(0);
  await expect(material.getByLabel('Fe', { exact: true })).toHaveValue('56.25');
  await expect(page.getByRole('button', { name: 'Удалить', exact: true })).toBeEnabled();
});
