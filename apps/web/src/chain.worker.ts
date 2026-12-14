import type { BrowserRpc } from './connection';
import { witnessFor } from './public-leaves';
import {
  bytesToHex,
  hexToBytes,
  intent,
  join,
  payoutBytes,
  publicKey,
  type PoolId,
} from '@hurricash/sdk';
import { makeChainNote, openChainNote, parseChainNote } from './chain-note';
import { encodeBearerNote, openBearerNote } from '@hurricash/sdk/bearer-note';
import { operationError } from './protocol';
export type ChainJob =
  | { kind: 'create'; genesis: string; pool: PoolId; owner: string; password: string }
  | { kind: 'export'; backup: string; password: string }
  | {
      kind: 'prove';
      backup: string;
      password: string;
      recipient: string;
      feeRecipient: string;
      feeLamports: string;
      count: number;
      root: string;
      rpcUrl: BrowserRpc | null;
      observedSlot: number;
      expiry: number;
    };
async function run(job: ChainJob) {
  if (job.kind === 'create') return makeChainNote(job.genesis, job.pool, job.owner, job.password);
  if (job.kind === 'export') {
    const note = parseChainNote(job.backup);
    const { secret } = await openChainNote(note, job.password);
    try {
      return { text: encodeBearerNote(note.genesis, note.pool, secret) };
    } finally {
      secret.fill(0);
    }
  }
  async function openBackup(backup: string, password: string) {
    if (!backup.trimStart().startsWith('{')) return openBearerNote(backup);
    const note = parseChainNote(backup);
    return { genesis: note.genesis, pool: note.pool, ...await openChainNote(note, password) };
  }
  const { genesis, pool, secret, context, nullifier, commitment } = await openBackup(job.backup, job.password);
  try {
    const { index, path } = await witnessFor(
      genesis,
      pool,
      commitment,
      job.count,
      job.root,
      job.rpcUrl,
      job.observedSlot,
    );
    const root = hexToBytes(job.root);
    const to = publicKey(job.recipient),
      payout = payoutBytes(
        to,
        publicKey(job.feeRecipient),
        BigInt(job.feeLamports),
        BigInt(job.expiry),
      );
    const wasm = await import('./wasm/hurricash.js');
    await wasm.default();
    const packet = wasm.make_proof(secret, context, index, join(...path), payout);
    if (
      bytesToHex(packet.subarray(48, 96)) !== bytesToHex(intent(context, root, nullifier, payout))
    )
      throw new Error('The proof does not authorize this recipient.');
    wasm.verify_packet(packet);
    return { packet, root: job.root, expiry: job.expiry };
  } finally {
    secret.fill(0);
  }
}
self.onmessage = async (e: MessageEvent<ChainJob>) => {
  try {
    const result = await run(e.data);
    self.postMessage(
      { result },
      { transfer: 'packet' in result && result.packet ? [result.packet.buffer as ArrayBuffer] : [] },
    );
  } catch (e) {
    self.postMessage({ error: operationError(e) });
  }
};
