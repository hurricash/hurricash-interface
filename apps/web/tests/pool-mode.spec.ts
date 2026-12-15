import { expect, test } from '@playwright/test';

test('Shield is unavailable and cannot change Classic operations or the selected pool', async ({ page }) => {
  await page.route('https://**', route => route.abort());
  await page.goto('/pool');
  const modes = page.getByRole('group', { name: 'Pool mode' });
  const classic = modes.getByText('Classic', { exact: true });
  const shield = modes.getByRole('button', { name: 'Shield Coming soon' });
  const pools = page.getByRole('group', { name: 'SOL denomination' }).getByRole('button');
  await expect(classic).toHaveAttribute('aria-current', 'true');
  await expect(shield).toBeDisabled();
  await expect(shield).toHaveAttribute('type', 'button');
  await expect(pools).toHaveCount(6);
  for (const width of [320, 390, 681, 768, 1001, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => document.fonts.ready);
    await expect(shield).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const rows = await pools.evaluateAll(buttons => new Set(buttons.map(b => b.offsetTop)).size);
    expect(rows).toBe(width <= 1000 ? 2 : 1);
  }
  const amount = page.getByRole('button', { name: '25 SOL', exact: true });
  await amount.click();
  await shield.click({ force: true });
  await expect(page).toHaveURL(/\/pool$/);
  await expect(amount).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Withdraw', exact: true }).click();
  await expect(shield).toBeDisabled();
  await expect(classic).toHaveAttribute('aria-current', 'true');
  await expect(pools).toHaveCount(0);
  await expect(page.getByLabel('Note backup file')).toBeAttached();
  await page.reload();
  await expect(shield).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Withdraw', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('page headers share a visible X link on desktop and mobile', async ({ page }) => {
  await page.route('https://**', route => route.abort());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const path of ['/', '/index.html', '/pool', '/pool?operation=withdraw', '/relayers', '/docs', '/docs/relayers', '/docs/missing', '/unknown']) {
    await page.goto(path);
    await page.keyboard.press('Escape');
    const link = page.getByRole('link', { name: /Hurricash on X/ });
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute('href', 'https://x.com/hurridotcash');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(link).toHaveAttribute('target', '_blank');
    await page.evaluate(() => document.fonts.ready);
    for (const width of [1280, 681, 481, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(link).toBeInViewport({ ratio: 1 });
      await expect(link.locator('svg')).toBeVisible();
      const header = page.locator('header.top');
      expect(await header.evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(width);
    }
  }
});

test('the home header links to the official X profile without sending a referrer', async ({ page, context }) => {
  const url = 'https://x.com/hurridotcash';
  const visits: (string | undefined)[] = [];
  await context.route('https://x.com/**', route => {
    visits.push(route.request().headers().referer);
    return route.fulfill({ contentType: 'text/html', body: '<title>X profile</title>' });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.keyboard.press('Escape');
  const link = page.getByRole('link', { name: /Hurricash on X/ });
  await expect(link).toHaveAttribute('href', url);
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(link).toHaveAttribute('target', '_blank');
  for (const width of [1280, 681, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(link).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  expect(visits).toEqual([]);
  const opened = page.waitForEvent('popup');
  await link.click();
  const profile = await opened;
  await expect(profile).toHaveURL(url);
  expect(await profile.evaluate(() => window.opener === null)).toBe(true);
  expect(visits).toEqual([undefined]);
  await profile.close();
  await expect(page).toHaveURL(/\/$/);
});
