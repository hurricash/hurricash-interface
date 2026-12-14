import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import release from '../../../sdk/releases/devnet.json' with { type: 'json' };

const fixture = 'http://127.0.0.1:4175/tests/fixtures/withdrawal-recovery.html';
const genesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const relayer = 'BzDsfGBjuvan7hZjPVCkE79Qw9pTrzqqstphnqf78W69';
const recipient = 'GgBaCs3NCBuZN12kCJgAW63ydqohFkHEdfdEXBPzLHq';
const worker = 'CPepCTRkuEfExDGfih7N9hyqSNfVVD8LkW2jidJUn2h1';
const job = createHash('sha256').update(['HURRI', 'job', '1', genesis, relayer, '0.01', recipient, '10000', ''].join('/'))
  .update(Buffer.alloc(350, 1)).digest('hex');

test('shows the independent signer the spend record rent before allowing a wallet signature', async ({ page }) => {
  await page.route('https://worker.example/**', route => route.abort());
  await page.route('https://rpc.example/**', route => {
    const request = route.request().postDataJSON();
    return route.fulfill({ json: { jsonrpc: '2.0', id: request.id,
      result: request.method === 'getGenesisHash' ? (process.env.VITE_HC_GENESIS || release.genesis) : 929575 } });
  });
  await page.goto(fixture + '?wallet');
  await page.getByLabel('Proof submission').selectOption('prepared');
  await page.getByLabel('Sealed proof buffer').fill(worker);
  await page.getByLabel('Accepted verification session').fill(recipient);
  await page.getByLabel('Spend record funding').selectOption('wallet');
  await expect(page.getByText(/0\.000929575 SOL/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Submit withdrawal' })).toBeDisabled();
  await page.getByLabel('Spend record funding').selectOption('worker');
  await expect(page.getByRole('button', { name: 'Submit withdrawal' })).toBeEnabled();
});

test('a prepared session needs only its statement, even when proof sponsorship is unavailable', async ({ page }) => {
  const requests: { bytes: number; buffer: string | null; session: string | null }[] = [];
  await page.route('https://rpc.example/**', route => route.abort());
  await page.route('https://worker.example/**', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith('/estimate'))
      return route.fulfill({ status: 503, json: { error: 'Sponsorship unavailable.' } });
    requests.push({ bytes: request.postDataBuffer()?.length ?? 0,
      buffer: url.searchParams.get('buffer'), session: url.searchParams.get('session') });
    return route.fulfill({ status: 202, json: { state: 'submitted', signature: '1'.repeat(64), lastValidBlockHeight: 300 } });
  });
  await page.goto(fixture);
  const submit = page.getByRole('button', { name: 'Submit withdrawal' });
  await expect(submit).toBeDisabled();
  await page.getByLabel('Proof submission').selectOption('prepared');
  await expect(submit).toBeDisabled();
  await page.getByLabel('Sealed proof buffer').fill(worker);
  await page.getByLabel('Accepted verification session').fill(recipient);
  await submit.click();
  await expect(page.getByText('Transaction signature')).toBeVisible();
  await expect(submit).toBeDisabled();
  expect(requests).toEqual([{ bytes: 240, buffer: worker, session: recipient }]);
});

