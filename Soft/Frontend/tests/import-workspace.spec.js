import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { zipStore } from '../../AglomSlagServer/wwwroot/export-formats.js';

let origin;
let staticServer;
const out = new URL('../out/', import.meta.url);
const publicExamples = new URL('../../../examples/import/', import.meta.url);
const templates = new Set(['monthly-control.xlsx', 'monthly-2008-01.json']);
test.beforeAll(async () => {
  staticServer = createServer(async (request, response) => {
    const filename = request.url?.replace(/^\/import-templates\//, '');
    if (!templates.has(filename)) { response.writeHead(404).end(); return; }
    try {
      const bytes = await readFile(new URL('import-templates/' + filename, out));
      response.writeHead(200, {
        'Content-Type': filename.endsWith('.json') ? 'application/json' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Length': bytes.length,
      }).end(bytes);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((resolve, reject) => {
    staticServer.once('error', reject);
    staticServer.listen(0, '127.0.0.1', resolve);
  });
  origin = 'http://127.0.0.1:' + staticServer.address().port;
});
test.afterAll(async () => {
  if (staticServer?.listening) await new Promise(resolve => staticServer.close(resolve));
});
const engineer = { userId: 12, userName: 'Инженер импорта', userEmail: 'engineer@example.test', admin: false };
const admin = { userId: 21, userName: 'Администратор импорта', userEmail: 'admin@example.test', admin: true };
const furnace = { bfId: 0, bfName: 'Тестовая печь' };
const snapshot = {
  schemaVersion: 1, periodKind: 'base', oreAmountMode: 'kgPerTHm',
  baseline: { name: 'Контрольный ввод', blast: {}, topGas: {}, hotMetal: {}, slag: {}, coke: { ashComposition: {} }, ironOreMaterials: [], fluxes: [] },
  coefficients: { coke: [], productivity: [] }, limits: {}, source: { kind: 'import' }, values: [],
};
const specification = {
  version: 'mmk-dp1-preview.v1',
  sheets: [], template: [], materials: [], references: [],
  scalars: [{ path: 'Slag.CaO', sheet: 'Шлак', row: 20, unit: 'mass %', label: 'Оксид кальция (CaO)', required: true }],
  constants: { screeningsRowId: 'screenings', proxySourceRowIds: [] },
  limits: { maxFileBytes: 32 * 1024 * 1024 },
  corrections: { maxCount: 4096, maxReasonLength: 1000 },
};
function month(period = '2008-01', value = 110) {
  return {
    SchemaVersion: 'aglocharge.monthly.v1', Period: period, DatePrecision: 'month',
    Furnace: 'ДП-1 ММК', SourceSheet: 'Шлак', SourceWorkbook: 'source.xlsx',
    BasePeriod: { Name: 'Контрольный ввод', Slag: { CaO: value } },
    CellSources: [{ Field: 'Slag.CaO', Origin: 'source', Unit: 'mass %', Cells: [{ Sheet: 'Шлак', Address: 'E20', Status: 'number', RawValue: String(value) }] }],
  };
}
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

async function setup(page, { onSpec, onImport } = {}) {
  const records = [];
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith('/import-templates/')) return route.continue();
    if (url.pathname === '/' || url.pathname.startsWith('/_next/static/')) {
      return route.fulfill({ path: fileURLToPath(new URL(url.pathname.slice(1) || 'index.html', out)) });
    }
    return route.abort();
  });
  await page.route(`${origin}/graphql`, async route => {
    const { query, variables } = route.request().postDataJSON();
    let data;
    if (query.includes('login(')) {
      const user = variables.input.email === engineer.userEmail ? engineer : admin;
      data = { login: { user, accessToken: `access-${user.userId}`, accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'test-refresh' } };
    } else if (query.includes('logout')) data = { logout: true };
    else if (query.includes('blastFurnaces')) data = { blastFurnaces: [furnace] };
    else if (query.includes('referenceDefaultSettings')) data = { referenceDefaultSettings: null };
    else if (query.includes('calcVariants')) data = { calcVariants: { items: records, totalCount: records.length, page: 1, pageSize: 100 } };
    else if (query.includes('calcVariantById')) data = { calcVariantById: records.find(record => record.variantId === variables.id) };
    else throw new Error(`Unexpected operation ${query}`);
    await route.fulfill({ json: { data } });
  });
  await page.route(`${origin}/api/imports/specification`, async route => {
    const auth = route.request().headers().authorization;
    expect(auth).toMatch(/^Bearer access-(12|21)$/);
    const result = await onSpec?.(auth);
    await route.fulfill({ json: result ?? specification });
  });
  await page.route(`${origin}/api/imports`, async route => {
    const request = route.request();
    expect(request.method()).toBe('POST');
    expect(request.headers().authorization).toBe('Bearer access-12');
    const form = await new Request(request.url(), { method: 'POST', headers: request.headers(), body: request.postDataBuffer() }).formData();
    const result = await onImport(form, records);
    await route.fulfill(result);
  });
  await page.goto(origin);
}
async function login(page, user = engineer) {
  await page.getByLabel('Электронная почта').fill(user.userEmail);
  await page.getByLabel('Пароль').fill('synthetic-password');
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
}
async function openImport(page) {
  await page.getByRole('button', { name: 'Импорт отчёта', exact: true }).click();
  return page.getByRole('region', { name: 'Импорт месячного отчёта' });
}
const load = (workspace, source, name = 'monthly.json') => workspace.getByLabel('Исходный файл XLSX или месячный JSON').setInputFiles({
  name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(source)),
});
const assumptionControl = workspace => workspace.getByRole('checkbox', { name: /Принять допущение о средневзвешенном составе/ });
const confirmationControl = workspace => workspace.getByRole('checkbox', { name: /Подтверждаю выбранные периоды/ });

