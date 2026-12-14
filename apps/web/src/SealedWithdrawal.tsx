import { useEffect, useState } from 'react';
import { address, signature as parseSignature } from '@solana/kit';
import { bytesToHex, type PoolId } from '@hurricash/sdk';
import { formatUnits, type Quote } from '@hurricash/sdk/relayers';
import { SETTLED_SPEND_BYTES } from '@hurricash/sdk/settlement';
import { withdrawalStatementBytes } from '@hurricash/sdk/staged';
import { checkDevnetWithdrawalRelease, nodeAt, type BrowserRpc } from './connection';
import { WalletConnection, type useWallet } from './wallet';
import { checkSponsorship } from './devnet-qualification';
import { updateSponsoredTracking, sponsoredReference, useSponsoredStatus, type SponsoredReference } from './SponsoredWithdrawalStatus';

type Props = {
  rpc: BrowserRpc;
  requireSponsorshipEstimate?: boolean;
  id: PoolId;
  recipient: string;
  quote: Quote;
  packet: Uint8Array<ArrayBuffer>;
  expiry: number;
  currentSlot: number | null;
  newerDeposits: number | null;
  walletSession?: ReturnType<typeof useWallet>;
};
export function SealedWithdrawal({
  rpc,
  requireSponsorshipEstimate = false,
  id,
  recipient,
  quote,
  packet,
  expiry,
  currentSlot,
  newerDeposits,
  walletSession,
}: Props) {
  const stale =
    currentSlot === null ||
    currentSlot > expiry ||
    newerDeposits === null ||
    newerDeposits < 0 ||
    newerDeposits >= 64;
  const [buffer, setBuffer] = useState('');
  const [session, setSession] = useState('');
  const [prepared, setPrepared] = useState(false);
  const [payRent, setPayRent] = useState(false);
  const [rentCap, setRentCap] = useState<bigint | null>(null);
  const splitRent = prepared && payRent;
  const needsEstimate = requireSponsorshipEstimate && !prepared;
  const [reference, setReference] = useState<SponsoredReference | null>(null);
  const job = reference?.job ?? '';
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState('');
  const [preparedBlockHeight, setPreparedBlockHeight] = useState<number | null>(null);
  const [paid, setPaid] = useState(false);
  const [status, setStatus] = useState('');
  const [submissionMessage, setSubmissionMessage] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setRentCap(null);
    if (splitRent) {
      nodeAt(rpc).rpc.getMinimumBalanceForRentExemption(BigInt(SETTLED_SPEND_BYTES), { commitment: 'finalized' })
        .send({ abortSignal: AbortSignal.timeout(15000) }).then(value => {
          if (active) setRentCap(value);
        }).catch(() => {
          if (active) setSubmissionMessage('Could not read the cost of the spend record. Check your RPC and try again.');
        });
    }
    return () => { active = false; };
  }, [splitRent, rpc, revision]);
  const workerStatus = useSponsoredStatus(quote.endpoint, job, revision);
  const canRetry = !!job && !acknowledged && workerStatus?.state === 'unknown';
  useEffect(() => {
    if (workerStatus && ['verifying', 'submitted', 'finalized'].includes(workerStatus.state)) {
      setAcknowledged(true);
      setSubmissionMessage('');
    }
    if (workerStatus?.signature) setAttempt(workerStatus.signature);
  }, [workerStatus]);
  const [estimate, setEstimate] = useState({ approved: false, message: '' });
  useEffect(() => {
    if (!needsEstimate || (job && !canRetry)) return;
    let active = true;
    setEstimate({ approved: false, message: 'Checking the relayer’s fee and operating balance…' });
    checkSponsorship(quote, id, packet.length, expiry).then(
      () => { if (active) setEstimate({ approved: true, message: '' }); },
      error => { if (active) setEstimate({ approved: false, message: error.message || 'Relayer unavailable.' }); },
    );
    return () => { active = false; };
  }, [needsEstimate, quote, id, packet, expiry, revision, job, canRetry]);
  useEffect(() => {
    if (!attempt && !revision && !job) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const node = nodeAt(rpc);
    let polls = 0;
    async function check() {
      try {
        const receipt = await node.payoutReceipt(id, packet.subarray(96, 144));
        if (!active) return;
        if (receipt) {
          setPaid(true);
          if (
            receipt.kind === 'payout' &&
            receipt.root === bytesToHex(packet.subarray(192, 240)) &&
            receipt.recipient === recipient &&
            receipt.feeRecipient === quote.worker &&
            receipt.feeLamports === quote.feeLamports &&
            receipt.expirySlot === String(expiry)
          ) {
            setStatus(
              'Payout recorded in finalized slot ' +
                receipt.settlementSlot +
                '.',
            );
          } else setStatus('A different spend was recorded for this note.');
          return;
        }
        if (attempt && (await node.receipt(attempt)).state === 'failed') {
          if (active) {
            setPreparedBlockHeight(null);
            setStatus(
              'The transaction failed. The note remains unspent at the last finalized check.',
            );
          }
          return;
        }
        if (attempt && preparedBlockHeight !== null &&
            await node.rpc.getBlockHeight({ commitment: 'finalized' }).send() > BigInt(preparedBlockHeight)) {
          if (active) {
            setPreparedBlockHeight(null);
            setStatus('The transaction expired. Check the payout receipt before submitting again.');
          }
          return;
        }
        if (active && (!job || attempt))
          setStatus('Awaiting a finalized payout.');
      } catch {
        if (active)
          setStatus(
            'The selected RPC is unavailable. Check the receipt again.',
          );
      }
      if (active && (job || ++polls < 60))
        timer = setTimeout(check, job ? 7000 : 2000);
    }
    void check();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    attempt,
    preparedBlockHeight,
    job,
    revision,
    rpc,
    id,
    packet,
    recipient,
    quote.worker,
    quote.endpoint,
    quote.feeLamports,
    expiry,
  ]);

  async function submit() {
    if (busy || paid || preparedBlockHeight !== null || stale || (job && !canRetry) || (needsEstimate && !estimate.approved)) return;
    setBusy(true);
    let sending: SponsoredReference | null = null;
    try {
      if (splitRent) {
        if (!rentCap || !walletSession?.account) throw Error('Connect the wallet funding the spend record.');
        const node = nodeAt(rpc);
        const head = await node.config();
        if (head.genesis !== quote.genesis) throw Error('The RPC does not match this proof.');
        await checkDevnetWithdrawalRelease(rpc, head.slot);
        const { submitWithReceiptRent } = await import('@hurricash/sdk/prepared-relay');
        const attempt = await submitWithReceiptRent({
          node, head, id, recipient: address(recipient), buffer: address(buffer.trim()), session: address(session.trim()),
          expiry, statement: packet.subarray(0, withdrawalStatementBytes), terms: quote,
          payer: address(walletSession.account.address), cap: rentCap,
          sign: wire => walletSession.signTransaction(head, wire),
        });
        setAttempt(parseSignature(attempt.signature));
        setPreparedBlockHeight(attempt.lastValidBlockHeight);
        setSubmissionMessage('');
        setRevision(n => n + 1);
        return;
      }
      if (needsEstimate) await checkSponsorship(quote, id, packet.length, expiry);
      const target = new URL(quote.endpoint);
      if (
        target.protocol !== 'https:' ||
        target.username ||
        target.password ||
        target.search ||
        target.hash
      )
        throw new Error('Invalid operator endpoint.');
      target.pathname = target.pathname.replace(/\/$/, '') + '/v1/withdrawals';
      target.search = new URLSearchParams({
        pool: id,
        recipient,
        expiry: String(expiry),
        ...(prepared
          ? { buffer: address(buffer.trim()), session: address(session.trim()) }
          : {}),
      }).toString();
      if (!prepared) {
        sending = await sponsoredReference(quote, id, recipient, expiry, packet);
        updateSponsoredTracking(sending, 'save');
        setReference(sending);
        setSubmissionMessage('Sending the public proof to the relayer…');
      }
      const response = await fetch(target, {
        method: 'POST',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        headers: { 'content-type': 'application/octet-stream' },
        body: prepared ? packet.subarray(0, withdrawalStatementBytes) : packet,
        signal: AbortSignal.timeout(45000),
      });
      const reply = await response.json();
      if (!response.ok) {
        if (sending && response.status >= 400 && response.status < 500) {
          updateSponsoredTracking(sending, 'remove');
          sending = null;
          setReference(null);
          setAcknowledged(false);
        }
        throw new Error(reply.error || 'Withdrawal submission failed.');
      }
      if (
        response.status === 202 &&
        reply.state === 'verifying' &&
        /^[0-9a-f]{64}$/.test(reply.job)
      ) {
        if (!sending || reply.job !== sending.job)
          throw Error('The operator acknowledged a different proof.');
        setAcknowledged(true);
        setSubmissionMessage('Withdrawal accepted for on-chain verification.');
        return;
      }
      if (
        response.status !== 202 ||
        !['submitted', 'submission_unknown'].includes(reply.state) ||
        !Number.isSafeInteger(reply.lastValidBlockHeight)
      )
        throw new Error('Unexpected submission receipt.');
      setAttempt(parseSignature(reply.signature));
      if (prepared) setPreparedBlockHeight(reply.lastValidBlockHeight);
      setRevision((n) => n + 1);
    } catch (error) {
      setSubmissionMessage(
        sending ? 'The relayer’s acknowledgment is uncertain. Checking the original job.' :
        error instanceof Error
          ? error.message
          : 'The operator could not acknowledge submission.',
      );
    } finally {
      setBusy(false);
      if (sending) setRevision(n => n + 1);
    }
  }
  return (
    <div>
      <p>Authorization expires at slot {expiry}.</p>
      <p>
        {stale
          ? 'Refresh the pool and generate a fresh proof before submission.'
          : 'Checkpoint expires after ' +
            (64 - newerDeposits!) +
            ' more deposits.'}
      </p>
      <label>
        Proof submission
        <select
          disabled={busy || !!job || paid || preparedBlockHeight !== null}
          value={prepared ? 'prepared' : 'operator'}
          onChange={(e) => {
            setPrepared(e.target.value === 'prepared');
            setSubmissionMessage('');
          }}
        >
          <option value="operator">Have the relayer upload and verify</option>
          <option value="prepared">Have the relayer submit only the final payout</option>
        </select>
      </label>
      {prepared && (
        <>
          <p>Enter the accounts from your completed on-chain verification.</p>
          <label>
            Sealed proof buffer
            <input
              value={buffer}
              onChange={(event) => setBuffer(event.target.value)}
              autoCapitalize="none"
              spellCheck={false}
              placeholder="Solana account address"
            />
          </label>
          <label>
            Accepted verification session
            <input
              value={session}
              onChange={(e) => setSession(e.target.value)}
              autoCapitalize="none"
              spellCheck={false}
              placeholder="Verification session address"
            />
          </label>
          {walletSession && (
            <>
              <label>Spend record funding
                <select disabled={busy || paid || preparedBlockHeight !== null} value={payRent ? 'wallet' : 'worker'}
                  onChange={e => { setPayRent(e.target.value === 'wallet'); setSubmissionMessage(''); }}>
                  <option value="worker">Relayer funds the spend record</option>
                  <option value="wallet">My wallet funds the record · relayer pays network fees</option>
                </select>
              </label>
              {payRent && <>
                <p>{rentCap === null ? 'Checking spend record rent…' : 'Current rent for the permanent spend record is ' + formatUnits(rentCap, 9) + ' SOL.'} The wallet address will be public on the withdrawal.</p>
                <WalletConnection session={walletSession} busy={busy} />
              </>}
            </>
          )}
        </>
      )}
      {needsEstimate && (!job || canRetry) && estimate.message && <p role="status">{estimate.message}</p>}
      <button
        type="button"
        className="button primary"
        disabled={(prepared && (!buffer.trim() || !session.trim())) || busy || paid || preparedBlockHeight !== null || stale || (!!job && !canRetry) ||
          (needsEstimate && !estimate.approved) || (splitRent && (!rentCap || !walletSession?.account))}
        onClick={submit}
      >
        {canRetry ? 'Retry the same proof' : 'Submit withdrawal'}
      </button>
      <button
        type="button"
        className="under-link"
        onClick={() => setRevision((n) => n + 1)}
      >
        Check payout receipt
      </button>
      {attempt && (
        <p>
          Transaction signature <code>{attempt}</code>
        </p>
      )}
      {job && <p>Withdrawal job <code>{job}</code></p>}
      {workerStatus && <p role="status">{workerStatus.message}</p>}
      {submissionMessage && !acknowledged && <p role="status">{submissionMessage}</p>}
      {status && <p role="status">{status}</p>}
    </div>
  );
}
