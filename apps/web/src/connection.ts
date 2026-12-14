import { hexToBytes, pool } from '@hurricash/sdk';
import { createPoolRpc } from '@hurricash/sdk/rpc';
import { PUBLIC_SOLANA_RPC_ENDPOINTS } from '@hurricash/sdk/rpc-endpoints';
import { RpcRouteError } from '@hurricash/sdk/rpc-transport';
import { chainPool, entryAddress, poolProgram } from '@hurricash/sdk/chain';
import { walletChainForGenesis } from '@hurricash/sdk/network';
import { formatUnits, rateFee, registryAddress } from '@hurricash/sdk/relayers';
import { address, isSolanaError, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR } from '@solana/kit';
import { qualificationConfig, type PoolConfig } from './devnet-qualification';
import { checkDevnetDepositFundingForPool, readAdmission, verifyDevnetAdmission } from '@hurricash/sdk/devnet-admission';
import type { PoolId } from '@hurricash/sdk';

declare const __HC_GENESIS__: string;
export const deploymentGenesis = __HC_GENESIS__;
const key = 'hurri/rpc/' + deploymentGenesis;
export class Unavailable extends Error {}
export function endpointUrl(value: string) {
  const url = new URL(value);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.hash
  )
    throw new Error('Use an HTTPS RPC endpoint or HTTP on loopback.');
  return url.href;
}
export type BrowserRpc = string | readonly string[];

let savedValue: string | null = null;
let savedChoice: BrowserRpc | null = null;
export function customEndpoint(): BrowserRpc | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw === savedValue) return savedChoice;
    let choice: BrowserRpc | null = null;
    if (raw?.startsWith('[')) {
      const urls: unknown = JSON.parse(raw);
      if (!Array.isArray(urls) || !urls.length || !urls.every((v) => typeof v === 'string')) return null;
      choice = urls.map(endpointUrl);
    } else if (raw) choice = endpointUrl(raw);
    savedValue = raw;
    savedChoice = choice;
    return choice;
  } catch {
    return null;
  }
}

const chain = walletChainForGenesis(deploymentGenesis);
const useMainnetProxy = chain === 'solana:mainnet' && !import.meta.env.VITE_HC_RPC_URL &&
  typeof location !== 'undefined' && location.origin === 'https://hurri.cash';
const publicDefaults = chain === 'solana:devnet' ? PUBLIC_SOLANA_RPC_ENDPOINTS.devnet
  : useMainnetProxy ? [location.origin + '/rpc/mainnet', ...PUBLIC_SOLANA_RPC_ENDPOINTS.mainnet]
  : chain === 'solana:mainnet' ? PUBLIC_SOLANA_RPC_ENDPOINTS.mainnet : null;
const defaultEndpoint = import.meta.env.VITE_HC_RPC_URL
  ? endpointUrl(import.meta.env.VITE_HC_RPC_URL)
  : publicDefaults;

export function activeEndpoint(): BrowserRpc | null {
  return customEndpoint() ?? defaultEndpoint;
}

