import { expect, test } from '@playwright/test';

test('internal routes share one document, including history and section links', async ({
  page,
}) => {
  const documents: string[] = [];
  const errors: string[] = [];
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      documents.push(new URL(request.url()).pathname);
    }
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Open pools', exact: true }).click();
  await expect(page).toHaveTitle('SOL pools · Hurricash');
  const navigation = page.getByRole('navigation', { name: 'Main navigation' });
  await navigation.getByRole('link', { name: 'How it works' }).click();
  await expect(page.locator('#how-it-works')).toBeInViewport();
  await expect(page).toHaveURL(/\/#how-it-works$/);
  await navigation.getByRole('link', { name: 'Relayers' }).click();
  await expect(page).toHaveTitle('Relayers · Hurricash');
  await navigation.getByRole('link', { name: 'Documentation' }).click();
  const guides = page.getByRole('navigation', { name: 'Documentation', exact: true });
  await guides.getByRole('link', { name: 'Implementation plan' }).click();
  await expect(page).toHaveURL(/\/docs\/plan$/);
  await expect(page.locator('#article')).toBeFocused();
  await page.getByRole('link', { name: 'Host the web client' }).click();
  await expect(page.locator('#public-frontend')).toBeInViewport();
  await page.goBack();
  await expect(page).toHaveURL(/\/docs\/plan$/);
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Getting started with Hurricash',
  );
  await page.goForward();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('SOL pool implementation plan');
  await page.getByRole('link', { name: 'Hurricash home' }).click();
  await expect(page).toHaveTitle('Hurricash · Private transactions');
  await expect(page.locator('.brand-intro')).toHaveCount(0);
  expect(documents).toEqual(['/']);
  expect(errors).toEqual([]);
});

test('a mobile documentation deep link opens directly and navigates without reloading', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const documents: string[] = [];
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame())
      documents.push(request.url());
  });
  await page.goto('/docs/plan#quantum-security-and-recovery-decisions');
  await expect(page.locator('#quantum-security-and-recovery-decisions')).toBeInViewport();
  await page.getByRole('combobox', { name: 'Page', exact: true }).selectOption('status');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Stack status');
  const budgetLink = page.getByRole('link', { name: 'Earlier deployment estimate', exact: true });
  const budget = await page.request.get(
    await budgetLink.evaluate((a: HTMLAnchorElement) => a.href),
  );
  expect(budget.ok()).toBe(true);
  const { mainnetDeployment } = await budget.json();
  expect(mainnetDeployment.frontend.onchainLamports).toBe(0);
  expect(mainnetDeployment.denominationsSOL).toEqual(['0.1', '1', '10', '25', '50', '100']);
  await page.getByRole('link', { name: 'Open Hurricash', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Private transactions.', level: 1 }),
  ).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Stack status');
  await page.getByRole('link', { name: 'Open pools', exact: true }).click();
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page
    .getByRole('navigation', { name: 'Mobile navigation' })
    .getByRole('link', { name: 'Relayers' })
    .click();
  await expect(page).toHaveURL(/\/relayers$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Relayers.');
  await expect(page.getByRole('button', { name: 'Open menu' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('SOL pools.');
  expect(documents).toHaveLength(1);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('SOL pools.');
  expect(documents).toHaveLength(2);
});
