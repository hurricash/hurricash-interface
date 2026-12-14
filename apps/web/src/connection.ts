import { createPoolRpc } from '@hurricash/sdk/rpc';
import { PUBLIC_SOLANA_RPC_ENDPOINTS } from '@hurricash/sdk/rpc-endpoints';
import { RpcRouteError } from '@hurricash/sdk/rpc-transport';
import { walletChainForGenesis } from '@hurricash/sdk/network';
import { isSolanaError, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR } from '@solana/kit';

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
const publicDefaults = useMainnetProxy
  ? [location.origin + '/rpc/mainnet', ...PUBLIC_SOLANA_RPC_ENDPOINTS.mainnet]
  : PUBLIC_SOLANA_RPC_ENDPOINTS.mainnet;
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
async function direct(path: string, url: BrowserRpc, init?: RequestInit) {
  const node = nodeAt(url);
  if (path === 'relay/config') return node.config();
  if (path === 'relayers') return node.directory();
  const [resource, id] = path.split('/');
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
  throw new Unavailable('Choose a Mainnet RPC.');
}