test('monthly import aligns controls under a wrapped caption and stacks them on narrow screens', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  await setup(page);
  await login(page);
  const workspace = await openImport(page);
  const fileName = 'Исходный файл XLSX или месячный JSON';
  const furnaceName = 'Доменная печь';
  const file = workspace.getByLabel(fileName);
  const furnace = workspace.getByLabel(furnaceName);
  const fileCaption = workspace.getByText(fileName);
  const furnaceCaption = workspace.getByText(furnaceName);
  const assumption = assumptionControl(workspace);
  await expect(file).toHaveAccessibleName(fileName);
  await expect(furnace).toHaveAccessibleName(furnaceName);
  await expect(assumption).toBeVisible();
  // Force the caption to wrap at this width independently of the installed font.
  await page.addStyleTag({ content: '.import-controls label:has([required]) { font-size: 18px; }' });
  await workspace.evaluate(element => Object.assign(element.style, {
    boxSizing: 'content-box',
    width: '32rem',
  }));

  const fileCaptionWide = await fileCaption.boundingBox();
  const furnaceCaptionWide = await furnaceCaption.boundingBox();
  const fileWide = await file.boundingBox();
  const furnaceWide = await furnace.boundingBox();
  const assumptionWide = await assumption.boundingBox();
  expect(fileCaptionWide.height).toBeGreaterThan(furnaceCaptionWide.height);
  expect(furnaceWide.x).toBeGreaterThanOrEqual(fileWide.x + fileWide.width);
  expect(fileWide.y).toBeCloseTo(furnaceWide.y, 0);
  expect(assumptionWide.x).toBeCloseTo(fileWide.x, 0);
  expect(assumptionWide.y).toBeGreaterThan(Math.max(fileWide.y + fileWide.height, furnaceWide.y + furnaceWide.height));

  await workspace.evaluate(element => {
    element.style.removeProperty('box-sizing');
    element.style.removeProperty('width');
  });
  await page.setViewportSize({ width: 390, height: 900 });

  const fileNarrow = await file.boundingBox();
  const furnaceCaptionNarrow = await furnaceCaption.boundingBox();
  const furnaceNarrow = await furnace.boundingBox();
  const assumptionNarrow = await assumption.boundingBox();
  expect(furnaceNarrow.x).toBeCloseTo(fileNarrow.x, 0);
  expect(furnaceNarrow.width).toBeCloseTo(fileNarrow.width, 0);
  const gapBetweenFields = furnaceCaptionNarrow.y - (fileNarrow.y + fileNarrow.height);
  expect(gapBetweenFields).toBeGreaterThan(0);
  expect(gapBetweenFields).toBeLessThan(24);
  expect(assumptionNarrow.x).toBeCloseTo(fileNarrow.x, 0);
  expect(assumptionNarrow.y).toBeGreaterThan(furnaceNarrow.y + furnaceNarrow.height);
});