export function defaultRpcDescription() {
  if (useMainnetProxy)
    return 'Leave both fields blank to use Helius through hurri.cash. If it is unavailable, requests go directly to PublicNode, Pocket or Tatum.';
  if (typeof defaultEndpoint === 'string') return 'Leave both fields blank to use ' + new URL(defaultEndpoint).host + '.';
  if (!defaultEndpoint) return 'Leave both fields blank to use the deployment gateway.';
  const hosts = defaultEndpoint.map((url) => new URL(url).host);
  if (hosts.length === 1) return 'Leave both fields blank to use ' + hosts[0] + '.';
  return 'Leave both fields blank for automatic selection across ' + hosts.join(', ') + '.';
}
export async function selectEndpoint(input: string, backups: string = '') {
  const primary = input.trim();
  const others = backups.split(/\r?\n/).map((row) => row.trim()).filter(Boolean);
  if (!primary) {
    if (others.length) throw new Error('Enter a primary RPC URL before adding backups.');
    localStorage.removeItem(key);
    return;
  }
  const urls = [...new Set([primary, ...others].map(endpointUrl))];
  const selected = urls.length === 1 ? urls[0] : urls;
  await createPoolRpc(selected, deploymentGenesis).checkNetwork();
  localStorage.setItem(key, urls.length === 1 ? urls[0] : JSON.stringify(urls));
}
let client: ReturnType<typeof createPoolRpc> | undefined;
let currentUrl: BrowserRpc | undefined;
export function nodeAt(url: BrowserRpc) {
  if (!client || currentUrl !== url) {
    client = createPoolRpc(url, deploymentGenesis, { preferFirst: useMainnetProxy && url === defaultEndpoint });
    currentUrl = url;
  }
  return client;
}
export async function finalizedDepositEntry(id: PoolId, commitment: string, minSlot: number) {
  const bytes = hexToBytes(commitment);
  const rpc = activeEndpoint();
  if (rpc) return nodeAt(rpc).depositEntry(id, bytes, BigInt(minSlot));
  const record = await api<{ entry: string; depositor: string; index: number; observedSlot: number } | null>(
    'pools/' + id + '/entries/' + commitment + '?minContextSlot=' + minSlot);
  if (record === null) return null;
  const { key } = await chainPool(deploymentGenesis, id);
  if (record.entry !== await entryAddress(key, bytes) || !Number.isSafeInteger(record.index) || record.index < 0 ||
    record.index >= 2 ** 20 || !Number.isSafeInteger(record.observedSlot) || record.observedSlot < minSlot)
    throw Error('The gateway returned an invalid finalized deposit entry.');
  address(record.depositor);
  return record;
}
async function direct(path: string, url: BrowserRpc, init?: RequestInit) {
  const node = nodeAt(url);
  if (path === 'relay/config') {
    const cfg = qualificationConfig(await node.config(
      import.meta.env.VITE_HC_WALLET_CHAIN || undefined,
      import.meta.env.VITE_HC_FIXTURE_DEPOSITOR || null,
    ), url, import.meta.env.VITE_HC_DEVNET_DEPOSITOR);
    if (import.meta.env.VITE_HC_DEVNET_ADMISSION) {
      if (!cfg.devnetDepositor) throw new Error('Missing Devnet deployment configuration.');
      try {
        const admission = readAdmission(import.meta.env.VITE_HC_DEVNET_ADMISSION);
        await verifyDevnetAdmission(url, admission, cfg.slot);
        return { ...cfg, publicDevnetProofBytes: admission.proofBytes };
      } catch (e) {
        return { ...cfg, devnetReleaseIssue: e instanceof Error ? e.message : 'Could not verify the Devnet release.' };
      }
    }
    return cfg;
  }
  if (path === 'pools') return node.pools();
  if (path === 'relayers') return node.directory();
  const [resource, id, action, operator] = path.split('/');
  if (resource === 'pools' && action === 'quotes' && operator)
    return node.quote(pool(id).id, operator);
  if (resource === 'transactions' && id) return node.receipt(id);
  if (path === 'transactions' && init?.method === 'POST' && init.body instanceof Uint8Array)
    return node.submit(init.body);
  throw new Error('This operation is unavailable through direct RPC.');
}
const reads = new Map<string, Promise<unknown>>();

async function readDirect(path: string, url: BrowserRpc) {
  const key = JSON.stringify([url, path]);
  const existing = reads.get(key);
  if (existing) return existing;
  const request = direct(path, url);
  reads.set(key, request);
  try {
    return await request;
  } finally {
    reads.delete(key);
  }
}

export function pollAfterRead(read: () => Promise<void>, delay: number) {
  let stopped = false;
  let timer: number | undefined;
  async function tick() {
    try { await read(); }
    finally { if (!stopped) timer = window.setTimeout(tick, delay); }
  }
  void tick();
  return () => { stopped = true; window.clearTimeout(timer); };
}

export async function checkDevnetDepositFunding(cfg: PoolConfig, id: PoolId, signing = false,
  independent?: { payer: string; depositor: string }) {
  const rpc = activeEndpoint();
  if (!cfg.publicDevnetProofBytes || !cfg.devnetDepositor || !rpc)
    throw Error('Public Devnet deposits are unavailable.');
  const admission = readAdmission(import.meta.env.VITE_HC_DEVNET_ADMISSION);
  if (signing) await verifyDevnetAdmission(rpc, admission, cfg.slot, true);
  if (independent) {
    const { quoteIndependentDevnetWithdrawal } = await import('@hurricash/sdk/independent-admission');
    const quote = await quoteIndependentDevnetWithdrawal(rpc, independent.payer, admission.proofBytes, cfg.slot,
      independent.payer === independent.depositor ? pool(id).lamports : 0n);
    if (!quote.ready) throw Error('The withdrawal payer needs ' +
      formatUnits(BigInt(quote.minimumBalanceLamports), 9) + ' SOL for this estimate.');
    return;
  }
  await checkDevnetDepositFundingForPool(nodeAt(rpc), admission, id, cfg.slot);
}

