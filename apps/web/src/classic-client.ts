import { address, signature } from '@solana/kit';
import { bytesToHex, hexToBytes, pool, type PoolId } from '@hurricash/sdk';
import type { Quote } from '@hurricash/sdk/relayers';
import { assertClassicRelease, classicContext, classicReceipt, type ClassicPin } from '@hurricash/classic/chain';
import { nodeAt, type BrowserRpc } from './connection';
import { workerUrl } from './relayer-health';

export type Tracking = {
  genesis: string;
  id: PoolId;
  recipient: string;
  feeRecipient: string;
  fee: string;
  nullifier: string;
  expiry: number;
  signature?: string;
};
export function restoreTracking(genesis: string): Tracking | null {
  try {
    const stored = localStorage.getItem('hurri/v2/payout/' + genesis);
    if (!stored) return null;
    const p = JSON.parse(stored);
    if (
      p.genesis !== genesis ||
      pool(p.id).id !== p.id ||
      !/^[0-9a-f]{64}$/.test(p.nullifier) ||
      !/^(0|[1-9][0-9]{0,16})$/.test(p.fee) ||
      !Number.isSafeInteger(p.expiry) ||
      p.expiry < 1
    )
      return null;
    address(p.recipient);
    address(p.feeRecipient);
    if (p.signature) signature(p.signature);
    return p;
  } catch {
    return null;
  }
}
export function rememberPayout(genesis: string, pending: Tracking | null) {
  try {
    if (pending) localStorage.setItem('hurri/v2/payout/' + genesis, JSON.stringify(pending));
    else localStorage.removeItem('hurri/v2/payout/' + genesis);
  } catch {
    /* A tab with storage disabled can still confirm using RPC. */
  }
}
export async function checkPayout(rpc: BrowserRpc, pin: ClassicPin, p: Tracking) {
  const node = nodeAt(rpc),
    ctx = await classicContext(p.genesis, p.id);
  const paid = await classicReceipt(node, ctx, hexToBytes(p.nullifier));
  if (paid) {
    await assertClassicRelease(node, pin);
    if (paid.recipient !== p.recipient || paid.feeRecipient !== p.feeRecipient || paid.feeLamports !== p.fee)
      throw Error('This note has a finalized payout with different terms.');
    return { state: 'finalized', slot: paid.settlementSlot } as const;
  }
  if (p.signature && (await node.receipt(p.signature)).state === 'failed')
    return { state: 'failed' } as const;
  if ((await node.config()).slot > p.expiry) return { state: 'expired' } as const;
  return { state: 'pending' } as const;
}

export async function sendClassicPayout(quote: Quote, p: Tracking, root: Uint8Array, proof: Uint8Array) {
  const reply = await fetch(workerUrl(quote, '/v2/withdrawals'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    signal: AbortSignal.timeout(45000),
    body: JSON.stringify({
      pool: p.id,
      recipient: p.recipient,
      feeRecipient: p.feeRecipient,
      feeLamports: p.fee,
      expirySlot: p.expiry,
      root: bytesToHex(root),
      nullifier: p.nullifier,
      proof: bytesToHex(proof),
    }),
  });
  if (!reply.ok)
    throw Error('The relayer did not accept the request. Check the payout on Solana before retrying.');
  const row = await reply.json();
  if (reply.status === 200 && row.state === 'finalized') return null;
  if (
    reply.status !== 202 ||
    !['submitted', 'submission_unknown'].includes(row.state) ||
    !Number.isSafeInteger(row.lastValidBlockHeight)
  )
    throw Error('Invalid v2 submission acknowledgement.');
  return signature(row.signature);
}
