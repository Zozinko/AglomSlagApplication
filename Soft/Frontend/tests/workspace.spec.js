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
  const logoutReply = deferred();

  await openExport(page, async ({ query, variables, auth }) => {
    if (query.includes('login(')) {
      return session(variables.input.email === engineer.userEmail ? engineer : administrator);
    }
    if (query.includes('blastFurnaces')) return furnaces;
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
        return variantPage([record(2, { variantName: 'Запись инженера' })]);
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
  oldReply.resolve();
  await (await lateResponse).finished();
  await expect(page.getByRole('button', { name: /Запись администратора/ })).toBeVisible();
  await expect(page.getByText('Запоздалая запись')).toHaveCount(0);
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

test('recents include later API pages and filters, pages and error states use the server count', async ({ page }) => {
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
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('status')).toHaveText('Страница 1 из 6');
  await expect(dialog.getByRole('row')).toHaveCount(21);
  await dialog.getByRole('button', { name: 'Далее' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Страница 2 из 6');
  await expect(dialog.getByRole('button', { name: 'Вариант 83', exact: true })).toBeVisible();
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
  await expect(page.getByRole('status')).toHaveText('Доступных записей нет.');
});