export async function checkDevnetWithdrawalRelease(rpc: BrowserRpc, slot: number) {
  const admission = readAdmission(import.meta.env.VITE_HC_DEVNET_ADMISSION);
  await verifyDevnetAdmission(rpc, admission, slot, true);
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const url = activeEndpoint();
  if (url) {
    try {
      return (await (init ? direct(path, url, init) : readDirect(path, url))) as T;
    } catch (e) {
      if (e instanceof RpcRouteError && e.kind === 'genesis')
        throw new Error('RPC genesis does not match this deployment.');
      if (
        (e instanceof RpcRouteError && e.retryable) ||
        e instanceof TypeError ||
        (e instanceof DOMException &&
          ['TimeoutError', 'AbortError', 'NetworkError'].includes(e.name)) ||
        isSolanaError(e, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR)
      )
        throw new Unavailable('The selected RPC is unavailable.');
      throw e;
    }
  }
  if (import.meta.env.VITE_HC_DEVNET_DEPOSITOR)
    throw new Error('Choose an HTTPS RPC for the public Devnet qualification site.');
  let res: Response;
  try {
    res = await fetch('/v1/' + path, { ...init, signal: AbortSignal.timeout(12000) });
  } catch {
    throw new Unavailable('The gateway is unavailable.');
  }
  if (!res.headers.get('content-type')?.includes('application/json'))
    throw new Unavailable('The gateway is unavailable.');
  const body = await res.json();
  if (res.status >= 500 || res.status === 429)
    throw new Unavailable(body.error ?? 'The gateway is temporarily unavailable.');
  if (!res.ok) throw new Error(body.error ?? 'The gateway could not complete the request.');
  const config = path === 'relay/config';
  const quote = /^pools\/([^/]+)\/quotes\/([^/]+)$/.exec(path);
  if (config || path === 'pools' || path === 'relayers' || quote) {
    if (body?.genesis !== deploymentGenesis)
      throw new Error('The gateway genesis does not match this deployment.');
    if (config) {
      const chain = walletChainForGenesis(deploymentGenesis);
      const fixture = import.meta.env.VITE_HC_FIXTURE_DEPOSITOR || null;
      if (
        body.chain !== chain ||
        body.poolProgram !== poolProgram ||
        body.privateSettlementEnabled !== false || body.devnetDepositor != null || body.publicDevnetProofBytes != null || body.devnetReleaseIssue != null ||
        (body.localDepositAccount ?? null) !== fixture ||
        (fixture && chain !== 'solana:localnet') ||
        (import.meta.env.VITE_HC_WALLET_CHAIN && import.meta.env.VITE_HC_WALLET_CHAIN !== chain)
      )
        throw new Error('The gateway configuration does not match this release.');
    }
    if (
      (path === 'relayers' || quote) &&
      body.registry !== (await registryAddress(deploymentGenesis))
    )
      throw new Error('The relayer registry does not match this deployment.');
    if (path === 'relayers') {
      // Earlier gateways returned active mint-backed registries without a phase field.
      if (!body.stakingMode) body.stakingMode = body.mint ? 'required' : 'uninitialized';
      if (body.stakingMode === 'bootstrap') {
        const dev = address(body.bootstrapOperator);
        if (
          dev === '11111111111111111111111111111111' ||
          !Array.isArray(body.operators) ||
          body.operators.some(
            (operator: { operator: string; eligible: boolean }) =>
              operator.eligible && operator.operator !== dev,
          )
        )
          throw new Error('The bootstrap operator does not match the registry.');
      } else if (body.bootstrapOperator != null) {
        throw new Error('Unexpected bootstrap operator for the current phase.');
      }
      const hasReserve =
        typeof body.reserveLamports === 'string' && /^[1-9]\d*$/.test(body.reserveLamports);
      if (body.stakingMode === 'required') {
        if (
          !body.mint ||
          !body.tokenProgram ||
          !Number.isInteger(body.decimals) ||
          body.decimals < 0 ||
          body.decimals > 15 ||
          !hasReserve ||
          body.requiredStake !== 2000
        )
          throw new Error('The HURRI staking configuration is invalid.');
      } else if (
        !(body.stakingMode === 'bootstrap' || body.stakingMode === 'uninitialized') ||
        body.mint !== null ||
        body.tokenProgram !== null ||
        body.decimals !== null ||
        (body.stakingMode === 'bootstrap'
          ? !hasReserve || body.requiredStake !== 0
          : body.reserveLamports !== null)
      ) {
        throw new Error('The registration phase is invalid.');
      }
    }
    if (quote) {
      const amount = pool(quote[1]).lamports;
      const fee = rateFee(amount, body.feeBps);
      if (
        body.relayer !== quote[2] ||
        body.denominationLamports !== String(amount) ||
        body.feeLamports !== String(fee) ||
        body.recipientLamports !== String(amount - fee)
      )
        throw new Error('The relayer quote does not match the selected pool.');
    }
  }
  return body as T;
}
