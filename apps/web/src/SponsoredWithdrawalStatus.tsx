import { useEffect, useState } from 'react';
import { signature } from '@solana/kit';
import { bytesToHex, join } from '@hurricash/sdk';
import type { Directory, Quote } from '@hurricash/sdk/relayers';

export type SponsoredReference = {
  job: string;
  genesis: string;
  relayer: string;
  endpoint: string;
};
export async function sponsoredReference(
  quote: Quote, pool: string, recipient: string, expiry: number, packet: Uint8Array,
): Promise<SponsoredReference> {
  const { genesis, relayer, endpoint } = quote;
  const label = ['HURRI', 'job', '1', genesis, relayer, pool, recipient, expiry, ''].join('/');
  const bytes = join(new TextEncoder().encode(label), packet);
  const job = bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
  return { job, genesis, relayer, endpoint };
}
const prefix = 'hurri/sponsored-withdrawal/';
export function updateSponsoredTracking(ref: SponsoredReference, action: 'save' | 'remove') {
  try {
    const key = prefix + ref.genesis + '/' + ref.job;
    if (action === 'remove') localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify({ relayer: ref.relayer, endpoint: ref.endpoint }));
  } catch { /* Storage can be unavailable in private browsing. */ }
}
function remembered(directory: Directory) {
  const jobs: SponsoredReference[] = [];
  const scope = prefix + directory.genesis + '/';
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(scope)) continue;
      const job = key.slice(scope.length);
      if (!/^[0-9a-f]{64}$/.test(job)) continue;
      try {
        const binding = JSON.parse(localStorage.getItem(key) ?? 'null');
        const operator = directory.operators.find(o => o.address === binding?.relayer && o.endpoint === binding.endpoint);
        if (operator) jobs.push({ job, genesis: directory.genesis, relayer: operator.address, endpoint: operator.endpoint });
      } catch { /* A malformed entry should not hide other withdrawals. */ }
    }
  } catch { /* The current submission can still be tracked in memory. */ }
  return jobs;
}
type Status = {
  state: 'unknown' | 'unavailable' | 'verifying' | 'submitted' | 'finalized' | 'stopped' | 'expired';
  message: string;
  signature?: string;
  awaitingRent?: boolean;
};
function verificationMessage(phase: unknown): string | undefined {
  switch (phase) {
    case 'accepted':
      return 'The relayer accepted your withdrawal and is preparing the proof upload.';
    case 'begin_upload': case 'write_chunk': case 'write_chunk_v1':
      return 'The relayer is uploading your proof to Solana.';
    case 'seal_upload':
      return 'The relayer is sealing the proof upload on Solana.';
    case 'begin_verification': case 'begin_bound_ood': case 'advance_quotient':
    case 'begin_bound_pcs': case 'absorb_bound_claims': case 'sample_queries':
      return 'The relayer is verifying the uploaded proof on Solana.';
    case 'begin_mmcs': case 'scan_mmcs': case 'advance_input_mmcs':
      return 'The relayer is checking the commitments in your proof.';
    case 'begin_air': case 'advance_air':
      return 'The relayer is checking that your proof satisfies the withdrawal rules.';
    case 'begin_reduction': case 'advance_reduction':
      return 'The relayer is combining the proof’s claims for the final checks.';
    case 'begin_fri': case 'advance_fri': case 'advance_fri_mmcs':
      return 'The relayer is running the final proof checks.';
    case 'accept_verification':
      return 'The relayer is submitting the proof for final acceptance.';
  }
}
const closingAccounts = new Set([
  'close_air', 'close_fri', 'close_reduction', 'close_mmcs',
  'close_bound_claims', 'close_verification', 'close_upload',
]);
async function readStatus(endpoint: string, job: string): Promise<Status> {
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.password || url.username || url.search || url.hash)
    throw Error('Invalid registered relayer endpoint.');
  url.pathname = url.pathname.replace(/\/$/, '') + '/v1/withdrawals/' + job;
  const res = await fetch(url, {
    redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
    signal: AbortSignal.timeout(12000),
  });
  if (res.status === 404) return { state: 'unknown', message: 'The relayer has no record of this job yet.' };
  if (!res.ok) throw Error('Relayer status unavailable.');
  const row = await res.json();
  if (row.job !== job) throw Error('Unexpected withdrawal job.');
  const tx = row.signature ? signature(row.signature) : undefined;
  switch (row.state) {
    case 'verifying':
      return { state: row.state, message: verificationMessage(row.phase) ?? 'The relayer is verifying the withdrawal on Solana.' };
    case 'submitted':
      return { state: row.state, message: 'The relayer is submitting the payout to Solana.', signature: tx };
    case 'finalized': {
      if (row.phase === 'rent_reclaimed')
        return { state: row.state, message: 'The relayer reports a finalized payout and has reclaimed its temporary account rent.', signature: tx };
      const closing = closingAccounts.has(row.phase);
      return {
        state: row.state, signature: tx,
        message: closing
          ? 'The relayer reports a finalized payout and is reclaiming rent from its temporary accounts.'
          : 'The relayer reports a finalized payout.',
        awaitingRent: closing || verificationMessage(row.phase) !== undefined,
      };
    }
    case 'stopped': case 'expired':
      return { state: row.state, message: typeof row.reason === 'string' ? row.reason.slice(0, 300) : 'The relayer stopped this withdrawal.' };
    default: throw Error('Unexpected withdrawal status.');
  }
}
export function useSponsoredStatus(endpoint: string, job: string, revision = 0) {
  const [observed, setObserved] = useState<{ endpoint: string; job: string; status: Status } | null>(null);
  useEffect(() => {
    if (!job) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      let status: Status;
      try { status = await readStatus(endpoint, job); }
      catch { status = { state: 'unavailable', message: 'Relayer status is unavailable. Checking again…' }; }
      if (!active) return;
      setObserved({ endpoint, job, status });
      if (status.awaitingRent || !['finalized', 'stopped', 'expired'].includes(status.state))
        timer = setTimeout(poll, 7000);
    };
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [endpoint, job, revision]);
  return observed?.job === job && observed.endpoint === endpoint ? observed.status : null;
}
function SavedJob({ reference, forget }: { reference: SponsoredReference; forget: () => void }) {
  const status = useSponsoredStatus(reference.endpoint, reference.job);
  return <div className="chain-receipt">
    <strong>Tracked withdrawal</strong>
    <code>{reference.job}</code>
    <p role="status">{status?.message ?? 'Checking relayer status…'}</p>
    {status?.signature && <p>Transaction signature <code>{status.signature}</code></p>}
    {status?.state === 'unknown' && <p>Check your payout receipt before preparing another proof.</p>}
    <button type="button" className="under-link" onClick={forget}>Remove from this browser</button>
  </div>;
}
export function SavedSponsoredWithdrawals({ directory }: { directory: Directory }) {
  const [, refresh] = useState(0);
  return remembered(directory).map(ref =>
    <SavedJob key={ref.job} reference={ref} forget={() => { updateSponsoredTracking(ref, 'remove'); refresh(n => n + 1); }} />
  );
}
