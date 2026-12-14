import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('documentation navigation, report download and accessible entry points', async ({
  page,
}, info) => {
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
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Getting started with Hurricash',
  );
  const guide = page.locator('article');
  await expect(guide.locator('#connect-a-wallet')).toHaveText('Connect a wallet');
  await expect(guide).toContainText('WalletConnect');
  await expect(guide).toContainText('Mainnet and Devnet remember separate sessions.');
  await expect(guide).toContainText('estimated network fee is 0.001 SOL');
  await expect(guide).toContainText('0.000005 SOL base fee and a 0.000995 SOL priority fee');
  await expect(guide.getByRole('link', { name: 'Recover a v1 note' })).toHaveAttribute(
    'href',
    'https://hurri.cash/devnet/pool?version=1&operation=withdraw',
  );
  const menu = page.getByRole('navigation', { name: 'Documentation', exact: true });
  await expect(page.locator('a[href$="/docs/brand"], option[value="brand"]')).toHaveCount(0);
  for (const [link, heading] of [
    ['Deposits and withdrawals', 'Deposits and withdrawals'],
    ['Withdrawal paths', 'Who can submit a withdrawal?'],
    ['Run a relayer', 'Run a relayer'],
    ['Delivery checklist', 'Hurricash delivery checklist'],
    ['Run the local stack', 'Run the local stack'],
    ['Protocol and wire format', 'Protocol and wire format'],
    ['SDK and API', 'SDK and API'],
    ['Implementation plan', 'SOL pool implementation plan'],
    ['Stack status', 'Stack status'],
    ['Tests and benchmarks', 'Tests and benchmarks'],
  ]) {
    await menu.getByRole('link', { name: link, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
    if (link === 'Stack status') {
      await expect(guide.getByRole('cell', { name: 'Proof system', exact: true })).toHaveCount(0);
      await expect(guide.getByRole('heading', { name: 'Security scope' })).toBeVisible();
    }
  }
  const doc = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(doc.violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) }))).toEqual(
    [],
  );
  const report = await page.request.get('/research/report.json');
  expect(report.ok()).toBeTruthy();
  expect((await report.json()).fixture.fri_queries).toBe(88);
  const release = await page.request.get('/research/release.json');
  expect(release.ok()).toBeTruthy();
  const record = await release.json();
  expect(record.poolUserOperations).toEqual(['Deposit', 'Withdraw']);
  expect(record.customDevnet.programs.pool.sha256).toMatch(/^[a-f0-9]{64}$/);
  expect(record.mainnetQuote.estimatedDeploymentAndSetupLamports).toBeGreaterThan(0);
  await page.screenshot({ path: info.outputPath('docs.png') });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.getByRole('combobox', { name: 'Page', exact: true }).selectOption('protocol');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Protocol and wire format');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});

test('the retired design guide has no public route or navigation entry', async ({ page }) => {
  await page.goto('/docs/brand');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found.');
  await page.getByRole('link', { name: 'Back to documentation' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Getting started with Hurricash');
  await expect(page.locator('body')).not.toContainText('Brand and interface');
  await expect(page.locator('a[href$="/docs/brand"], option[value="brand"]')).toHaveCount(0);
});

test('staged withdrawal guide links to the signed payout evidence', async ({ page }) => {
  await page.goto('/docs/settlement');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Staged SHA3-384 withdrawals');
  const href = await page.getByRole('link', { name: '25-bps payout', exact: true }).getAttribute('href');
  expect(href).toBeTruthy();
  const response = await page.request.get(href!);
  expect(response.ok()).toBe(true);
  const receipt = await response.json();
  expect(receipt.finality.commitment).toBe('finalized');
  expect(receipt.balanceEvidence.operatorFeeBps).toBe(25);
});
