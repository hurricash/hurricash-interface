import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const denominations = ['0.1', '1', '10', '25', '50', '100'];
for (const amount of denominations) test('offline note round trip for ' + amount + ' SOL', async ({ page }) => {
  await page.route('https://**', (route) => route.abort());
  await page.goto('/pool');
  await expect(page.getByRole('group', { name: 'SOL denomination' }).getByRole('button')).toHaveText(
    denominations.map(id => id + ' SOL'),
  );
  await expect(page.getByRole('link', { name: 'Download the CLI' })).toHaveAttribute(
    'href', 'https://hurri.cash/downloads/hurricash-cli-0.10.0.tgz',
  );
  await page.getByRole('button', { name: amount + ' SOL', exact: true }).click();
  await page.getByRole('button', { name: 'Create withdrawal note' }).click();
  const ready = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download withdrawal note' }).click();
  const note = await ready;
  expect(note.suggestedFilename()).toMatch(/^hurricash-v2-\d+\.txt$/);
  await page.reload();
  await page.getByRole('button', { name: 'Withdraw', exact: true }).click();
  await expect(page.getByRole('group', { name: 'SOL denomination' })).toHaveCount(0);
  await page.getByLabel('Note backup file').setInputFiles({
    name: note.suggestedFilename(), mimeType: 'text/plain', buffer: await readFile(await note.path()),
  });
  await expect(page.getByText('Note amount ' + amount + ' SOL')).toBeVisible();
  const contents = (await readFile(await note.path(), 'utf8')).trim();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(contents);
  await page.getByLabel('Note backup file').setInputFiles({
    name: 'damaged.txt', mimeType: 'text/plain', buffer: Buffer.from(contents.slice(0, -10)),
  });
  await expect(page.getByText('Note amount ' + amount + ' SOL')).toHaveCount(0);
});

test('the development server renders every entry point with browser globals', async ({
  browser,
}) => {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage(),
      errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    for (const [path, heading] of [
      ['/', 'Private transactions.'],
      ['/pool', 'SOL pools.'],
      ['/relayers', 'Relayers.'],
      ['/docs', 'Getting started with Hurricash'],
    ]) {
      await page.goto('http://127.0.0.1:4175' + path);
      await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
    }
    expect(errors).toEqual([]);
    await context.close();
  }
});
