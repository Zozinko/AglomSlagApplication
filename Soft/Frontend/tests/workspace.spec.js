import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const origin = 'http://aglom.test';
const exportDirectory = new URL('../out/', import.meta.url);
const engineer = { userId: 12, userName: 'Инженер стенда', userEmail: 'engineer@example.test', admin: false };
const administrator = { userId: 7, userName: null, userEmail: 'admin@example.test', admin: true };
const testPassword = 'synthetic-test-input';
const furnaces = { data: { blastFurnaces: [{ bfId: 0, bfName: 'Тестовая печь' }] } };
const sessionKey = 'aglomslag.session';

function session(user, accessToken = `test-access-${user.userId}`, refreshToken = `test-refresh-${user.userId}`) {
  return { data: { login: {
    accessToken,
    accessExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    refreshToken,
    refreshExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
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

async function savedSession(page) {
  return page.evaluate(key => JSON.parse(window.sessionStorage.getItem(key)), sessionKey);
}

async function setSavedAccessDeadline(page, deadline) {
  await page.evaluate(({ key, deadline }) => {
    const saved = JSON.parse(window.sessionStorage.getItem(key));
    window.sessionStorage.setItem(key, JSON.stringify({ ...saved, accessExpiresAt: deadline }));
  }, { key: sessionKey, deadline });
}

test('login shows pending and handles GraphQL errors, then displays the real identity', async ({ page, context }) => {
  const rejectLogin = deferred();
  const credentials = session(engineer);

  await openExport(page, async ({ query, variables, auth }) => {
    if (query.includes('login(')) {
      expect(auth).toBeUndefined();
      expect(variables.input.email).toBe(engineer.userEmail);
      if (variables.input.password === 'incorrect') {
        await rejectLogin.promise;
        return graphError('INVALID_CREDENTIALS', 'Неверные учётные данные или сессия.');
      }
      expect(variables.input.password).toBe(testPassword);
      return credentials;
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
  expect(await savedSession(page)).toEqual(credentials.data.login);
});

test('same-tab reload keeps the account and section, rotates expired access once and respects logout', async ({ page, context }) => {
  const now = Date.now();
  await page.clock.setFixedTime(now);
  const initial = session(engineer);
  const rotated = session(engineer, 'rotated-access', 'rotated-refresh');
  const rotationStarted = deferred(), allowRotation = deferred();
  const logoutStarted = deferred(), allowLogout = deferred();
  const loginInputs = [], agloTokens = [];

  await openExport(page, async ({ query, variables, auth }) => {
    if (query.includes('login(')) {
      loginInputs.push(variables.input);
      expect(auth).toBeUndefined();
      if (!variables.input.refreshToken) return initial;
      rotationStarted.resolve();
      await allowRotation.promise;
      return rotated;
    }
    if (query.includes('aglomCalculations')) {
      agloTokens.push(auth);
      return { data: { aglomCalculations: { items: [], totalCount: 0 } } };
    }
    if (query.includes('logout')) {
      expect(auth).toBe('Bearer rotated-access');
      logoutStarted.resolve();
      await allowLogout.promise;
      return { data: { logout: true } };
    }
    if (query.includes('blastFurnaces')) return furnaces;
    if (query.includes('calcVariants')) return variantPage([]);
    throw new Error(`Unexpected operation ${query}`);
  });

  await signIn(page, engineer);
  const banner = page.getByRole('banner');
  const agloLink = page.getByRole('link', { name: 'Расчёт аглошихты', exact: true });
  const agloHistory = page.getByRole('complementary', { name: 'Последние расчёты' })
    .getByRole('button', { name: 'Посмотреть всё (0)', exact: true });
  await agloLink.click();
  await expect(agloHistory).toBeVisible();
  await expect(page).toHaveURL(`${origin}/?section=aglo`);

  await setSavedAccessDeadline(page, new Date(now + 5000).toISOString());
  await page.reload();
  await expect(banner).toContainText('Инженер стенда · ID 12 · Инженер');
  await expect(agloLink).toHaveAttribute('aria-current', 'page');
  await expect(agloHistory).toBeVisible();
  await expect(page).toHaveURL(`${origin}/?section=aglo`);
  expect(loginInputs).toEqual([{ email: engineer.userEmail, password: testPassword }]);
  expect(agloTokens).toEqual(Array(2).fill(`Bearer ${initial.data.login.accessToken}`));

  await setSavedAccessDeadline(page, new Date(now - 1000).toISOString());
  await page.reload();
  await rotationStarted.promise;
  await expect(page.getByText('Восстанавливаем сессию…')).toBeVisible();
  await expect(page.locator('form')).toBeHidden();
  await expect(agloLink).toHaveCount(0);
  expect(agloTokens).toHaveLength(2);
  expect(loginInputs[1]).toEqual({ refreshToken: initial.data.login.refreshToken });
  allowRotation.resolve();
  await expect(agloHistory).toBeVisible();
  await expect(banner).toContainText('Инженер стенда · ID 12 · Инженер');
  expect(await savedSession(page)).toEqual(rotated.data.login);

  await page.reload();
  await expect(agloHistory).toBeVisible();
  expect(agloTokens.slice(2)).toEqual(['Bearer rotated-access', 'Bearer rotated-access']);
  expect(loginInputs).toHaveLength(2);

  const anotherTab = await context.newPage();
  await openExport(anotherTab, () => { throw new Error('A clean tab made an authenticated request'); });
  await expect(anotherTab.getByRole('button', { name: 'Войти', exact: true })).toBeEnabled();
  expect(await savedSession(anotherTab)).toBeNull();
  await anotherTab.close();

  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  await logoutStarted.promise;
  expect(await savedSession(page)).toBeNull();
  allowLogout.resolve();
  const signInButton = page.getByRole('button', { name: 'Войти', exact: true });
  await expect(signInButton).toBeEnabled();
  await page.reload();
  await expect(signInButton).toBeEnabled();
  await expect(agloHistory).toHaveCount(0);
  expect(await savedSession(page)).toBeNull();
  expect(loginInputs).toHaveLength(2);
});

for (const reason of ['malformed', 'expired', 'revoked']) {
  test(`startup clears ${reason} session data and offers sign-in`, async ({ page }) => {
    const saved = session(engineer).data.login;
    saved.accessExpiresAt = '2000-01-01T00:00:00Z';
    if (reason === 'expired') saved.refreshExpiresAt = '2000-01-02T00:00:00Z';
    await page.addInitScript(({ key, raw }) => window.sessionStorage.setItem(key, raw), {
      key: sessionKey,
      raw: reason === 'malformed' ? '{broken' : JSON.stringify(saved)
    });
    const inputs = [];
    await openExport(page, ({ query, variables, auth }) => {
      expect(query).toContain('login(');
      expect(auth).toBeUndefined();
      inputs.push(variables.input);
      return graphError('INVALID_CREDENTIALS', 'Неверные учётные данные или сессия.');
    });

    await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeEnabled();
    await expect(page.getByRole('navigation', { name: 'Разделы приложения' })).toHaveCount(0);
    if (reason !== 'malformed') {
      await expect(page.getByRole('main').getByRole('alert')).toHaveText('Сессия завершилась. Войдите снова.');
    }
    expect(await savedSession(page)).toBeNull();
    expect(inputs).toEqual(reason === 'revoked' ? [{ refreshToken: saved.refreshToken }] : []);
  });
}

test('blocked session storage leaves sign-in usable and a reload starts signed out', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sessionStorage', {
      get() { throw new DOMException('Storage disabled', 'SecurityError'); }
    });
  });
  await openExport(page, ({ query, auth }) => {
    if (query.includes('login(')) return session(engineer);
    expect(auth).toBe(`Bearer test-access-${engineer.userId}`);
    if (query.includes('blastFurnaces')) return furnaces;
    if (query.includes('calcVariants')) return variantPage([]);
    throw new Error(`Unexpected operation ${query}`);
  });

  await signIn(page, engineer);
  await expect(page.getByRole('banner')).toContainText('Инженер стенда · ID 12 · Инженер');
  await expect(page.getByRole('button', { name: 'Посмотреть всё (0)', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeEnabled();
  await expect(page.getByRole('navigation', { name: 'Разделы приложения' })).toHaveCount(0);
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
  expect(await savedSession(page)).toBeNull();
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

test('SlagMode keeps branch controls independent from record selection on a narrow screen', async ({ page }) => {
  const rows = [fullRecord(70), fullRecord(71, { parentId: 70 }), fullRecord(72, { parentId: 70 }),
    fullRecord(73, { parentId: 71 }), fullRecord(74, { parentId: 72 }), fullRecord(80)];
  const openedIds = [];
  await page.setViewportSize({ width: 360, height: 800 });
  await openExport(page, ({ query, variables }) => {
    if (query.includes('login(')) return session(engineer);
    if (query.includes('blastFurnaces')) return furnaces;
    if (query.includes('calcVariants')) return variantPage(rows, variables);
    if (query.includes('referenceDefaultSettings')) return { data: { referenceDefaultSettings: preset } };
    if (query.includes('calcVariantById')) {
      openedIds.push(variables.id);
      return { data: { calcVariantById: rows.find(item => item.variantId === variables.id) } };
    }
    throw new Error(`Unexpected operation ${query}`);
  });
  await signIn(page, engineer);
  const history = page.getByRole('button', { name: 'Посмотреть всё (6)' });
  await history.click();
  const dialog = page.getByRole('dialog', { name: 'Все сохранённые записи' });
  const tree = dialog.getByRole('list', { name: 'Дерево вариантов' });
  const rowButton = id => tree.getByRole('button', { name: new RegExp(`^Вариант ${id} `) });
  const toggle = id => tree.getByRole('button', { name: `Ветвь «Вариант ${id}», № ${id}`, exact: true });
  const [root, first, second, nested, separate] = await Promise.all([70, 71, 72, 73, 80].map(id => rowButton(id).boundingBox()));
  expect(first.x).toBeGreaterThan(root.x);
  expect(second.x).toBe(first.x);
  expect(nested.x).toBeGreaterThan(first.x);
  expect(separate.x).toBe(root.x);
  expect((await dialog.boundingBox()).width).toBe(360);
  expect(await dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
  const lines = await Promise.all([71, 72].map(id => rowButton(id).locator('xpath=ancestor::li[1]').evaluate(node => {
    const vertical = getComputedStyle(node, '::before');
    const horizontal = getComputedStyle(node, '::after');
    return { verticalStroke: vertical.borderInlineStartStyle, horizontalStroke: horizontal.borderBlockStartStyle,
      verticalLength: Number.parseFloat(vertical.height), last: node.matches(':last-child') };
  })));
  expect(lines.map(line => [line.verticalStroke, line.horizontalStroke])).toEqual([['solid', 'solid'], ['solid', 'solid']]);
  expect(lines.find(line => !line.last).verticalLength).toBeGreaterThan(lines.find(line => line.last).verticalLength);

  await toggle(71).press('Space');
  await expect(toggle(71)).toHaveAttribute('aria-expanded', 'false');
  await expect(rowButton(73)).toBeHidden();
  await expect(rowButton(74)).toBeVisible();
  await expect(rowButton(80)).toBeVisible();
  await toggle(70).press('Enter');
  await expect(rowButton(71)).toBeHidden();
  await expect(rowButton(74)).toBeHidden();
  await expect(rowButton(80)).toBeVisible();
  await toggle(70).press('Space');
  await expect(rowButton(73)).toBeHidden();
  await expect(rowButton(74)).toBeVisible();
  expect(openedIds).toEqual([]);
  await rowButton(74).press('Enter');
  await expect(dialog).toBeHidden();
  await expect(history).toBeFocused();
  await expect(page.getByRole('navigation', { name: 'Открытые варианты' })
    .getByRole('button', { name: 'Вариант 74', exact: true })).toBeVisible();
  expect(openedIds).toEqual([74]);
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

test('SlagMode creates edited copies only on save and branches from the immediate manual child', async ({ page }) => {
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
  const calculations = [];
  const updates = [];

  await openExport(page, ({ query, variables }) => {
    if (query.includes('login(')) return session(engineer);
    if (query.includes('blastFurnaces')) return furnaces;
    if (query.includes('referenceDefaultSettings')) return { data: { referenceDefaultSettings: preset } };
    if (query.includes('calcVariants')) return variantPage([...records.values()], variables);
    if (query.includes('calcVariantById')) return { data: { calcVariantById: records.get(variables.id) } };
    if (query.includes('createManualBaseVariant')) {
      copyRequests.push(variables);
      const parent = records.get(variables.id);
      const copy = { ...variables.snapshot, source: { ...JSON.parse(parent.snapshotJson).source,
        kind: 'manual', sourceVariantId: parent.variantId, sourceRevision: parent.revision } };
      const child = fullRecord(21 + copyRequests.length, { parentId: parent.variantId, variantName: variables.name }, copy);
      records.set(child.variantId, child);
      return { data: { createManualBaseVariant: child } };
    }
    if (query.includes('updateCalcVariant')) { updates.push(variables); throw new Error('Creating a copy must be one mutation.'); }
    if (query.includes('calculatePeriodPair')) {
      calculations.push(variables.input);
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
  const save = page.getByRole('button', { name: 'Сохранить', exact: true });
  const copy = page.getByRole('button', { name: 'Редактировать копию', exact: true });
  await expect(rate).not.toBeEditable();
  await expect(save).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Удалить', exact: true })).toBeDisabled();
  await expect(page.getByText('Коэффициенты и диагностические границы', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(page.getByText('Вязкость шлака при 1450 °C выше верхней границы 8 пуаз.')).toBeVisible();

  await copy.click();
  await expect(page.getByRole('heading', { name: 'Импортный период · копия', exact: true })).toBeVisible();
  await expect(save).toBeDisabled();
  await expect(rate).toBeEditable();
  await expect(rate).toHaveValue('3500');
  await rate.fill('3520');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Отменить черновик' }).click();
  await expect(page.getByRole('heading', { name: 'Импортный период', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Посмотреть всё (2)' })).toBeVisible();
  expect(copyRequests).toEqual([]);

  await copy.click();
  await page.getByLabel('Название записи', { exact: true }).fill('Ручная копия');
  await rate.fill('3503');
  await page.getByRole('button', { name: 'Происхождение', exact: true }).click();
  await expect(page.getByText('Ручной ввод', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Скрытый адрес оригинала')).toHaveCount(0);
  await expect(page.getByText('Скрытое исходное значение')).toHaveCount(0);
  await expect(page.getByText('test-month.xlsx')).toHaveCount(0);
  await page.getByRole('button', { name: 'Рассчитать', exact: true }).click();
  await expect(page.getByText('Расчёт актуален', { exact: true })).toBeVisible();
  expect(copyRequests).toEqual([]);
  await save.click();
  await expect(page.getByRole('button', { name: 'Посмотреть всё (3)' })).toBeVisible();
  await expect(page.getByText('Расчёт устарел', { exact: true })).toBeVisible();
  await expect(save).toBeDisabled();
  expect(copyRequests).toHaveLength(1);
  expect(copyRequests[0]).toMatchObject({ id: 20, version: 1, name: 'Ручная копия', snapshot: {
    periodKind: 'BASE', baseline: { productivityTDay: 3503 }, coefficients: calculations[1].coefficients, limits: calculations[1].limits
  }, calculation: { inputHash: 'test-input-hash' } });

  await page.getByRole('button', { name: 'Исходные данные', exact: true }).click();
  await rate.fill('3509');
  await copy.click();
  await expect(rate).toHaveValue('3503');
  await rate.fill('3522');
  await save.click();
  await expect(page.getByRole('button', { name: 'Посмотреть всё (4)' })).toBeVisible();
  expect(copyRequests[1]).toMatchObject({ id: 22, version: 1, snapshot: { baseline: { productivityTDay: 3522 } } });
  expect(updates).toEqual([]);
  expect(JSON.parse(records.get(22).snapshotJson).baseline.productivityTDay).toBe(3503);

  await tabs.getByRole('button', { name: 'Импортный период', exact: true }).click();
  await page.getByRole('button', { name: 'Исходные данные' }).click();
  await expect(rate).toHaveValue('3500');
  await expect(rate).not.toBeEditable();
});

test('SlagMode retries the reference lookup and fills only missing settings in calculation and save', async ({ page }) => {
  const golden = JSON.parse(await readFile(new URL('../../../tests/fixtures/ref05/reference-golden.json', import.meta.url), 'utf8'));
  const historical = golden.cases[0].coefficients;
  const complete = savedSnapshot();
  complete.coefficients = {
    version: 'historical-control',
    coke: Object.entries(historical.Coke).map(([key, value]) => ({ key, value })),
    productivity: Object.entries(historical.Productivity).map(([key, value]) => ({ key, value }))
  };
  const partial = savedSnapshot();
  partial.coefficients = { version: 'older-settings', coke: [{ key: 'naturalgasreplacement', value: 0, archivedSetting: 17 }],
    productivity: [{ key: 'HotBlast', value: null }] };
  partial.limits = { minViscosity1450: 0, maxViscosity1450: 12, dustFeOPct: null, archivedLimit: 8 };
  partial.futureSnapshot = { preserved: true };
  const reference = { ...preset, coefficients: { version: 'reference-default-v1',
    coke: [{ key: 'NaturalGasReplacement', value: 0.7 }, { key: 'Quartzite', value: 0 }],
    productivity: [{ key: 'HotBlast', value: 0.028 }] } };
  const records = new Map([[24, fullRecord(24, { variantName: 'Полный старый снимок' }, complete)],
    [25, fullRecord(25, { variantName: 'Неполные старые настройки' }, partial)]]);
  let presetAttempts = 0;
  const calculations = [];
  const updates = [];
  await openExport(page, ({ query, variables }) => {
    if (query.includes('login(')) return session(engineer);
    if (query.includes('blastFurnaces')) return furnaces;
    if (query.includes('calcVariants')) return variantPage([...records.values()], variables);
    if (query.includes('calcVariantById')) return { data: { calcVariantById: records.get(variables.id) } };
    if (query.includes('referenceDefaultSettings')) {
      return ++presetAttempts === 1 ? graphError('VALIDATION_FAILED', 'Тестовый отказ эталона') : { data: { referenceDefaultSettings: reference } };
    }
    if (query.includes('calculatePeriodPair')) {
      calculations.push(variables.input);
      return { data: { calculatePeriodPair: calculated(variables.input, 13) } };
    }
    if (query.includes('updateCalcVariant')) {
      updates.push(variables);
      const saved = fullRecord(variables.id, { variantName: variables.input.variantName, revision: 2 },
        variables.input.snapshot, variables.input.calculation);
      records.set(variables.id, saved);
      return { data: { updateCalcVariant: saved } };
    }
    throw new Error(`Unexpected operation ${query}`);
  });
  await signIn(page, engineer);
  const recent = page.getByRole('complementary');
  const calculate = page.getByRole('button', { name: 'Рассчитать', exact: true });
  const save = page.getByRole('button', { name: 'Сохранить', exact: true });
  await recent.getByRole('button', { name: /Полный старый снимок/ }).click();
  await expect(page.getByText(/Не удалось загрузить эталонные настройки/)).toBeVisible();
  await expect(calculate).toBeEnabled();
  await calculate.click();
  await expect(page.getByText('Расчёт выполнен.')).toBeVisible();
  expect(calculations[0].coefficients).toEqual(complete.coefficients);
  await save.click();
  await expect(page.getByText('Изменения сохранены.')).toBeVisible();
  expect(updates[0]).toMatchObject({ id: 24, version: 1, input: { calculation: { inputHash: 'test-input-hash' } } });

  await recent.getByRole('button', { name: /Неполные старые настройки/ }).click();
  await expect(calculate).toBeDisabled();
  await expect(save).toBeDisabled();
  await page.getByRole('button', { name: 'Загрузить настройки снова' }).click();
  await expect(calculate).toBeEnabled();
  await expect(save).toBeDisabled();
  expect(updates).toHaveLength(1);
  expect(presetAttempts).toBe(2);
  await calculate.click();
  await expect(page.getByText('Вязкость шлака при 1450 °C выше верхней границы 12 пуаз.')).toBeVisible();
  const effective = calculations[1];
  expect(effective.coefficients).toEqual({ version: 'older-settings',
    coke: [{ key: 'naturalgasreplacement', value: 0 }, { key: 'Quartzite', value: 0 }], productivity: [{ key: 'HotBlast', value: 0.028 }] });
  expect(effective.limits).toEqual({ ...preset.limits, minViscosity1450: 0, maxViscosity1450: 12 });
  await page.getByRole('button', { name: 'JSON сценария', exact: true }).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Экспортировать с черновиками без их результатов' }).click();
  const exported = JSON.parse(await readFile(await (await pending).path(), 'utf8'));
  const draft = JSON.parse(exported.pairs[0].variant.snapshotJson);
  expect(draft).toMatchObject({ futureSnapshot: { preserved: true }, limits: { minViscosity1450: 0, archivedLimit: 8 } });
  expect(draft.coefficients.coke[0]).toMatchObject({ value: 0, archivedSetting: 17 });
  await save.click();
  await expect(page.getByText('Изменения сохранены.')).toBeVisible();
  expect(updates[1]).toMatchObject({ id: 25, version: 1, input: { snapshot: { coefficients: effective.coefficients, limits: effective.limits } } });
  await page.getByRole('button', { name: 'Закрыть вкладку «Неполные старые настройки»', exact: true }).click();
  await recent.getByRole('button', { name: /Неполные старые настройки/ }).click();
  await expect(save).toBeDisabled();
  expect(updates).toHaveLength(2);
  await calculate.click();
  await expect(page.getByText('Расчёт выполнен.')).toBeVisible();
  expect(calculations[2].coefficients).toEqual(effective.coefficients);
  expect(calculations[2].limits).toEqual(effective.limits);
});

test('SlagMode preserves a conflicting copy and requires reconciliation after an unreadable first save', async ({ page }) => {
  const records = new Map([[27, fullRecord(27, { variantName: 'Источник копии' })]]);
  const requests = [];
  await openExport(page, ({ query, variables }) => {
    if (query.includes('login(')) return session(engineer);
    if (query.includes('blastFurnaces')) return furnaces;
    if (query.includes('referenceDefaultSettings')) return { data: { referenceDefaultSettings: preset } };
    if (query.includes('calcVariants')) return variantPage([...records.values()], variables);
    if (query.includes('calcVariantById')) return { data: { calcVariantById: records.get(variables.id) } };
    if (query.includes('createManualBaseVariant')) {
      requests.push(variables);
      if (variables.version === 1) {
        records.set(27, fullRecord(27, { variantName: 'Актуальный источник', revision: 2 }));
        return graphError('VERSION_CONFLICT', 'Источник изменён');
      }
      const child = fullRecord(28, { variantName: variables.name, parentId: 27 }, variables.snapshot);
      records.set(28, child);
      return { data: { createManualBaseVariant: { ...child, snapshotJson: 'not a JSON snapshot' } } };
    }
    throw new Error(`Unexpected operation ${query}`);
  });
  await signIn(page, engineer);
  const recent = page.getByRole('complementary');
  const tabs = page.getByRole('navigation', { name: 'Открытые варианты' });
  const copy = page.getByRole('button', { name: 'Редактировать копию' });
  const save = page.getByRole('button', { name: 'Сохранить', exact: true });
  const rate = page.getByLabel('Производительность', { exact: true });
  await recent.getByRole('button', { name: /Источник копии/ }).click();
  await copy.click();
  await rate.fill('3507');
  await save.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Исходная запись изменилась' })).toBeVisible();
  await expect(rate).toHaveValue('3507');
  await expect(save).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Посмотреть всё (1)' })).toBeVisible();
  await page.getByRole('button', { name: 'Открыть актуальную версию отдельно' }).click();
  await expect(page.getByRole('heading', { name: 'Актуальный источник', exact: true })).toBeVisible();
  await expect(rate).toHaveValue('3500');
  await copy.click();
  await page.getByLabel('Название записи', { exact: true }).fill('Подтверждение потеряно');
  await rate.fill('3517');
  await save.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Сервер не подтвердил сохранение' })).toBeVisible();
  await expect(save).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Записи нет, разрешить повторное сохранение' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Посмотреть всё (2)' })).toBeVisible();
  expect(requests.map(request => [request.id, request.version])).toEqual([[27, 1], [27, 2]]);
  await recent.getByRole('button', { name: /Подтверждение потеряно/ }).click();
  await expect(rate).toHaveValue('3517');
  await expect(save).toBeDisabled();
  await tabs.getByRole('button', { name: /^(?:Несохранённые изменения)?\s*Источник копии · копия$/ }).click();
  await expect(rate).toHaveValue('3507');
  expect(requests).toHaveLength(2);
});

test('SlagMode validates a new empty root and turns its first late save into an ordinary saved tab', async ({ page }) => {
  const records = new Map();
  const creationStarted = deferred();
  const creationResponse = deferred();
  const mutations = [];
  const guide = { componentId: 9, componentName: 'Тестовый агломерат', userId: engineer.userId,
    feContent: 56.25, feOContent: null, siO2Content: 7.2, al2O3Content: 2, caOContent: 6, mgOContent: 0, sContent: 0.1, mnOContent: 0.2 };
  await openExport(page, async ({ query, variables }) => {
    if (query.includes('login(')) return session(engineer);
    if (query.includes('blastFurnaces')) return furnaces;
    if (query.includes('componentGuides')) return { data: { componentGuides: [guide] } };
    if (query.includes('referenceDefaultSettings')) return { data: { referenceDefaultSettings: preset } };
    if (query.includes('calcVariants')) return variantPage([...records.values()], variables);
    if (query.includes('calcVariantById')) return { data: { calcVariantById: records.get(variables.id) } };
    if (query.includes('calculatePeriodPair')) {
      mutations.push(['calculate', variables]);
      return { data: { calculatePeriodPair: calculated(variables.input) } };
    }
    if (query.includes('addCalcVariant')) {
      mutations.push(['add', variables]);
      creationStarted.resolve();
      await creationResponse.promise;
      const { bfId, calcDate, variantName, snapshot, calculation } = variables.input;
      const saved = fullRecord(61, { bfId, calcDate, variantName }, snapshot, calculation);
      records.set(61, saved);
      return { data: { addCalcVariant: saved } };
    }
    if (query.includes('updateCalcVariant')) {
      mutations.push(['update', variables]);
      const { bfId, calcDate, variantName, snapshot } = variables.input;
      const saved = fullRecord(61, { bfId, calcDate, variantName, revision: 2 }, snapshot);
      records.set(61, saved);
      return { data: { updateCalcVariant: saved } };
    }
    throw new Error(`Unexpected operation ${query}`);
  });
  await signIn(page, engineer);
  const newVariant = page.getByRole('button', { name: 'Создать вариант', exact: true });
  const recent = page.getByRole('complementary');
  const panel = page.locator('.slag-panel');
  const name = panel.getByLabel('Название записи', { exact: true });
  const rate = panel.getByLabel('Производительность', { exact: true });
  const date = panel.getByLabel('Дата расчёта, UTC', { exact: true });
  const furnace = panel.getByLabel('Доменная печь', { exact: true });
  const save = panel.getByRole('button', { name: 'Сохранить', exact: true });
  const calculate = panel.getByRole('button', { name: 'Рассчитать', exact: true });
  await newVariant.click();
  await name.fill('Отменённый вариант');
  page.once('dialog', dialog => dialog.accept());
  await panel.getByRole('button', { name: 'Отменить черновик' }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Посмотреть всё (0)' })).toBeVisible();
  expect(mutations).toEqual([]);

  await newVariant.click();
  await expect(name).toBeEmpty();
  await expect(rate).toBeEmpty();
  await expect(date).toBeEmpty();
  await expect(furnace).toHaveValue('');
  await expect(panel.getByText('Материалы не заданы.').first()).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Создать проект' })).toHaveCount(0);
  await save.click();
  await expect(panel.getByRole('alert')).toContainText('Выберите доменную печь.');
  await expect(date).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await calculate.click();
  await expect(rate).toHaveAttribute('aria-invalid', 'true');
  expect(mutations).toEqual([]);

  await name.fill('Новый шлаковый вариант');
  await furnace.selectOption('0');
  await date.fill('2026-11-20');
  const fields = {
    productivityTDay: 3600, dustKgPerTHm: 0, hotMetalTemperatureC: 1460,
    'blast.pressureAti': 2.5, 'blast.humidityGm3': 10, 'blast.oxygenPct': 24, 'blast.naturalGasM3PerTHm': 100,
    'hotMetal.si': 0.5, 'hotMetal.s': 0.1, 'hotMetal.mn': 0.5, 'hotMetal.c': 4.5, 'hotMetal.p': 0, 'hotMetal.ti': 0,
    'slag.caO': 42, 'slag.siO2': 34, 'slag.al2O3': 14, 'slag.mgO': 9, 'slag.s': 0, 'slag.tiO2': 1,
    'coke.rateKgPerTHm': 400, 'coke.ashPct': 0, 'coke.sulfurPct': 0.5, 'coke.volatilesPct': 1
  };
  for (const [key, value] of Object.entries(fields)) await panel.locator(`input[name="baseline.${key}"]`).fill(String(value));
  await panel.getByRole('button', { name: 'Выбрать из справочника' }).click();
  const picker = page.getByRole('dialog', { name: 'Железорудный материал из справочника' });
  await picker.getByRole('radio', { name: /Тестовый агломерат/ }).check();
  await picker.getByRole('button', { name: 'Добавить материал' }).click();
  const material = panel.getByRole('group', { name: guide.componentName });
  await expect(material.getByLabel('MgO', { exact: true })).toHaveValue('0');
  await expect(material.getByLabel('FeO', { exact: true })).toHaveValue('0');
  await expect(material.getByLabel('TiO₂', { exact: true })).toHaveValue('0');
  await material.getByLabel('Расход', { exact: true }).fill('1000');
  await calculate.click();
  await expect(panel.getByText('Расчёт выполнен.')).toBeVisible();
  expect(mutations.map(([operation]) => operation)).toEqual(['calculate']);
  const { baseline, values } = mutations[0][1].input;
  const [selected] = baseline.ironOreMaterials;
  expect(selected.composition).toEqual({ fe: 56.25, feO: 0, siO2: 7.2, al2O3: 2, caO: 6, mgO: 0, s: 0.1, mnO: 0.2, tiO2: 0 });
  expect(selected).not.toHaveProperty('moisturePct');
  expect(selected).not.toHaveProperty('reducibility');
  const provenance = field => values.find(value => value.path === `baseline.ironOreMaterials[${selected.rowId}].composition.${field}`);
  for (const field of ['feO', 'tiO2']) expect(provenance(field)).toMatchObject({
    origin: 'ASSUMED', value: 0, reason: expect.stringContaining('показатель отсутствует'),
  });
  expect(provenance('mgO')).toMatchObject({ origin: 'USER_INPUT', value: 0 });
  await panel.getByRole('button', { name: 'Исходные данные' }).click();
  await save.click();
  await creationStarted.promise;
  await expect(furnace).toBeDisabled();
  await expect(date).toBeDisabled();
  await expect(save).toBeDisabled();
  await rate.fill('3601,25');
  await expect(page.getByRole('button', { name: 'Посмотреть всё (0)' })).toBeVisible();
  creationResponse.resolve();
  await expect(panel.getByText(/Отправленные изменения сохранены/)).toBeVisible();
  await expect(rate).toHaveValue('3601,25');
  await expect(panel.getByText('Расчёт устарел', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Посмотреть всё (1)' })).toBeVisible();
  const [, sent] = mutations[1];
  expect(sent.input).toMatchObject({ bfId: 0, calcDate: '2026-11-20T00:00:00.000Z', variantName: 'Новый шлаковый вариант',
    isImport: false, snapshot: { periodKind: 'BASE', baseline: { productivityTDay: 3600,
      ironOreMaterials: [{ componentGuideId: 9, amount: 1000, composition: { mgO: 0, feO: 0, tiO2: 0 } }] },
      coefficients: mutations[0][1].input.coefficients, limits: mutations[0][1].input.limits },
    calculation: { inputHash: 'test-input-hash' } });
  expect(records.get(61).parentId).toBeNull();
  await save.click();
  await expect(panel.getByText('Изменения сохранены.')).toBeVisible();
  expect(mutations.map(([operation]) => operation)).toEqual(['calculate', 'add', 'update']);
  expect(mutations[2][1]).toMatchObject({ id: 61, version: 1, input: { snapshot: { baseline: { productivityTDay: 3601.25 } } } });
  expect(mutations[2][1].input.calculation).toBeUndefined();
  await page.getByRole('button', { name: 'Закрыть вкладку «Новый шлаковый вариант»', exact: true }).click();
  await recent.getByRole('button', { name: /Новый шлаковый вариант/ }).click();
  await expect(rate).toHaveValue('3601.25');
  await expect(save).toBeDisabled();
  expect(mutations).toHaveLength(3);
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
  const indent = await tree.getByRole('button', { name: /^Вариант \d+ / }).evaluateAll(records =>
    records.map(record => record.getBoundingClientRect().left));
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
  const original = savedSnapshot();
  const [existingMaterial] = original.baseline.ironOreMaterials;
  existingMaterial.moisturePct = 2.75;
  existingMaterial.reducibility = 60.5;
  Object.assign(existingMaterial.composition, { fe2O3: 65.125, p: 0.21, zn: 0.09, lossOnIgnition: 1.75, h2O: 2.5, cr: 0.015 });
  original.baseline.fluxes = [{ rowId: 'test.lime', name: 'Известняк', amount: 15,
    composition: { caO: 55, siO2: 2, al2O3: 0.5, mgO: 1, mnO: 0, tiO2: 0, s: 0, lossOnIgnition: 39, fe: 0.2 } }];
  const parent = fullRecord(40, { variantName: 'Родитель' }, original);
  const leaf = fullRecord(41, { parentId: 40, variantName: 'Дочерний вариант' });
  parent.children = [leaf];
  const records = new Map([[40, parent], [41, leaf]]);
  const deleted = [];
  const updated = [];
  const knownFeO = 5.1234567890123;
  const guide = { componentId: 8, componentName: 'Агломерат из справочника', userId: engineer.userId,
    feContent: 56.25, feOContent: knownFeO, siO2Content: 7.2, al2O3Content: 2, caOContent: 6, mgOContent: 0,
    sContent: 0.1, mnOContent: 0.2, tiO2Content: 0.3 };
  const other = { ...guide, componentId: 10, componentName: 'Другой материал', feOContent: null, feContent: 48.45 };

  await page.setViewportSize({ width: 390, height: 844 });
  await openExport(page, ({ query, variables }) => {
    if (query.includes('login(')) return session(engineer);
    if (query.includes('blastFurnaces')) return furnaces;
    if (query.includes('referenceDefaultSettings')) return { data: { referenceDefaultSettings: preset } };
    if (query.includes('calcVariants')) return variantPage([...records.values()], variables);
    if (query.includes('calcVariantById')) return { data: { calcVariantById: records.get(variables.id) } };
    if (query.includes('componentGuides')) return { data: { componentGuides: [guide, other] } };
    if (query.includes('updateCalcVariant')) {
      updated.push(variables.input.snapshot);
      const saved = fullRecord(40, { variantName: parent.variantName, revision: 2, children: [leaf] }, variables.input.snapshot);
      records.set(40, saved);
      return { data: { updateCalcVariant: saved } };
    }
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
  const existing = page.getByRole('group', { name: 'Материал α', exact: true });
  await expect(existing.getByRole('textbox')).toHaveCount(11);
  for (const hidden of ['Fe₂O₃', 'P', 'Zn', 'Потери при прокаливании', 'H₂O', 'Cr', 'Влажность', 'Восстановимость']) {
    await expect(existing.getByLabel(hidden, { exact: true })).toHaveCount(0);
  }
  await page.locator('summary').filter({ hasText: /^Флюсы$/ }).click();
  const lime = page.getByRole('group', { name: 'Известняк', exact: true });
  await expect(lime.getByRole('textbox')).toHaveCount(10);
  await expect(lime.getByLabel('Потери при прокаливании', { exact: true })).toHaveValue('39');
  await expect(lime.getByLabel('Fe', { exact: true })).toHaveCount(0);

  const open = page.getByRole('button', { name: 'Выбрать из справочника' });
  const picker = page.getByRole('dialog', { name: 'Железорудный материал из справочника' });
  const apply = picker.getByRole('button', { name: 'Добавить материал' });
  const candidate = picker.getByRole('radio', { name: /Агломерат из справочника/ });
  const search = picker.getByRole('searchbox', { name: 'Поиск по названию' });
  await open.click();
  const table = picker.getByRole('region', { name: 'Составы из справочника' });
  await expect(table.getByRole('columnheader')).toHaveCount(10);
  await expect(table.getByRole('row')).toHaveCount(3);
  await expect(table.getByRole('row', { name: /Другой материал/ }).getByRole('cell').nth(1)).toHaveText('—');
  expect(await table.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
  await expect(apply).toBeDisabled();
  await picker.getByRole('button', { name: 'Агломерат из справочника, FeO, мас. %, 5,12', exact: true }).focus();
  await expect(picker.getByRole('textbox', { name: 'Полное значение, %' })).toHaveValue(String(knownFeO));
  await candidate.press('Space');
  await expect(apply).toBeEnabled();
  await search.fill('ДРУГОЙ');
  await expect(candidate).toHaveCount(0);
  await expect(apply).toBeDisabled();
  await picker.getByRole('button', { name: 'Отмена' }).click();
  await expect(page.getByRole('group', { name: guide.componentName })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Сохранить', exact: true })).toBeDisabled();
  expect(updated).toEqual([]);

  await open.click();
  await expect(search).toBeEmpty();
  await search.fill('Агломерат');
  await candidate.press('Space');
  await apply.click();
  const material = page.getByRole('group', { name: 'Агломерат из справочника' });
  await expect(material.getByLabel('Fe', { exact: true })).toHaveValue('56.25');
  await expect(material.getByLabel('MgO', { exact: true })).toHaveValue('0');
  await expect(material.getByLabel('Расход', { exact: true })).toBeEmpty();
  await expect(material.getByLabel('FeO', { exact: true })).toHaveValue(String(knownFeO));
  await material.getByLabel('Расход', { exact: true }).fill('999');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect.poll(() => updated.length).toBe(1);
  expect(updated[0].baseline.ironOreMaterials[0]).toEqual(existingMaterial);
  expect(updated[0].baseline.fluxes).toEqual(original.baseline.fluxes);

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

test.describe('polytherm interaction', () => {
  test.use({ hasTouch: true });

  test('selects exact points of crossing open curves with mouse, touch and keyboard', async ({ page }) => {
    const shared = { temperatureC: 1410.234567891, viscosityPoise: 52.1234567890123 };
    const originalPoints = [
      { temperatureC: 1300.123456789, viscosityPoise: 10.012345678901 }, shared,
      { temperatureC: 1500.345678912, viscosityPoise: 98.012345678901 }
    ];
    const copyPoints = [
      { temperatureC: originalPoints[0].temperatureC, viscosityPoise: originalPoints[2].viscosityPoise }, shared,
      { temperatureC: originalPoints[2].temperatureC, viscosityPoise: originalPoints[0].viscosityPoise }
    ];
    const primaryPoint = { temperatureC: 1200.111111117, viscosityPoise: 105.987654321091 };
    const original = savedSnapshot();
    original.source = { kind: 'import', batchId: 'polytherm-test', period: '2025-05', fileName: 'fixture.xlsx' };
    const copy = savedSnapshot();
    copy.source = { kind: 'manual', sourceVariantId: 60, sourceRevision: 1 };

    function withCurves(input, polytherm, primarySlag) {
      return { modelVersion: preset.modelVersion, inputHash: 'test-input-hash',
        resultJson: JSON.stringify({ inputSnapshot: input, base: { finalSlag: { polytherm }, primarySlag } }) };
    }

    const records = new Map([
      [60, fullRecord(60, { isImport: true, variantName: 'Импорт' }, original,
        withCurves(original, originalPoints, { polytherm: [primaryPoint] }))],
      [61, fullRecord(61, { parentId: 60, variantName: 'Ручная копия' }, copy, withCurves(copy, copyPoints))]
    ]);
    await openExport(page, ({ query, variables }) => {
      if (query.includes('login(')) return session(engineer);
      if (query.includes('blastFurnaces')) return furnaces;
      if (query.includes('referenceDefaultSettings')) return { data: { referenceDefaultSettings: preset } };
      if (query.includes('calcVariants')) return variantPage([...records.values()], variables);
      if (query.includes('calcVariantById')) return { data: { calcVariantById: records.get(variables.id) } };
      throw new Error(`Unexpected operation ${query}`);
    });

    await signIn(page, engineer);
    const recent = page.getByRole('complementary');
    const finalChart = page.getByRole('img', { name: 'Политерма вязкости конечного шлака' });
    const primaryChart = page.getByRole('img', { name: 'Политерма вязкости первичного шлака' });
    const tooltip = page.getByRole('tooltip');
    const series = finalChart.locator('.slag-plot-series');
    const labels = finalChart.locator('.slag-plot-series-label');
    const empty = page.getByText('Нет актуальных точек политермы для выбранных вариантов.');

    await recent.getByRole('button', { name: /Импорт/ }).click();
    await page.getByRole('button', { name: 'Политермы' }).click();
    await expect(labels).toHaveText(['Импорт']);
    await expect(series).toHaveCount(1);

    await recent.getByRole('button', { name: /Ручная копия/ }).click();
    await page.getByRole('button', { name: 'Политермы' }).click();
    await expect(labels).toHaveText(['Импорт', 'Ручная копия']);
    await expect(series).toHaveCount(2);
    await expect(series.nth(1).locator('polyline')).toHaveAttribute('stroke-dasharray', /\d/);
    await expect(series.first()).toHaveCSS('animation-name', 'slag-plot-appear');

    async function crossingPosition() {
      return series.first().locator('polyline').evaluate(line => {
        const svg = line.ownerSVGElement;
        const intersection = line.points.getItem(1).matrixTransform(line.getScreenCTM());
        const rect = svg.getBoundingClientRect();
        return { x: intersection.x - rect.left, y: intersection.y - rect.top };
      });
    }

    async function expectPoint(name, point) {
      await expect(tooltip.locator('strong')).toHaveText(name);
      await expect(tooltip.getByText(`${point.temperatureC} °C`, { exact: true })).toBeVisible();
      await expect(tooltip.getByText(`${point.viscosityPoise} пуаз`, { exact: true })).toBeVisible();
    }

    await finalChart.hover({ position: await crossingPosition() });
    await expect(tooltip.locator('strong')).toHaveText(/^(Импорт|Ручная копия)$/);
    const hovered = await tooltip.locator('strong').textContent();
    const hoverIndex = hovered === 'Импорт' ? 0 : 1;
    const alternate = hoverIndex === 0 ? 'Ручная копия' : 'Импорт';
    await expectPoint(hovered, shared);
    await expect(series.nth(hoverIndex)).toHaveAttribute('data-selected', 'true');
    await finalChart.tap({ position: await crossingPosition() });
    await finalChart.tap({ position: await crossingPosition() });
    await expectPoint(alternate, shared);
    await expect(series.nth(1 - hoverIndex)).toHaveAttribute('data-selected', 'true');

    await finalChart.press('ArrowUp');
    await expectPoint(hovered, shared);
    await finalChart.press('Home');
    await expectPoint(hovered, hoverIndex === 0 ? originalPoints[0] : copyPoints[0]);
    await finalChart.press('ArrowRight');
    await expectPoint(hovered, shared);
    await finalChart.press('Escape');
    await expect(tooltip).toHaveCount(0);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(series.first()).toHaveCSS('animation-name', 'none');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => finalChart.evaluate(svg => svg.viewBox.baseVal.width)).toBeLessThan(390);
    await finalChart.scrollIntoViewIfNeeded();
    const box = await finalChart.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await finalChart.tap({ position: await crossingPosition() });
    await expect(tooltip.getByText(`${shared.viscosityPoise} пуаз`, { exact: true })).toBeVisible();

    await page.getByLabel('От, °C', { exact: true }).fill('1350');
    await page.getByLabel('До, °C', { exact: true }).fill('1450');
    await page.getByLabel('Максимум, пуаз').fill('60');
    await page.getByRole('button', { name: 'Приблизить' }).click();
    await expect(page.getByLabel('До, °C', { exact: true })).toHaveValue('1450');
    await finalChart.press('Home');
    await expectPoint('Импорт', shared);
    await expect(page.getByLabel('Максимум, пуаз')).toHaveValue('60');

    await page.getByRole('combobox', { name: 'Шлак', exact: true }).selectOption('primary');
    await expect(primaryChart.locator('.slag-plot-series-label')).toHaveText(['Импорт']);
    await primaryChart.press('Home');
    await expectPoint('Импорт', primaryPoint);
    await page.getByRole('checkbox', { name: 'Импорт', exact: true }).uncheck();
    await expect(empty).toBeVisible();
    await expect(primaryChart).toHaveCount(0);
  });
});

test('catalogs show compact composition while retaining full keyboard, clipboard and edit values', async ({ page }) => {
  const exactFe = 52.12345678901234;
  const exactFeO = 8.56789012345678;
  const tinySiO2 = 1.23e-9;
  let material = {
    componentId: 8, componentName: 'Материал точности', userId: engineer.userId,
    feContent: exactFe, feOContent: exactFeO, siO2Content: tinySiO2, al2O3Content: 5, caOContent: 12.3456,
    mgOContent: 1, sContent: 0.01, mnOContent: 0.42, tiO2Content: 1
  };
  const edgeMaterial = { ...material, componentId: 9, componentName: 'Граничный состав',
    feContent: -2.345678907, tiO2Content: null };
  const updates = [];
  await page.addInitScript(() => {
    const original = Document.prototype.execCommand;
    Document.prototype.execCommand = function (command, ...args) {
      if (command !== 'copy') return original.call(this, command, ...args);
      const input = this.activeElement;
      window.copiedCatalogNumber = input.value.slice(input.selectionStart, input.selectionEnd);
      return true;
    };
  });
  await openExport(page, ({ query, variables }) => {
    if (query.includes('login(')) return session(engineer);
    if (query.includes('blastFurnaces')) return furnaces;
    if (query.includes('referenceDefaultSettings')) return { data: { referenceDefaultSettings: preset } };
    if (query.includes('calcVariants')) return variantPage([], variables);
    if (query.includes('componentGuides')) return { data: { componentGuides: [material, edgeMaterial] } };
    if (query.includes('agloChargeComponents')) return { data: { agloChargeComponents: [] } };
    if (query.includes('updateComponentGuide')) {
      updates.push(variables);
      material = { componentId: variables.componentId, ...variables.input };
      return { data: { updateComponentGuide: material } };
    }
    throw new Error(`Unexpected operation ${query}`);
  });

  await signIn(page, engineer);
  const navigation = page.getByRole('navigation', { name: 'Разделы приложения' });
  await navigation.getByRole('link', { name: 'Справочник аглошихты', exact: true }).click();
  const table = page.getByRole('region', { name: 'Материалы шлакового режима' }).and(page.locator('.table-scroll'));
  const materialRow = table.getByRole('row', { name: /Материал точности/ });
  const edgeRow = table.getByRole('row', { name: /Граничный состав/ });
  const fe = materialRow.getByRole('button', { name: 'Материал точности, Fe, 52,12', exact: true });
  const siO2 = materialRow.getByRole('button', { name: 'Материал точности, SiO₂, 0', exact: true });
  const popup = table.locator('.catalog-number-popup:popover-open');
  const exactValue = popup.getByRole('textbox', { name: 'Полное значение, %' });
  const copyButton = popup.getByRole('button', { name: 'Копировать', exact: true });
  const heading = page.getByRole('heading', { name: 'Справочник аглошихты', exact: true });

  await expect(fe).toBeVisible();
  await expect(materialRow.getByRole('cell', { name: '8', exact: true })).toBeVisible();
  await expect(materialRow.getByRole('cell', { name: String(engineer.userId), exact: true })).toBeVisible();
  await expect(materialRow.getByRole('button', { name: 'Материал точности, Al₂O₃, 5', exact: true })).toBeVisible();
  await expect(edgeRow.getByRole('button', { name: 'Граничный состав, Fe, -2,35', exact: true })).toBeVisible();
  await expect(edgeRow.getByRole('cell', { name: '—', exact: true })).toBeVisible();

  await siO2.hover();
  await expect(exactValue).toHaveValue(String(tinySiO2));
  await heading.hover();
  await expect(popup).toHaveCount(0);

  await table.focus();
  await page.keyboard.press('Tab');
  await expect(fe).toBeFocused();
  await expect(exactValue).toHaveValue(String(exactFe));
  await siO2.hover();
  await expect(popup).toHaveCount(1);
  await expect(exactValue).toHaveValue(String(exactFe));
  await expect(fe).toBeFocused();

  await page.keyboard.press('Tab');
  await expect(exactValue).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(copyButton).toBeFocused();
  expect(await page.evaluate(() => window.isSecureContext)).toBe(false);
  await page.keyboard.press('Enter');
  await expect(popup.getByRole('status')).toHaveText('Скопировано.');
  expect(await page.evaluate(() => window.copiedCatalogNumber)).toBe(String(exactFe));
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(fe).toBeFocused();

  await materialRow.getByRole('button', { name: 'Изменить «Материал точности»' }).click();
  const edit = page.getByRole('dialog', { name: 'Изменить запись' });
  await expect(edit.getByLabel('Fe', { exact: true })).toHaveValue(String(exactFe));
  await expect(edit.getByLabel('FeO', { exact: true })).toHaveValue(String(exactFeO));
  await expect(edit.getByLabel('SiO₂', { exact: true })).toHaveValue(String(tinySiO2));
  await edit.getByLabel('Название').fill('Материал после редактирования');
  await edit.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(edit).toBeHidden();
  expect(updates).toHaveLength(1);
  expect(updates[0].input).toMatchObject({ feContent: exactFe, feOContent: exactFeO, siO2Content: tinySiO2 });

  await navigation.getByRole('link', { name: 'Справочники', exact: true }).click();
  await page.locator('summary').filter({ hasText: 'Шлаковый режим' }).click();
  const furnace = page.getByRole('row', { name: /Тестовая печь/ });
  await expect(furnace.getByRole('cell', { name: '0', exact: true })).toBeVisible();
  await expect(furnace.getByRole('button')).toHaveCount(0);
  await page.locator('summary').filter({ hasText: 'Аглошихта' }).click();
  await page.getByRole('link', { name: 'Открыть справочник аглошихты' }).click();
  await expect(table.getByRole('button', { name: 'Материал после редактирования, Fe, 52,12', exact: true })).toBeVisible();
});
