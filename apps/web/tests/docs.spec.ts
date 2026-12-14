import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('all eight guides are accessible on desktop and fit a narrow screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('link', { name: 'Open pools', exact: true })).toHaveAttribute(
    'href',
    '/pool',
  );
  await page.keyboard.press('Escape');
  const home = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(home.violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) }))).toEqual(
    [],
  );
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Documentation' })
    .click();
  const nav = page.getByRole('navigation', { name: 'Documentation', exact: true });
  await expect(nav.getByRole('link')).toHaveCount(8);
  for (const link of await nav.getByRole('link').all()) {
    await link.click();
    await expect(page.locator('#article h1')).toHaveCount(1);
    await expect(page.locator('article a[href*=".md"]:not([href^="https"])')).toHaveCount(0);
    const result = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(result.violations.map(v => [v.id, v.nodes.map(n => n.target)])).toEqual([]);
    await page.setViewportSize({ width: 360, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    await page.setViewportSize({ width: 1280, height: 900 });
  }
});

test('the retired design guide has no public route or navigation entry', async ({ page }) => {
  await page.goto('/docs/brand');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found.');
  await page.getByRole('link', { name: 'Back to documentation' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Getting started with Hurricash');
  await expect(page.locator('body')).not.toContainText('Brand and interface');
  await expect(page.locator('a[href$="/docs/brand"], option[value="brand"]')).toHaveCount(0);
});
