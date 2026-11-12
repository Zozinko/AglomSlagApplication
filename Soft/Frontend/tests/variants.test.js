import assert from 'node:assert/strict';
import test from 'node:test';
import { loadVariants, variantFilters } from '../lib/variants.ts';

test('disabled fields are omitted and an ordinary user cannot supply a different owner', () => {
  const variables = variantFilters({ userId: '12' }, false);
  assert.deepEqual(JSON.parse(JSON.stringify(variables)), {});
});

test('a superseded list request stops after its pending page', async () => {
  const pages = [];
  let active = true;
  const api = {
    async listVariants({ page }) {
      pages.push(page);
      active = false;
      return { totalCount: 101, items: [] };
    }
  };

  assert.equal(await loadVariants(api, {}, () => active), null);
  assert.deepEqual(pages, [1]);
});

test('an overlapping page cannot produce an apparently complete recent list', async () => {
  const rows = Array.from({ length: 100 }, (_, index) => ({ variantId: index + 1 }));
  const api = {
    async listVariants({ page }) {
      return { totalCount: 101, items: page === 1 ? rows : [rows.at(-1)] };
    }
  };

  await assert.rejects(loadVariants(api, {}, () => true), /Список изменился во время загрузки/);
});
