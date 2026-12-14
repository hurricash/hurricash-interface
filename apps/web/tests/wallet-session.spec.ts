import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const connect = (page: Page) => page.getByRole('button', { name: 'Connect wallet', exact: true });
const disconnect = (page: Page) => page.getByRole('button', { name: 'Disconnect', exact: true });
const choose = (page: Page, name: string) =>
  page.getByRole('button', { name: 'Connect ' + name, exact: true });

test.beforeEach(async ({ context }) => {
  await context.route('**/v1/**', (route) =>
    route.fulfill({ status: 503, json: { error: 'RPC offline' } }),
  );
  await context.addInitScript(() => {
    window.addEventListener('wallet-standard:app-ready', (event) => {
      const registry = (event as CustomEvent).detail;
      function register(name: string) {
        const account = {
          address: '11111111111111111111111111111111',
          publicKey: new Uint8Array(32),
          chains: ['solana:devnet', 'solana:mainnet', 'solana:localnet'],
          features: ['solana:signTransaction'],
        };
        const wallet = {
          name,
          version: '1.0.0',
          chains: account.chains,
          accounts: [] as (typeof account)[],
          features: {
            'standard:connect': {
              version: '1.0.0',
              async connect(options?: { silent?: boolean }) {
                const kind = options?.silent ? 'silent' : 'manual';
                sessionStorage.setItem(
                  'attempts',
                  (sessionStorage.getItem('attempts') ?? '') + kind + ' ' + name + ',',
                );
                if (options?.silent && sessionStorage.getItem('revoked')) return { accounts: [] };
                if (name === 'Waiting') {
                  await new Promise((resolve) =>
                    window.addEventListener('finish-connecting', resolve, { once: true }),
                  );
                }
                wallet.accounts = [account];
                return { accounts: wallet.accounts };
              },
            },
            'standard:events': {
              version: '1.0.0',
              on(_: string, change: (event: { accounts: unknown[] }) => void) {
                const revoke = () => change({ accounts: [] });
                window.addEventListener('revoke', revoke);
                return () => window.removeEventListener('revoke', revoke);
              },
            },
            'solana:signTransaction': {
              version: '1.0.0',
              async signTransaction() {
                sessionStorage.setItem('requested-signature', name);
                throw Error();
              },
            },
          },
        };
        const unregister = registry.register(wallet);
        window.addEventListener('uninstall-' + name, unregister, { once: true });
      }
      register('First');
      register('Waiting');
      if (sessionStorage.getItem('late')) {
        window.addEventListener('install-wallet', () => register('Second'), { once: true });
      } else register('Second');
    });
  });
});

test('one accessible picker restores only the selected wallet, even if it registers late', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/pool');
  await expect(connect(page)).toHaveCount(1);
  await expect(choose(page, 'First')).toHaveCount(0);
  await connect(page).click();
  const picker = page.getByRole('dialog', { name: 'Connect wallet' });
  await expect(picker).toBeVisible();
  await expect(choose(page, 'First')).toBeVisible();
  await expect(picker).toHaveCSS('opacity', '1');
  const audit = await new AxeBuilder({ page }).include('dialog').analyze();
  expect(
    audit.violations.map((v) => v.nodes.map((node) => [node.target, node.failureSummary])),
  ).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(connect(page)).toBeFocused();
  await connect(page).click();
  await choose(page, 'Second').click();
  await expect(disconnect(page)).toBeVisible();
  await expect(picker).toHaveCount(0);
  await page.evaluate(() => sessionStorage.setItem('late', '1'));
  await page.reload();
  await expect(connect(page)).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('install-wallet')));
  await expect(disconnect(page)).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('attempts'))).toBe(
    'manual Second,silent Second,',
  );
  expect(await page.evaluate(() => sessionStorage.getItem('requested-signature'))).toBeNull();
  await disconnect(page).click();
  await page.reload();
  await page.evaluate(() => window.dispatchEvent(new Event('install-wallet')));
  await expect(connect(page)).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('attempts'))).toBe(
    'manual Second,silent Second,',
  );
});

test('a late approval cannot replace a new selection and disconnect clears other tabs', async ({
  page,
  context,
}) => {
  await page.goto('/pool');
  await connect(page).click();
  await choose(page, 'Waiting').click();
  await page.getByRole('button', { name: 'Choose another wallet' }).click();
  await choose(page, 'First').click();
  await expect(disconnect(page)).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('finish-connecting')));
  const other = await context.newPage();
  await other.goto('/relayers');
  await expect(disconnect(other)).toBeVisible();
  expect(await other.evaluate(() => sessionStorage.getItem('attempts'))).toBe('silent First,');
  await disconnect(other).click();
  await expect(connect(page)).toBeVisible();
});

test('revoked access, account removal and an uninstalled wallet clear the active session', async ({
  page,
}) => {
  await page.goto('/pool');
  await connect(page).click();
  await choose(page, 'First').click();
  await expect(disconnect(page)).toBeVisible();
  await page.evaluate(() => sessionStorage.setItem('revoked', '1'));
  await page.reload();
  await expect(connect(page)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem('attempts'))).toBe(
    'manual First,silent First,',
  );
  for (const event of ['revoke', 'uninstall-First']) {
    await connect(page).click();
    await choose(page, 'First').click();
    await expect(disconnect(page)).toBeVisible();
    await page.evaluate((name) => window.dispatchEvent(new Event(name)), event);
    await expect(connect(page)).toBeVisible();
    await page.reload();
    await expect(connect(page)).toBeVisible();
  }
});