test('recovers a lost acknowledgement, retries only on request and tracks the same job after reload', async ({ page }) => {
  let submissions = 0;
  let polls = 0;
  await page.route('https://rpc.example/**', route => route.abort());
  await page.route('https://worker.example/**', async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path.endsWith('/estimate')) return route.fulfill({ json: {
      worker, feeBps: 30, feeLamports: '30000', eligible: submissions < 2,
    } });
    if (path === '/v1/withdrawals' && req.method() === 'POST') {
      submissions++;
      return route.abort('connectionreset');
    }
    if (path.endsWith('/' + job)) {
      polls++;
      return submissions < 2
        ? route.fulfill({ status: 404, json: { error: 'Unknown sponsored withdrawal.' } })
        : route.fulfill({ json: { job, state: 'verifying' } });
    }
    return route.abort();
  });
  await page.goto(fixture);
  await page.getByRole('button', { name: 'Submit withdrawal' }).click();
  await expect(page.getByText('The relayer has no record of this job yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Retry the same proof' }).click();
  await page.getByRole('button', { name: 'Check payout receipt' }).click();
  await expect(page.getByText('The relayer is verifying the withdrawal on Solana.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Submit withdrawal' })).toBeDisabled();
  expect(submissions).toBe(2);
  const entries = await page.evaluate(() =>
    Object.entries(localStorage).filter(([k]) => k.startsWith('hurri/sponsored-withdrawal/')),
  );
  expect(entries).toEqual([['hurri/sponsored-withdrawal/' + genesis + '/' + job,
    JSON.stringify({ relayer, endpoint: 'https://worker.example' })]]);
  const before = polls;
  await page.goto(fixture + '?restore&endpoint=https://other.example');
  await expect(page.getByText(job)).toHaveCount(0);
  await page.goto(fixture + '?restore&genesis=another-network');
  await expect(page.getByText(job)).toHaveCount(0);
  expect(polls).toBe(before);
  await page.goto(fixture + '?restore');
  await expect(page.getByText(job)).toBeVisible();
  await expect(page.getByText('The relayer is verifying the withdrawal on Solana.')).toBeVisible();
  await page.reload();
  await expect(page.getByText('The relayer is verifying the withdrawal on Solana.')).toBeVisible();
  await page.getByRole('button', { name: 'Remove from this browser' }).click();
  await expect(page.getByText(job)).toHaveCount(0);
  expect(submissions).toBe(2);
});

test('shows relayer milestones through rent recovery without presenting a chain receipt', async ({ page }) => {
  let row: { state: string; phase: string } = { state: 'verifying', phase: 'write_chunk_v1' };
  let polls = 0;
  await page.addInitScript(({ key, relayer }) => {
    localStorage.setItem(key, JSON.stringify({ relayer, endpoint: 'https://worker.example' }));
  }, { key: 'hurri/sponsored-withdrawal/' + genesis + '/' + job, relayer });
  await page.route('https://worker.example/**', route => {
    polls++;
    return route.fulfill({ json: { job, ...row } });
  });
  await page.clock.install();
  await page.goto(fixture + '?restore');
  const status = page.getByRole('status');
  await expect(status).toHaveText('The relayer is uploading your proof to Solana.');
  for (const [state, phase, message] of [
    ['verifying', 'begin_verification', 'The relayer is verifying the uploaded proof on Solana.'],
    ['verifying', 'advance_input_mmcs', 'The relayer is checking the commitments in your proof.'],
    ['verifying', 'advance_air', 'The relayer is checking that your proof satisfies the withdrawal rules.'],
    ['verifying', 'advance_reduction', 'The relayer is combining the proof’s claims for the final checks.'],
    ['verifying', 'advance_fri', 'The relayer is running the final proof checks.'],
    ['verifying', 'unrecognized server value', 'The relayer is verifying the withdrawal on Solana.'],
    ['submitted', 'accept_verification', 'The relayer is submitting the payout to Solana.'],
    ['finalized', 'accept_verification', 'The relayer reports a finalized payout.'],
    ['finalized', 'close_upload', 'The relayer reports a finalized payout and is reclaiming rent from its temporary accounts.'],
    ['finalized', 'rent_reclaimed', 'The relayer reports a finalized payout and has reclaimed its temporary account rent.'],
  ]) {
    row = { state, phase };
    await page.clock.fastForward(7100);
    await expect(status).toHaveText(message);
  }
  const lastPoll = polls;
  await page.clock.fastForward(21000);
  expect(polls).toBe(lastPoll);
  await expect(page.getByText(/Payout recorded in finalized slot/)).toHaveCount(0);
});

test('a stopped withdrawal keeps its reason even when the relayer closes accounts', async ({ page }) => {
  await page.addInitScript(({ key, relayer }) => localStorage.setItem(
    key, JSON.stringify({ relayer, endpoint: 'https://worker.example' }),
  ), { key: 'hurri/sponsored-withdrawal/' + genesis + '/' + job, relayer });
  await page.route('https://worker.example/**', route => route.fulfill({ json: {
    job, state: 'stopped', phase: 'rent_reclaimed', reason: 'Relayer terms changed.',
  } }));
  await page.goto(fixture + '?restore');
  await expect(page.getByRole('status')).toHaveText('Relayer terms changed.');
  await expect(page.getByText(/a finalized payout/)).toHaveCount(0);
});
