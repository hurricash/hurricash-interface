import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('the withdrawal form reads the amount from a local v2 note before RPC is available', async ({ page }) => {
  await page.route('https://**', (route) => route.abort());
  await page.goto('/pool');
  await page.getByRole('button', { name: '25 SOL', exact: true }).click();
  await page.getByRole('button', { name: 'Create withdrawal note' }).click();
  const ready = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download withdrawal note' }).click();
  const note = await ready;
  expect(note.suggestedFilename()).toMatch(/^hurricash-v2-\d+\.txt$/);
  await page.getByRole('button', { name: '1 SOL', exact: true }).click();
  await page.getByRole('button', { name: 'Withdraw', exact: true }).click();
  await expect(page.getByRole('group', { name: 'SOL denomination' })).toHaveCount(0);
  await page.getByLabel('Note backup file').setInputFiles({
    name: note.suggestedFilename(), mimeType: 'text/plain', buffer: await readFile(await note.path()),
  });
  await expect(page.getByText('Note amount 25 SOL')).toBeVisible();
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
