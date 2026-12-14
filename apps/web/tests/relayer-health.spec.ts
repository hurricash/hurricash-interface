import { test, expect } from '@playwright/test';
import { classicMainnetGenesis, classicProgram } from '@hurricash/classic/chain';
import { checkClassicWorker, RelayerHealthError } from '../src/relayer-health';

const pin = {
  genesis: classicMainnetGenesis, slot: 20, sha256: 'a'.repeat(64), authority: null,
  registry: { slot: 10, sha256: 'b'.repeat(64), authority: null },
};
const quote = {
  genesis: pin.genesis, registry: 'registry', relayer: 'operator', worker: 'worker',
  feeBps: 30, denominationLamports: '100000000', feeLamports: '300000', recipientLamports: '99700000',
  endpoint: 'https://relayer.example/worker/',
};
const healthy = {
  genesis: pin.genesis, available: true, worker: quote.worker, record: quote.relayer,
  classic: { program: classicProgram, ...pin },
};
const original = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = original; });

test('transient errors only retry the selected public health URL without sending private data', async () => {
  const calls: number[] = [];
  globalThis.fetch = async (input, init) => {
    expect(String(input)).toBe('https://relayer.example/worker/health');
    expect(init?.method ?? 'GET').toBe('GET');
    expect(init?.body).toBeUndefined();
    expect(init?.credentials).toBe('omit');
    expect(init?.referrerPolicy).toBe('no-referrer');
    expect(init?.redirect).toBe('error');
    calls.push(Date.now());
    if (calls.length === 1) return new Response('', { status: 429, headers: { 'Retry-After': '1' } });
    if (calls.length === 2) throw new TypeError('offline');
    return Response.json(healthy);
  };
  await checkClassicWorker(quote, pin, new AbortController().signal);
  expect(calls).toHaveLength(3);
  expect(calls[1] - calls[0]).toBeGreaterThanOrEqual(980);
});

test('a persistent outage is bounded, with no retries for access errors or long cooldowns', async () => {
  for (const [status, attempts, retryAfter] of [[502, 3, ''], [403, 1, ''], [404, 1, ''], [429, 1, '60']] as const) {
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return new Response('Sensitive upstream details', { status, headers: { 'Retry-After': retryAfter } });
    };
    await expect(checkClassicWorker(quote, pin, new AbortController().signal))
      .rejects.toThrow(`Relayer check failed (HTTP ${status}).`);
    expect(calls).toBe(attempts);
  }
});

test('a successful HTTP response still requires a ready worker and exact network, identity and release', async () => {
  for (const invalid of [
    null, {}, { ...healthy, available: false }, { ...healthy, available: 'true' },
    { ...healthy, genesis: 'another ledger' }, { ...healthy, record: 'other' }, { ...healthy, worker: 'other' },
    { ...healthy, classic: { ...healthy.classic, program: 'other' } },
    { ...healthy, classic: { ...healthy.classic, sha256: 'c'.repeat(64) } },
    { ...healthy, classic: { ...healthy.classic, authority: 'other' } },
    { ...healthy, classic: { ...healthy.classic, registry: { ...pin.registry, slot: 11 } } },
  ]) {
    let calls = 0;
    globalThis.fetch = async () => { calls++; return Response.json(invalid); };
    await expect(checkClassicWorker(quote, pin, new AbortController().signal))
      .rejects.toBeInstanceOf(RelayerHealthError);
    expect(calls).toBe(1);
  }
  globalThis.fetch = async () => new Response('<html>not a worker</html>');
  await expect(checkClassicWorker(quote, pin, new AbortController().signal)).rejects.toThrow(/invalid health/);
});

test('changing the selection cancels the previous check before any further requests', async () => {
  let calls = 0;
  const controller = new AbortController();
  globalThis.fetch = async () => {
    calls++;
    setTimeout(() => controller.abort(), 25);
    return new Response('', { status: 503 });
  };
  await expect(checkClassicWorker(quote, pin, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  await expect(checkClassicWorker(quote, pin, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(calls).toBe(1);
});
