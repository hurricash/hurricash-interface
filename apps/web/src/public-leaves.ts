import type { BrowserRpc } from './connection';
import { hexToBytes, type PoolId } from '@hurricash/sdk';
import { WitnessBuilder } from '@hurricash/sdk/witness';
import { createPoolRpc } from '@hurricash/sdk/rpc';
const size = 512;
export async function witnessFor(
  genesis: string,
  id: PoolId,
  commitment: Uint8Array,
  count: number,
  root: string,
  rpcUrl: BrowserRpc | null,
  observedSlot: number,
) {
  if (!Number.isInteger(count) || count <= 0 || count > 2 ** 20)
    throw new Error('Invalid finalized leaf count.');
  const tree = new WitnessBuilder(commitment);
  const rpc = rpcUrl ? createPoolRpc(rpcUrl, genesis) : null;
  // Complete pages are immutable in a finalized tree. The cache holds only public data.
  let cache: Cache | undefined;
  try {
    cache = await caches.open('hurricash-public-pages-v1');
  } catch {}
  for (let from = 0; from < count; from += size) {
    const limit = Math.min(size, count - from);
    const key = new URL(
      '/.hurricash/pages/' + genesis + '/' + id + '/' + from,
      self.location.origin,
    ).href;
    let page: string[] | undefined;
    if (limit === size && cache) {
      try {
        const hit = await cache.match(key);
        if (hit) page = await hit.json();
      } catch {}
    }
    if (!Array.isArray(page) || page.length !== limit) {
      let body;
      if (rpc) body = await rpc.leaves(id, from, limit, observedSlot);
      else {
        const res = await fetch('/v1/pools/' + id + '/leaves?from=' + from + '&limit=' + limit, {
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) throw new Error('The finalized commitment index is unavailable.');
        body = await res.json();
      }
      page = body.commitments;
      if (body.from !== from || !Array.isArray(page) || page.length !== limit)
        throw new Error('The commitment index is catching up. Please try again.');
      if (cache && limit === size) {
        try {
          await cache.put(key, new Response(JSON.stringify(page)));
        } catch {}
      }
    }
    for (const hex of page) tree.append(hexToBytes(hex));
  }
  try {
    return tree.finish(root);
  } catch (e) {
    if (cache) await caches.delete('hurricash-public-pages-v1').catch(() => {});
    throw e;
  }
}