test('monthly import corrects a numeric value, sends the exact selected set and reports server decisions', async ({ page }) => {
  const source = month();
  let requests = 0;
  await setup(page, { onImport: async (form, records) => {
    requests++;
    expect([...form.keys()]).toEqual(['file', 'bfId', 'periods', 'useAgglomerateScreeningsProxy', 'corrections']);
    expect(form.get('bfId')).toBe('0');
    expect(form.get('periods')).toBe('["2008-01"]');
    expect(form.get('useAgglomerateScreeningsProxy')).toBe('false');
    expect(JSON.parse(form.get('corrections'))).toEqual([{
      period: '2008-01', field: 'Slag.CaO', value: 40.5, ...(requests === 1 ? { reason: 'Ручная сверка' } : {}),
    }]);
    expect(await form.get('file').text()).toBe(JSON.stringify(source));
    if (requests === 1) return { status: 422, json: {
      code: 'IMPORT_BLOCKED', message: 'Выбранный набор не записан.',
      errors: [{ code: 'InvalidNumericRange', message: 'Проверка стенда отклонила значение.', period: '2008-01', source: 'Шлак!E20', missingFields: ['Slag.CaO'] }],
    } };
    records.push({
      variantId: 41, revision: 1, variantName: 'Сохранённый импорт', bfId: 0, userId: 12, calcDate: '2008-01-01T00:00:00Z',
      saveTime: '2008-01-03T00:00:00Z', isImport: true, parentId: null, children: [], componentVariants: [], blastFurnace: furnace,
      snapshotJson: JSON.stringify({ ...snapshot, baseline: { ...snapshot.baseline, slag: { caO: 40.5 } } }), calculation: null,
    });
    return { json: { batchId: 'test-batch', createdAt: '2008-01-03T00:00:00Z', source: { fileName: 'monthly.json' },
      months: [{ period: '2008-01', variantId: 41, repeated: false, report: {} }] } };
  } });
  await login(page);
  const workspace = await openImport(page);
  const assumption = assumptionControl(workspace);
  await expect(assumption).toBeChecked();
  await expect(workspace.getByLabel('Исходный файл XLSX или месячный JSON')).toHaveAttribute('required', '');
  await expect(workspace.getByLabel('Доменная печь')).toHaveAttribute('required', '');
  await expect(workspace.getByText('Знаком * отмечены обязательные поля.')).toBeVisible();
  await assumption.uncheck();
  await load(workspace, source);
  await expect(assumption).not.toBeChecked();
  const period = workspace.getByRole('checkbox', { name: /2008-01/ });
  await expect(period).toBeDisabled();
  await workspace.getByRole('button', { name: 'Исправить «Оксид кальция (CaO)»' }).click();
  const form = workspace.getByRole('form', { name: 'Исправления за 2008-01' });
  await expect(form.getByText('Шлак!E20')).toBeVisible();
  await expect(form.getByLabel('Значение')).toHaveAttribute('aria-required', 'true');
  await expect(form.getByLabel('Причина исправления')).toHaveAttribute('maxlength', '1000');
  await form.getByLabel('Значение').fill('101');
  await form.getByLabel('Причина исправления').fill('Ручная сверка');
  await form.getByRole('button', { name: 'Проверить исправления' }).click();
  await expect(form.getByRole('alert')).toContainText('от 0 до 100');
  await form.getByLabel('Значение').fill('40,5');
  await form.getByRole('button', { name: 'Проверить исправления' }).click();
  await expect(period).toBeEnabled();
  await workspace.getByText('Показатели периода', { exact: true }).click();
  await expect(workspace.getByRole('row', { name: /40,5.*110/ })).toBeVisible();
  await workspace.getByRole('button', { name: 'Выбрать все' }).click();
  await expect(period).toBeChecked();
  await workspace.getByRole('button', { name: 'Снять выбор' }).click();
  await expect(period).not.toBeChecked();
  await workspace.getByRole('button', { name: 'Выбрать все' }).click();
  await workspace.getByLabel('Доменная печь').selectOption('0');
  const confirmation = confirmationControl(workspace);
  const send = workspace.getByRole('button', { name: 'Импортировать выбранные периоды' });
  await expect(send).toBeDisabled();
  expect(requests).toBe(0);
  await confirmation.check();
  await send.click();
  await expect(workspace.getByRole('alert')).toContainText('Проверка стенда отклонила значение.');
  await expect(confirmation).not.toBeChecked();
  await expect(workspace.getByText('Сервер принял набор')).toHaveCount(0);
  await workspace.getByRole('button', { name: 'Изменить', exact: true }).click();
  await form.getByLabel('Причина исправления').fill('   ');
  await form.getByRole('button', { name: 'Проверить исправления' }).click();
  await expect(send).toBeDisabled();
  await confirmation.check();
  await send.click();
  await expect(workspace.getByText('2008-01 · ID 41 · Новая запись')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Посмотреть всё (1)' })).toBeVisible();
  await workspace.getByRole('button', { name: 'Открыть принятые периоды' }).click();
  await expect(workspace).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Сохранённый импорт' })).toBeVisible();
  expect(requests).toBe(2);
});

test('late specification cannot restore cancelled or replaced files or cross accounts', async ({ page }) => {
  // Exercise the stale-response guard even if the transport cannot cancel a request.
  await page.addInitScript(() => {
    const fetch = window.fetch;
    window.fetch = (url, options) => url === '/api/imports/specification'
      ? fetch(url, { ...options, signal: undefined }) : fetch(url, options);
  });
  const delays = Array.from({ length: 4 }, () => ({ started: deferred(), release: deferred() }));
  let reads = 0;
  await setup(page, { onSpec: async () => {
    const delayed = delays[reads++];
    if (delayed) {
      delayed.started.resolve();
      await delayed.release.promise;
    }
  }, onImport: () => { throw new Error('A file must not be sent'); } });
  await login(page);
  let workspace = await openImport(page);
  await load(workspace, month('2008-01', 40), 'cancelled.json');
  await delays[0].started.promise;
  await workspace.getByRole('button', { name: 'Отмена', exact: true }).click();
  const oldResponse = page.waitForResponse(`${origin}/api/imports/specification`);
  delays[0].release.resolve();
  await oldResponse;
  workspace = await openImport(page);
  await expect(workspace.getByLabel('Исходный файл XLSX или месячный JSON')).toHaveValue('');
  await load(workspace, month('2025-11', 42), 'late.json');
  await delays[1].started.promise;
  await load(workspace, month('2026-06', 41), 'newer.json');
  await delays[2].started.promise;
  const newer = page.waitForResponse(`${origin}/api/imports/specification`);
  delays[2].release.resolve();
  await newer;
  await expect(workspace.getByRole('checkbox', { name: /2026-06/ })).toBeEnabled();
  const older = page.waitForResponse(`${origin}/api/imports/specification`);
  delays[1].release.resolve();
  await older;
  await expect(workspace.getByRole('checkbox', { name: /2025-11/ })).toHaveCount(0);
  await load(workspace, month('2025-11', 40), 'previous-account.json');
  await delays[3].started.promise;
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  await login(page, admin);
  workspace = await openImport(page);
  const formerAccount = page.waitForResponse(`${origin}/api/imports/specification`);
  delays[3].release.resolve();
  await formerAccount;
  await expect(workspace.getByLabel('Исходный файл XLSX или месячный JSON')).toHaveValue('');
  await expect(workspace.getByRole('checkbox', { name: /2026-06|2025-11/ })).toHaveCount(0);
});

test('both template buttons download the approved monthly files byte for byte', async ({ page }) => {
  await page.setViewportSize({ width: 340, height: 800 });
  await setup(page);
  await login(page);
  const workspace = await openImport(page);
  const xlsx = workspace.getByRole('link', { name: 'Скачать шаблон XLSX' });
  const json = workspace.getByRole('link', { name: 'Скачать шаблон JSON' });
  await expect(xlsx).toHaveCSS('text-decoration-line', 'none');
  await expect(json).toHaveCSS('border-top-style', 'solid');
  expect((await json.boundingBox()).y).toBeGreaterThan((await xlsx.boundingBox()).y);
  for (const [label, filename, directory] of [
    ['Скачать шаблон XLSX', 'monthly-control.xlsx', 'monthly-xlsx'],
    ['Скачать шаблон JSON', 'monthly-2008-01.json', 'monthly-json'],
  ]) {
    const downloading = page.waitForEvent('download');
    await workspace.getByRole('link', { name: label }).click();
    const downloaded = await downloading;
    expect(downloaded.suggestedFilename()).toBe(filename);
    expect(await readFile(await downloaded.path())).toEqual(await readFile(new URL(`${directory}/${filename}`, publicExamples)));
  }
});

function workbookFixture(periods, rows) {
  const columns = ['E', 'F', 'G'];
  const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const relationship = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  function sheet(header, rows = {}) {
    const dates = periods.map((period, index) => `<c r="${columns[index]}${header}" t="str"><v>${period}</v></c>`).join('');
    const data = Object.entries(rows).map(([row, values]) => {
      const cells = values.map((value, index) => `<c r="${columns[index]}${row}"><v>${value}</v></c>`).join('');
      return `<row r="${row}">${cells}</row>`;
    }).join('');
    return `<worksheet xmlns="${spreadsheet}"><sheetData><row r="${header}">${dates}</row>${data}</sheetData></worksheet>`;
  }
  const bytes = Buffer.from(zipStore({
    'xl/workbook.xml': `<workbook xmlns="${spreadsheet}" xmlns:r="${relationship}"><sheets>
      <sheet name="Шлак" r:id="s"/><sheet name="Отчетные данные" r:id="r"/>
      </sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="s" Target="worksheets/slag.xml"/><Relationship Id="r" Target="worksheets/report.xml"/></Relationships>',
    'xl/worksheets/slag.xml': sheet(5, rows),
    'xl/worksheets/report.xml': sheet(4),
  }));
  const spec = {
    ...specification,
    sheets: [
      { name: 'Шлак', headerRow: 5, firstMonthColumn: 5, lastMonthColumn: 4 + periods.length },
      { name: 'Отчетные данные', headerRow: 4, firstMonthColumn: 5, lastMonthColumn: 4 + periods.length },
    ],
    constants: { ...specification.constants, minYear: 2000, maxYear: 2100, reservedRows: [] },
    limits: { ...specification.limits, maxEntries: 20, maxExpandedBytes: 100_000, maxXmlBytes: 100_000 },
  };
  return { bytes, spec };
}

test('XLSX select all excludes blocked months and omits corrections for unselected months', async ({ page }) => {
  const periods = ['2024-01', '2024-02', '2024-03'];
  const { bytes, spec } = workbookFixture(periods, { 20: [30, 40, 101] });
  let posts = 0;
  await setup(page, { onSpec: () => spec, onImport: async (form, records) => {
    posts++;
    expect(JSON.parse(form.get('periods'))).toEqual(periods.slice(0, 2));
    expect(form.has('corrections')).toBe(false);
    expect(Buffer.from(await form.get('file').arrayBuffer())).toEqual(bytes);
    records.push(...periods.slice(0, 2).map((period, index) => ({
      variantId: 50 + index, revision: 1, variantName: 'Импорт ' + period, bfId: 0, userId: engineer.userId,
      calcDate: period + '-01T00:00:00Z', saveTime: '2025-01-01T00:00:00Z', isImport: true, parentId: null,
      children: [], componentVariants: [], blastFurnace: furnace, snapshotJson: JSON.stringify(snapshot), calculation: null,
    })));
    return { json: { batchId: 'xlsx-batch', createdAt: '2025-01-01T00:00:00Z', source: { fileName: 'mixed.xlsx' },
      months: periods.slice(0, 2).map((period, index) => ({ period, variantId: 50 + index, repeated: index === 0 })) } };
  } });
  await login(page);
  const workspace = await openImport(page);
  await workspace.getByLabel('Исходный файл XLSX или месячный JSON').setInputFiles({
    name: 'mixed.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: bytes,
  });
  const count = workspace.getByRole('status').filter({ hasText: 'Выбрано' });
  await expect(count).toHaveText('Выбрано 0 из 2 доступных. Заблокировано 1.');
  const all = workspace.getByRole('button', { name: 'Выбрать все' });
  await all.click();
  await expect(count).toHaveText('Выбрано 2 из 2 доступных. Заблокировано 1.');
  await expect(all).toBeDisabled();
  const blocked = workspace.getByRole('checkbox', { name: /2024-03/ });
  await expect(blocked).toBeDisabled();
  await workspace.getByText(/Предпросмотр 2024-03/).click();
  await workspace.getByRole('button', { name: 'Исправить «Оксид кальция (CaO)»' }).click();
  const edit = workspace.getByRole('form', { name: 'Исправления за 2024-03' });
  await expect(edit.getByText('Шлак!G20')).toBeVisible();
  await edit.getByLabel('Значение').fill('42');
  await edit.getByLabel('Причина исправления').fill('Контрольное исправление');
  await edit.getByRole('button', { name: 'Проверить исправления' }).click();
  await expect(count).toHaveText('Выбрано 2 из 3 доступных. Заблокировано 0.');
  await expect(blocked).not.toBeChecked();
  await all.click();
  await expect(blocked).toBeChecked();
  await blocked.uncheck();
  await workspace.getByLabel('Доменная печь').selectOption('0');
  await workspace.getByRole('checkbox', { name: /Подтверждаю выбранные периоды/ }).check();
  await workspace.getByRole('button', { name: 'Импортировать выбранные периоды' }).click();
  await expect(workspace.getByText('2024-01 · ID 50 · Ранее сохранён')).toBeVisible();
  await expect(workspace.getByText('2024-02 · ID 51 · Новая запись')).toBeVisible();
  await workspace.getByRole('button', { name: 'Открыть принятые периоды' }).click();
  await expect(workspace).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Импорт 2024-02' })).toBeVisible();
  const tabs = page.getByRole('navigation', { name: 'Открытые варианты' });
  await expect(tabs.getByRole('button', { name: 'Импорт 2024-01', exact: true })).toBeVisible();
  await expect(tabs.getByRole('button', { name: 'Импорт 2024-02', exact: true })).toHaveAttribute('aria-current', 'true');
  expect(posts).toBe(1);
});

function ore(rowId, name, amountRow, firstAnalysisRow) {
  return {
    rowId, name, path: 'IronOreMaterials', sheet: 'Шлак', amountRow, amountUnit: 'kg/t hot metal',
    composition: ['Fe', 'FeO', 'Fe2O3'].map((field, index) => ({
      field, targetField: field, row: firstAnalysisRow + index, unit: 'mass %',
    })),
  };
}

const oreRows = [ore('agglomerate', 'Агломерат', 26, 61), ore('screenings', 'Отсев агломерата', 27, 91)];
const proxyConstants = { proxySourceRowIds: ['agglomerate'], oreRateTolerance: 0.15 };

test('XLSX assumption is applied by default and explicit analysis keeps priority through confirmation', async ({ page }) => {
  const periods = ['2024-01', '2024-02'];
  const { bytes, spec } = workbookFixture(periods, {
    20: [30, 40], 26: [20, 20], 27: [9, 0], 61: [59, 59], 62: [0, 0], 63: [0, 0], 550: [20, 20],
  });
  const withOres = {
    ...spec, materials: oreRows, constants: { ...spec.constants, ...proxyConstants },
    references: [{ path: 'Reference.AgglomerateRateKgPerTHm', sheet: 'Шлак', row: 550, unit: 'kg/t hot metal' }],
  };
  let posts = 0;
  await setup(page, { onSpec: () => withOres, onImport: async form => {
    posts++;
    expect(form.get('periods')).toBe(JSON.stringify(periods));
    expect(form.get('useAgglomerateScreeningsProxy')).toBe('true');
    expect(Buffer.from(await form.get('file').arrayBuffer())).toEqual(bytes);
    expect(JSON.parse(form.get('corrections'))).toEqual([
      { period: periods[0], field: 'Composition.FeO', rowId: 'screenings', value: 0 },
      { period: periods[0], field: 'Composition.Fe', rowId: 'screenings', value: 60 },
      { period: periods[0], field: 'Composition.Fe2O3', rowId: 'screenings', value: 0 },
    ]);
    return { json: { batchId: 'analysis-batch', createdAt: '2024-03-01T00:00:00Z', source: { fileName: 'screenings.xlsx' },
      months: periods.map((period, index) => ({ period, variantId: 60 + index, repeated: false })) } };
  } });
  await login(page);
  const workspace = await openImport(page);
  const assumption = assumptionControl(workspace);
  await expect(assumption).toBeChecked();
  expect((await assumption.boundingBox()).width).toBeGreaterThanOrEqual(19);
  await workspace.getByLabel('Исходный файл XLSX или месячный JSON').setInputFiles({
    name: 'screenings.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: bytes,
  });
  const monthWithScreenings = workspace.getByRole('checkbox', { name: /2024-01/ });
  const otherMonth = workspace.getByRole('checkbox', { name: /2024-02/ });
  await expect(monthWithScreenings).toBeEnabled();
  await workspace.getByRole('button', { name: 'Выбрать все' }).click();
  await workspace.getByLabel('Доменная печь').selectOption('0');
  const confirmation = confirmationControl(workspace);
  const send = workspace.getByRole('button', { name: 'Импортировать выбранные периоды' });
  await confirmation.check();
  await assumption.uncheck();
  await expect(monthWithScreenings).toBeChecked();
  await expect(otherMonth).toBeChecked();
  await expect(confirmation).toBeDisabled();
  await expect(confirmation).not.toBeChecked();
  await expect(send).toBeDisabled();
  await expect(workspace.getByText(/Среди выбранных заблокировано 1/)).toBeVisible();
  await monthWithScreenings.uncheck();
  await expect(confirmation).toBeEnabled();
  await assumption.check();
  await monthWithScreenings.check();
  await assumption.uncheck();

  const edit = workspace.getByRole('form', { name: 'Исправления за 2024-01' });
  const analysisIssue = text => workspace.locator('.import-issues > li').filter({ has: page.getByText(text, { exact: true }) });
  const reading = name => edit.getByRole('group', { name }).getByLabel('Значение');
  await analysisIssue('Для расходуемого материала требуется ненулевой химический анализ.').getByRole('button').click();
  await expect(edit.getByText(/Значения со знаком/)).toBeVisible();
  await expect(edit.getByText('Значение *', { exact: true })).toHaveCount(3);
  const iron = reading(/Железо \(Fe\)/);
  const oxide = reading(/Оксид железа \(FeO\)/);
  await expect(iron).toHaveAttribute('aria-required', 'true');
  await oxide.fill('0');
  await edit.getByRole('button', { name: 'Проверить исправления' }).click();
  await expect(edit).toBeHidden();
  await expect(confirmation).toBeDisabled();
  await analysisIssue('Укажите ненулевое содержание железа или его оксида.').getByRole('button').click();
  await expect(oxide).toHaveValue('0');
  await expect(oxide).toHaveAttribute('aria-required', 'false');
  await expect(iron).toHaveAttribute('aria-required', 'true');
  await iron.fill('60');
  await reading(/Fe₂O₃/).fill('0');
  await edit.getByRole('button', { name: 'Проверить исправления' }).click();
  await expect(monthWithScreenings).toBeChecked();
  await expect(confirmation).toBeEnabled();
  await assumption.check();
  await expect(workspace.getByText(/Железо \(Fe\) · 60/)).toBeVisible();
  await expect(workspace.getByText(/Принято допущение:/)).toHaveCount(0);
  await expect(confirmation).not.toBeChecked();
  await expect(send).toBeDisabled();
  expect(posts).toBe(0);
  await confirmation.check();
  await send.click();
  await expect(workspace.getByText('Сервер принял набор')).toBeVisible();
  expect(posts).toBe(1);
});

test('JSON with an existing conditional analysis requires acceptance of the assumption', async ({ page }) => {
  const value = { Fe: 59, FeO: 0, Fe2O3: 0 };
  const source = month('2008-01', 40);
  source.BasePeriod.IronOreMaterials = oreRows.map(ore => ({
    RowId: ore.rowId, Name: ore.name, Amount: 20, Composition: value,
  }));
  source.CellSources.push(...Object.keys(value).map((field, index) => ({
    Field: 'IronOreMaterials[screenings].Composition.' + field, RowId: 'screenings', Origin: 'assumption',
    Cells: [{ Sheet: 'Шлак', Address: 'E' + (91 + index), Status: 'number', RawValue: String(value[field]) }],
  })));
  await setup(page, { onSpec: () => ({
    ...specification, materials: oreRows, constants: { ...specification.constants, ...proxyConstants },
  }), onImport: () => { throw new Error('A file must not be sent'); } });
  await login(page);
  const workspace = await openImport(page);
  await load(workspace, source);
  const period = workspace.getByRole('checkbox', { name: /2008-01/ });
  await expect(period).toBeEnabled();
  await period.check();
  await workspace.getByLabel('Доменная печь').selectOption('0');
  const assumption = assumptionControl(workspace);
  await assumption.uncheck();
  await expect(workspace.getByText('Файл содержит условный состав. Для импорта требуется явное согласие.')).toBeVisible();
  await expect(period).toBeChecked();
  await expect(confirmationControl(workspace)).toBeDisabled();
  await assumption.check();
  await expect(period).toBeChecked();
  await expect(confirmationControl(workspace)).toBeEnabled();
});
