import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openChainNote, parseChainNote } from '../src/chain-note';
import { makeBearerNote, readBearerNote } from '@hurricash/sdk/bearer-note';

const owner = '11111111111111111111111111111111';
const password = 'offline-test-password';

async function registerWalletAndPauseEncryption(page: Page) {
  await page.addInitScript((address) => {
    const account = {
      address,
      publicKey: new Uint8Array(32),
      chains: ['solana:devnet', 'solana:mainnet'],
      features: ['solana:signTransaction'],
    };
    window.addEventListener('wallet-standard:app-ready', (event) => {
      (event as CustomEvent).detail.register({
        version: '1.0.0',
        name: 'Note test wallet',
        icon: 'data:image/svg+xml,<svg/>',
        chains: account.chains,
        accounts: [account],
        features: {
          'standard:connect': {
            version: '1.0.0',
            connect: async () => ({ accounts: [account] }),
          },
          'standard:events': {
            version: '1.0.0',
            on: (_event: string, change: (update: { accounts: (typeof account)[] }) => void) => {
              const switchAccount = () => {
                const publicKey = new Uint8Array(32);
                publicKey[31] = 1;
                change({
                  accounts: [
                    { ...account, address: '11111111111111111111111111111112', publicKey },
                  ],
                });
              };
              window.addEventListener('switch-test-account', switchAccount);
              return () => window.removeEventListener('switch-test-account', switchAccount);
            },
          },
          'solana:signTransaction': {
            version: '1.0.0',
            signTransaction: async () => {
              throw Error('Creating a note must not request a wallet signature.');
            },
          },
        },
      });
    });
    // Release a real encryption job on demand so its pending state is observable.
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (job, options = []) {
      if (job?.kind !== 'create') return send.call(this, job, options);
      window.addEventListener('start-test-encryption', () => send.call(this, job, options), {
        once: true,
      });
    };
  }, owner);
}

test('the encrypted note can be prepared while pool reads are pending, without signing a deposit', async ({
  page,
  context,
}) => {
  await registerWalletAndPauseEncryption(page);
  let releaseReads!: () => void;
  const held = new Promise<void>((resolve) => {
    releaseReads = resolve;
  });
  const reads: string[] = [];
  await context.route('**/*', async (route) => {
    const req = route.request();
    if (!new URL(req.url()).pathname.startsWith('/v1/') && req.method() !== 'POST')
      return route.continue();
    reads.push(req.postDataJSON()?.method ?? new URL(req.url()).pathname);
    await held;
    await route.fulfill({
      status: 503,
      json: { error: 'Pool temporarily unavailable' },
    });
  });
  try {
    await page.goto('/pool?version=1');
    await page.getByLabel('Deposit method').selectOption('encrypted');
    const create = page.getByRole('button', { name: 'Create encrypted note' });
    const entry = page.getByLabel('Backup password');
    await expect(create).toBeDisabled();
    await expect(create).toHaveCSS('cursor', 'not-allowed');
    await expect(create).not.toHaveAttribute('aria-busy', 'true');
    await expect(create).toHaveAccessibleDescription('Connect your wallet to create a note.');
    await page.getByRole('button', { name: 'Connect wallet', exact: true }).click();
    await page.getByRole('button', { name: 'Connect Note test wallet' }).click();
    await entry.fill('123456789');
    await expect(create).toBeDisabled();
    await expect(create).toHaveAccessibleDescription(/at least 10 characters/i);
    await entry.fill(password);
    await expect.poll(() => reads.length).toBeGreaterThan(0);
    await expect(create).toBeEnabled();
    await create.click();
    const working = page.locator('.chain-form button[aria-busy="true"]');
    await expect(working).toBeDisabled();
    await expect(working).toHaveCSS('cursor', 'progress');
    await page.evaluate(() => window.dispatchEvent(new Event('start-test-encryption')));
    const save = page.getByRole('button', { name: 'Download encrypted note' });
    const sign = page.getByRole('button', { name: 'Sign deposit' });
    await expect(save).toBeEnabled();
    await expect(sign).toBeDisabled();
    const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
    const path = (await download.path())!;
    const note = parseChainNote(await readFile(path, 'utf8'));
    expect(note.depositor).toBe(owner);
    expect(note.pool).toBe('0.01');
    const { secret } = await openChainNote(note, password);
    expect(secret).toHaveLength(64);
    secret.fill(0);
    await expect(sign).toBeDisabled();
    await page.getByRole('button', { name: 'Withdraw', exact: true }).click();
    await page.getByLabel('Note backup file').setInputFiles(path);
    await entry.fill(password);
    await page.getByText('Convert encrypted backup', { exact: true }).click();
    const [portable] = await Promise.all([
      page.waitForEvent('download'), page.getByRole('button', { name: 'Export withdrawal note' }).click(),
    ]);
    const raw = await readFile((await portable.path())!, 'utf8');
    expect((await readBearerNote(raw.trimEnd())).commitment).toBe(note.commitment);
    await page.getByLabel('Withdrawal note', { exact: true }).fill(raw.trimEnd());
    await expect(page.getByLabel('Backup password')).toHaveCount(0);
    await expect(page.getByText('Withdrawal note for the 0.01 SOL pool.', { exact: true })).toBeVisible();
    expect(reads).not.toContain('sendTransaction');
  } finally {
    releaseReads();
  }
});

test('a bearer note survives wallet changes and imports offline with its network and checksum verified', async ({ page }) => {
  await registerWalletAndPauseEncryption(page);
  await page.route('**/v1/**', route => route.fulfill({ status: 503, json: { error: 'RPC offline' } }));
  await page.goto('/pool?version=1');
  await page.getByRole('button', { name: '50 SOL', exact: true }).click();
  await page.getByRole('button', { name: 'Create withdrawal note' }).click();
  const save = page.getByRole('button', { name: 'Download withdrawal note' });
  const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
  const raw = (await readFile((await download.path())!, 'utf8')).trimEnd();
  const header = await readBearerNote(raw);
  expect(header.pool).toBe('50');
  await page.getByRole('checkbox', { name: 'I have saved my note in a private place.' }).check();
  await page.getByRole('button', { name: 'Connect wallet', exact: true }).click();
  await page.getByRole('button', { name: 'Connect Note test wallet' }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('switch-test-account')));
  await expect(save).toBeEnabled();
  await expect(page.getByRole('checkbox', { name: 'I have saved my note in a private place.' })).toBeChecked();
  await page.getByRole('button', { name: 'Withdraw', exact: true }).click();
  const input = page.getByLabel('Withdrawal note', { exact: true });
  await input.fill(raw.slice(0, -1) + (raw.endsWith('1') ? '0' : '1'));
  await expect(page.getByText(/Could not read this note/)).toBeVisible();
  const other = await makeBearerNote(header.genesis === owner ? '11111111111111111111111111111112' : owner, '1');
  await input.fill(other.text);
  await expect(page.getByText(/belongs to a different network/)).toBeVisible();
  await page.getByRole('button', { name: '0.01 SOL', exact: true }).click();
  await page.getByLabel('Note backup file').setInputFiles({
    name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from(raw + '\r\n'),
  });
  await expect(page.getByText('Withdrawal note for the 50 SOL pool.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '50 SOL', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Backup password')).toHaveCount(0);
});

test('switching accounts cancels encryption and a timed-out worker can be retried', async ({
  page,
}) => {
  await registerWalletAndPauseEncryption(page);
  await page.route('**/v1/**', (route) =>
    route.fulfill({ status: 503, json: { error: 'RPC offline' } }),
  );
  await page.goto('/pool?version=1');
  await page.getByLabel('Deposit method').selectOption('encrypted');
  await page.getByRole('button', { name: 'Connect wallet', exact: true }).click();
  await page.getByRole('button', { name: 'Connect Note test wallet' }).click();
  await page.clock.install();

  const create = page.getByRole('button', { name: 'Create encrypted note' });
  const save = page.getByRole('button', { name: 'Download encrypted note' });
  const working = page.locator('.chain-form button[aria-busy="true"]');
  const entry = page.getByLabel('Backup password');
  await entry.fill(password);
  await create.click();
  await expect(working).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event('switch-test-account')));
  await expect(entry).toHaveValue('');
  await expect(create).toBeDisabled();
  await expect(working).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('start-test-encryption')));
  await expect(save).toHaveCount(0);

  await entry.fill(password);
  await entry.press('Enter');
  await expect(working).toBeDisabled();
  await page.clock.fastForward(120_001);
  await expect(page.getByRole('alert')).toContainText(/encryption timed out/i);
  await expect(create).toBeEnabled();
  await create.click();
  await expect(working).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event('start-test-encryption')));
  await expect(save).toBeEnabled();
  const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
  const note = parseChainNote(await readFile((await download.path())!, 'utf8'));
  expect(note.depositor).toBe('11111111111111111111111111111112');
  await expect(page.getByRole('alert')).toHaveCount(0);
});
