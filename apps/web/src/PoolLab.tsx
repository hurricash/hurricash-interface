import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { motion } from 'motion/react';
import { ArrowRight, ArrowUpRight, Download, KeyRound, LoaderCircle } from 'lucide-react';
import { network, short, useWallet, WalletConnection, type JobState } from './wallet';
import { formatUnits, rateFee, type Directory, type Quote } from '@hurricash/sdk/relayers';
import { address } from '@solana/kit';
import { bytesToHex, hexToBytes, join, POOLS, publicKey, type PoolId } from '@hurricash/sdk';
import {
  depositInstruction,
  walletTransaction,
  poolProgram,
  type ChainConfig,
} from '@hurricash/sdk/chain';
import type { ChainNote } from './chain-note';
import { BEARER_NOTE_PREFIX, encodeDepositInvoice, makeBearerNote, readDepositInvoice, type BearerNoteHeader } from '@hurricash/sdk/bearer-note';
import { WithdrawalNoteInput, type WithdrawalNote } from './WithdrawalNoteInput';
import type { ChainJob } from './chain.worker';
import { activeEndpoint, api, checkDevnetDepositFunding, deploymentGenesis, finalizedDepositEntry, pollAfterRead } from './connection';
import { devnetGenesis } from '@hurricash/sdk/devnet-admission';
import { SealedWithdrawal } from './SealedWithdrawal';
import { SavedSponsoredWithdrawals } from './SponsoredWithdrawalStatus';
import { RpcConnection } from './RpcConnection';
import { canDeposit, hasDevnetQuote, type PoolConfig } from './devnet-qualification';

type PoolRow = {
  id: PoolId;
  address: string;
  count: number | null;
  initialized: boolean;
  root: string | null;
  observedSlot: number | null;
};
type Snapshot = { genesis: string; pools: PoolRow[] };
type Tab = 'Deposit' | 'Withdraw';
type DepositNote = ChainNote | (BearerNoteHeader & { text: string });
const encryptionStatus = 'Encrypting the note…';
const hostedLegacy = deploymentGenesis === '4XQAUjjhU7P9SCKeiGVpfNb7e4VpQJNNiTzu7hQzES9b';

function writeDownload(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function work<T>(job: ChainJob, signal?: AbortSignal): Promise<T> {
  const worker = new Worker(new URL('./chain.worker.ts', import.meta.url), { type: 'module' });
  const result = new Promise<T>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    if (signal) signal.onabort = () => reject(signal.reason);
    worker.onmessage = (e) => {
      if (e.data.error) reject(new Error(e.data.error));
      else resolve(e.data.result as T);
    };
    worker.onerror = worker.onmessageerror = () => reject(new Error('The note worker stopped. Please try again.'));
    worker.postMessage(job);
  });
  return result.finally(() => {
    if (signal) signal.onabort = null;
    worker.terminate();
  });
}
export function PoolLab() {
  const [id, setId] = useState<PoolId>('0.01');
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('operation') === 'withdraw' ? 'Withdraw' : 'Deposit';
  const [cfg, setCfg] = useState<PoolConfig | null>(null),
    [rows, setRows] = useState<PoolRow[]>([]),
    [loadError, setLoadError] = useState('');
  const endpoint = activeEndpoint();
  const session = useWallet();
  const { wallet, account } = session;
  const [independentFunding, setIndependentFunding] = useState(false);
  const [withdrawalPayer, setWithdrawalPayer] = useState('');
  const payer = independentFunding ? withdrawalPayer.trim() : null;
  const fundingKey = JSON.stringify([id, account?.address, payer]);
  const [funding, setFunding] = useState<{ key: string; ready: boolean; message: string } | null>(null);
  const funded = funding?.key === fundingKey && funding.ready;
  const supportsNetwork = (config: PoolConfig) => !!account?.chains.some(c => c === config.chain) && !!wallet?.chains.some(c => c === config.chain);
  const [directory, setDirectory] = useState<Directory | null>(null),
    [relayerChoice, setRelayerChoice] = useState<string | null>(null),
    [quote, setQuote] = useState<Quote | null>(null);
  const selected = relayerChoice ?? '';
  useEffect(() => {
    if (!cfg?.publicDevnetProofBytes || relayerChoice !== null) return;
    const first = directory?.operators.find(operator => operator.eligible);
    if (first) setRelayerChoice(first.address);
  }, [cfg?.publicDevnetProofBytes, directory, relayerChoice]);
  const devnetRelayer = hasDevnetQuote(cfg, directory, quote, selected);
  const settlementAvailable =
    cfg?.devnetDepositor ? (selected ? devnetRelayer : !!cfg.publicDevnetProofBytes && !cfg.devnetReleaseIssue) : cfg?.privateSettlementEnabled ||
    (import.meta.env.VITE_HC_QUALIFY_WITHDRAWALS === '1' &&
      cfg?.chain === 'solana:localnet' &&
      !!cfg.localDepositAccount &&
      typeof endpoint === 'string' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(new URL(endpoint).hostname));
  const walletMayDeposit = (config: PoolConfig | null) => canDeposit(config, account?.address,
    !!config && supportsNetwork(config), funded);
  const [noteMode, setNoteMode] = useState<'bearer' | 'encrypted' | 'invoice'>('bearer');
  const [invoiceText, setInvoiceText] = useState('');
  const [invoice, setInvoice] = useState<BearerNoteHeader | null>(null);
  const [password, setPassword] = useState(''),
    [note, setNote] = useState<DepositNote | null>(null),
    [exported, setExported] = useState(false),
    [saved, setSaved] = useState(false);
  const [withdrawalNote, setWithdrawalNote] = useState<WithdrawalNote | null>(null);
  const [fundedEntry, setFundedEntry] = useState<{
    entry: string; index: number; pool: PoolId; alreadyFunded: boolean;
  } | null>(null);
  const [receiptToCheck, setReceiptToCheck] = useState<{
    commitment: string; depositor: string; slot: number;
  } | null>(null);
  const [activeReceipt, setActiveReceipt] = useState<{ commitment: string; signature: string } | null>(null);
  const [inputVersion, setInputVersion] = useState(0);
  const [useSponsor, setUseSponsor] = useState(false);
  const noteCreation = useRef<AbortController | null>(null);
  const [validForSlots, setValidForSlots] = useState(import.meta.env.VITE_HC_DEVNET_DEPOSITOR ? '1000000' : '24000');
  const [recipient, setRecipient] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(''),
    [receipt, setReceipt] = useState<JobState | null>(null);
  const [proof, setProof] = useState<{
    packet: Uint8Array<ArrayBuffer>;
    root: string;
    expiry: number;
    checkpointCount: number;
    terms: { pool: PoolId; genesis: string; recipient: string; feeRecipient: string; feeLamports: string; expirySlot: number; relayer?: string };
  } | null>(null);
  const [job, setJob] = useState<{ id: string; state: string } | null>(null);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    setJob(null);
  }, [proof]);
  async function sendProof() {
    if (!proof || !quote || cfg?.devnetReleaseIssue || locked.current) return;
    locked.current = true;
    setBusy('Sending the public proof…');
    setError('');
    try {
      const target = new URL(quote.endpoint.replace(/\/$/, '') + '/v1/jobs');
      if (
        target.protocol !== 'https:' ||
        target.username ||
        target.password ||
        target.search ||
        target.hash
      )
        throw new Error('Invalid registered endpoint.');
      target.searchParams.set('pool', id);
      target.searchParams.set('recipient', recipient.trim());
      target.searchParams.set('expiry', String(proof.expiry));
      const label = [
        'HURRI/job/1',
        quote.genesis,
        quote.relayer,
        id,
        recipient.trim(),
        String(proof.expiry),
        '',
      ].join('/');
      const expected = bytesToHex(
        new Uint8Array(
          await crypto.subtle.digest(
            'SHA-256',
            join(new TextEncoder().encode(label), proof.packet),
          ),
        ),
      );
      const res = await fetch(target, {
        method: 'POST',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        headers: { 'content-type': 'application/octet-stream' },
        body: proof.packet,
        signal: AbortSignal.timeout(20000),
      });
      const reply = await res.json();
      if (!res.ok) throw new Error(reply.error ?? 'The operator rejected this request.');
      if (
        reply.state !== 'proof_verified' ||
        reply.genesis !== quote.genesis ||
        reply.pool !== id ||
        reply.expirySlot !== proof.expiry ||
        reply.settlementSignature !== null ||
        reply.recipient !== recipient.trim() ||
        reply.feeLamports !== quote.feeLamports ||
        reply.id !== expected
      )
        throw new Error('Unexpected operator receipt.');
      setJob(reply);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      locked.current = false;
      setBusy('');
    }
  }
  const locked = useRef(false);
  useEffect(() => {
    let alive = true;
    const fetchState = async () => {
      try {
        const [conf, state] = await Promise.all([
          api<PoolConfig>('relay/config'),
          api<Snapshot>('pools'),
        ]);
        if (conf.poolProgram !== poolProgram || conf.genesis !== state.genesis)
          throw new Error('Gateway network mismatch.');
        if (alive) {
          setCfg(conf);
          setRows(state.pools);
          setLoadError('');
        }
      } catch (e) {
        if (alive) {
          setLoadError((e as Error).message);
          setCfg(null);
        }
      }
    };
    const stop = pollAfterRead(fetchState, 6000);
    return () => {
      alive = false;
      stop();
    };
  }, [refresh]);
  const proofBytes = cfg?.publicDevnetProofBytes;
  const needsFunding = !!cfg && supportsNetwork(cfg) && saved && tab === 'Deposit' && !!proofBytes;
  useEffect(() => {
    let active = true;
    setFunding(null);
    if (!needsFunding) return;
    const check = async () => {
      try {
        if (payer !== null && !payer) throw Error('Enter the public address of your withdrawal payer.');
        const current = await api<PoolConfig>('relay/config');
        await checkDevnetDepositFunding(current, id, false, payer !== null && account ? { payer, depositor: account.address } : undefined);
        if (active) setFunding({ key: fundingKey, ready: true, message: '' });
      } catch (e) {
        if (active) setFunding({ key: fundingKey, ready: false, message: e instanceof Error ? e.message : 'Could not verify withdrawal funding.' });
      }
    };
    const stop = pollAfterRead(check, 60000);
    return () => { active = false; stop(); };
  }, [id, needsFunding, proofBytes, payer, fundingKey, account]);
  useEffect(() => {
    if (tab !== 'Withdraw') return;
    let active = true;
    const get = () =>
      api<Directory>('relayers')
        .then((r) => {
          if (active) setDirectory(r);
        })
        .catch(() => {
          if (active) setDirectory(null);
        });
    const stop = pollAfterRead(get, 6000);
    return () => {
      active = false;
      stop();
    };
  }, [tab]);
  const currentOperator = directory?.operators.find((o) => o.address === selected);
  useEffect(() => {
    let active = true;
    setQuote(null);
    setProof(null);
    if (selected)
      api<Quote>('pools/' + id + '/quotes/' + selected)
        .then((q) => {
          if (active) setQuote(q);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [
    id,
    selected,
    currentOperator?.feeBps,
    currentOperator?.eligible,
    currentOperator?.worker,
    currentOperator?.endpoint,
  ]);
  useEffect(() => {
    if (tab !== 'Deposit' || noteMode !== 'encrypted') return;
    setNote(null);
    setPassword('');
    setExported(false);
    setSaved(false);
    return () => noteCreation.current?.abort();
  }, [account?.address, noteMode, tab]);
  useEffect(() => () => noteCreation.current?.abort(), []);
  const row = rows.find((p) => p.id === id);
  const depositTarget = noteMode === 'invoice' ? invoice : note;
  const confirmingReceipt = !!receiptToCheck && receiptToCheck.commitment === depositTarget?.commitment;
  const noteHint = noteMode !== 'encrypted' ? '' : !account ? 'Connect your wallet to create a note.'
    : password.length < 10 ? 'Enter at least 10 characters for your backup password.' : '';
  const creating = busy === encryptionStatus || busy === 'Creating your withdrawal note…';
  function depositHint() {
    if (!cfg || walletMayDeposit(cfg)) return '';
    if (cfg.devnetReleaseIssue) return 'Deposit signing is paused. ' + cfg.devnetReleaseIssue;
    if (cfg.publicDevnetProofBytes) {
      if (!account) return 'Connect a Devnet wallet to sign a deposit.';
      if (!supportsNetwork(cfg)) return 'Select Devnet in your wallet to sign a deposit.';
      if (!saved) return '';
      return funding?.key === fundingKey ? funding.message : 'Checking withdrawal funding for this pool…';
    }
    if (cfg.devnetDepositor) {
      if (account?.address === cfg.devnetDepositor) return 'Select Devnet in your wallet to sign a deposit.';
      return 'Only the developer wallet ' + short(cfg.devnetDepositor) + ' can sign deposits during Devnet qualification.';
    }
    return hostedLegacy ? 'New deposits are closed on the custom Devnet. Existing notes belong to this network.' : 'New deposits are closed on this network.';
  }
  const depositMessage = tab === 'Deposit' ? depositHint() : '';
  function reset() {
    setError('');
    setWithdrawalNote(null);
    setInputVersion(n => n + 1);
    setNote(null);
    setInvoiceText('');
    setInvoice(null);
    setFundedEntry(null);
    setExported(false);
    setSaved(false);
    setReceipt(null);
    setProof(null);
    setPassword('');
  }
  useEffect(() => {
    let alive = true;
    setReceipt(null);
    if (!cfg || !account) return;
    let sig;
    try {
      sig = localStorage.getItem('hurri/receipt/' + cfg.genesis + '/' + account.address);
    } catch {
      return;
    }
    if (!sig || !/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(sig)) return;
    const refresh = () =>
      api<JobState>((cfg.directSubmission ? 'transactions/' : 'relay/') + sig)
        .then((r) => {
          if (
            alive &&
            localStorage.getItem('hurri/receipt/' + cfg.genesis + '/' + account.address) === sig
          )
            setReceipt(r);
        })
        .catch(() => {});
    const stop = pollAfterRead(refresh, 8000);
    return () => {
      alive = false;
      stop();
    };
  }, [cfg?.genesis, cfg?.directSubmission, account?.address]);
  async function signAndRelay(conf: ChainConfig, wire: Uint8Array<ArrayBuffer>, commitment: string) {
    return session.send(
      conf,
      wire,
      (r) => {
        setReceipt(r);
        setActiveReceipt({ commitment, signature: r.signature });
        try {
          localStorage.setItem(
            'hurri/receipt/' + conf.genesis + '/' + account?.address,
            r.signature,
          );
        } catch {}
      },
      setBusy,
    );
  }
  function finishDeposit(record: { entry: string; index: number }, alreadyFunded: boolean) {
    setFundedEntry({ entry: record.entry, index: record.index, pool: id, alreadyFunded });
    setReceiptToCheck(null);
    setNote(null);
    setInvoice(null);
    setInvoiceText('');
    setExported(false);
    setSaved(false);
    setRefresh(n => n + 1);
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (tab === 'Deposit' && noteMode !== 'invoice' && !note) {
      await newNote();
      return;
    }
    if (locked.current) return;
    locked.current = true;
    setError('');
    setBusy('Preparing…');
    try {
      if (!cfg || !row?.initialized || row.count === null)
        throw new Error('This pool is not available on the connected validator.');
      let conf = await api<PoolConfig>('relay/config');
      if (conf.genesis !== cfg.genesis) throw new Error('The connected network changed.');
      if (tab === 'Deposit') {
        if (confirmingReceipt && receiptToCheck && depositTarget) {
          setBusy('Verifying the finalized deposit entry…');
          const record = await finalizedDepositEntry(id, depositTarget.commitment, Math.max(conf.slot, receiptToCheck.slot));
          if (record?.depositor !== receiptToCheck.depositor)
            throw Error('The finalized entry for your last transaction is unavailable. Check the entry again.');
          finishDeposit(record, false);
          return;
        }
        if (!account || !wallet) throw new Error('Connect your wallet first.');
        if (!walletMayDeposit(conf))
          throw new Error('Deposits are closed on this network.');
        if (conf.publicDevnetProofBytes) {
          try {
            await checkDevnetDepositFunding(conf, id, true, payer !== null ? { payer, depositor: account.address } : undefined);
          } catch (e) {
            setFunding({ key: fundingKey, ready: false, message: e instanceof Error ? e.message : 'Could not verify withdrawal funding.' });
            throw e;
          }
          conf = await api<PoolConfig>('relay/config');
          if (conf.genesis !== cfg.genesis || !conf.publicDevnetProofBytes || !walletMayDeposit(conf))
            throw new Error('The Devnet release has changed. Review the deposit again.');
        }
        if (!depositTarget || !saved || (noteMode !== 'invoice' && !exported))
          throw new Error('Confirm the deposit details before signing.');
        if (depositTarget.genesis !== conf.genesis || depositTarget.pool !== id || ('depositor' in depositTarget && depositTarget.depositor !== account.address))
          throw new Error('This note belongs to a different wallet or pool.');
        setBusy('Checking the finalized deposit entry…');
        const existing = await finalizedDepositEntry(id, depositTarget.commitment, conf.slot);
        if (existing) {
          finishDeposit(existing, true);
          return;
        }
        const ix = await depositInstruction(
          conf.genesis,
          id,
          address(account.address),
          hexToBytes(depositTarget.commitment),
          row.count,
        );
        let feePayer = account.address;
        if (useSponsor && cfg.sponsor) {
          if (conf.sponsor !== cfg.sponsor)
            throw new Error('The fee sponsor changed. Review the fee payer and sign again.');
          feePayer = cfg.sponsor;
        }
        const finalized = await signAndRelay(conf, walletTransaction(conf, address(feePayer), [ix]), depositTarget.commitment);
        setReceiptToCheck({ commitment: depositTarget.commitment, depositor: account.address, slot: finalized.slot ?? conf.slot });
        setBusy('Verifying the finalized deposit entry…');
        const entry = await finalizedDepositEntry(id, depositTarget.commitment, finalized.slot ?? conf.slot);
        if (!entry || entry.depositor !== account.address)
          throw Error('The transaction finalized, but its deposit entry could not be confirmed. Check the entry again before paying.');
        finishDeposit(entry, false);
      } else {
        if (!withdrawalNote) throw new Error('Paste a withdrawal note or choose its backup file.');
        if (withdrawalNote.encrypted && !password) throw new Error('Enter your backup password.');
        const { backup } = withdrawalNote;
        if (withdrawalNote.genesis !== conf.genesis || withdrawalNote.pool !== id)
          throw new Error('Select the network and pool shown in your note.');
        publicKey(recipient.trim());
        const terms = selected ? await api<Quote>('pools/' + id + '/quotes/' + selected) : null;
        if (
          selected &&
          (!terms ||
            !quote ||
            !currentOperator?.eligible ||
            terms.relayer !== selected ||
            terms.worker !== currentOperator.worker ||
            terms.endpoint !== currentOperator.endpoint ||
            terms.feeBps !== currentOperator.feeBps ||
            terms.feeLamports !== quote.feeLamports ||
            terms.feeBps !== quote.feeBps ||
            terms.worker !== quote.worker ||
            terms.endpoint !== quote.endpoint ||
            terms.registry !== quote.registry ||
            terms.genesis !== conf.genesis ||
            terms.feeLamports !== String(rateFee(BigInt(terms.denominationLamports), quote.feeBps)))
        )
          throw new Error('The relayer quote changed. Review the fee before proving.');
        const head = await api<PoolConfig>('relay/config');
        const lifetime = settlementAvailable ? validForSlots : '450';
        const expiry = head.slot + Number(lifetime);
        if (!/^[1-9]\d*$/.test(lifetime) || !Number.isSafeInteger(expiry))
          throw new Error('Enter a positive proof validity in slots.');
        setBusy('Generating your withdrawal proof…');
        const result = await work<{
          packet: Uint8Array<ArrayBuffer>;
          root: string;
          expiry: number;
        }>({
          kind: 'prove',
          backup,
          password,
          recipient: recipient.trim(),
          feeRecipient: terms?.worker ?? recipient.trim(),
          feeLamports: terms?.feeLamports ?? '0',
          count: row.count,
          root: row.root!,
          rpcUrl: activeEndpoint(),
          observedSlot: row.observedSlot!,
          expiry,
        });
        setProof({ ...result, checkpointCount: row.count, terms: {
          pool: id, genesis: conf.genesis, recipient: recipient.trim(), expirySlot: expiry,
          feeRecipient: terms?.worker ?? recipient.trim(), feeLamports: terms?.feeLamports ?? '0',
          ...(terms ? { relayer: terms.relayer } : {}),
        } });
        setReceipt(null);
      }
      setPassword('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The operation failed.');
    } finally {
      locked.current = false;
      setBusy('');
    }
  }
  async function newNote() {
    if (locked.current || noteHint) return;
    locked.current = true;
    const controller = new AbortController();
    noteCreation.current = controller;
    const timer = noteMode === 'encrypted'
      ? window.setTimeout(() => controller.abort(new Error('Encryption timed out. Try creating the note again.')), 120000)
      : undefined;
    setError('');
    setBusy(noteMode === 'encrypted' ? encryptionStatus : 'Creating your withdrawal note…');
    try {
      let n: DepositNote;
      if (noteMode === 'encrypted') {
        if (!account) throw Error('Connect your wallet to create an encrypted note.');
        n = await work<ChainNote>({
          kind: 'create', genesis: deploymentGenesis, pool: id, owner: account.address, password,
        }, controller.signal);
      } else {
        n = await makeBearerNote(deploymentGenesis, id);
      }
      if (controller.signal.aborted) return;
      setNote(n);
      setFundedEntry(null);
      setPassword('');
      setExported(false);
      setSaved(false);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError'))
        setError(e instanceof Error ? e.message : 'Could not create the note.');
    } finally {
      window.clearTimeout(timer);
      noteCreation.current = null;
      locked.current = false;
      setBusy('');
    }
  }
  async function exportEncryptedNote() {
    if (locked.current || !withdrawalNote?.encrypted || !password) return;
    locked.current = true;
    setError('');
    setBusy('Opening your encrypted backup…');
    try {
      const result = await work<{ text: string }>({ kind: 'export', backup: withdrawalNote.backup, password });
      writeDownload('hurricash-' + withdrawalNote.pool + '-' + withdrawalNote.commitment.slice(0, 10) + '.txt', result.text + '\n', 'text/plain');
      setPassword('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open this backup.');
    } finally {
      locked.current = false;
      setBusy('');
    }
  }
  function importInvoice(value: string) {
    const privateInput = value.trimStart().startsWith(BEARER_NOTE_PREFIX) || value.trimStart().startsWith('{');
    setInvoiceText(privateInput ? '' : value);
    setInvoice(null);
    setFundedEntry(null);
    setSaved(false);
    setError('');
    if (privateInput) {
      setError('Use the public deposit invoice here. Keep the withdrawal note private.');
      return;
    }
    if (!value) return;
    try {
      const header = readDepositInvoice(value);
      if (header.genesis !== deploymentGenesis) {
        setError('This deposit invoice belongs to a different network.');
        return;
      }
      setInvoice(header);
      setId(header.pool);
    } catch {
      setError('Paste a complete public deposit invoice.');
    }
  }
  return (
    <section className="pool-section" aria-busy={!cfg && !loadError}>
      <div className="wrap split lab-grid">
        <div className="pool-copy">
          <h1>
            SOL pools<span>.</span>
          </h1>
          <p className="intro">
            {cfg?.devnetReleaseIssue ? 'Public Devnet pools and withdrawal notes.'
              : cfg?.publicDevnetProofBytes
              ? 'Select a pool and fund your deposit with Devnet SOL.'
              : cfg?.devnetDepositor
              ? 'Explore the SOL pools on public Devnet. The developer wallet funds qualification deposits.'
              : 'Choose a denomination, save your note, and connect a wallet to fund it.'}
          </p>
          {hostedLegacy && (
            <a className="under-link" href="/devnet/pool">Open public Devnet pools <ArrowUpRight size={14} /></a>
          )}
          {import.meta.env.VITE_HC_DEVNET_DEPOSITOR && !import.meta.env.VITE_HC_DEVNET_ADMISSION && (
            <a className="under-link" href="/devnet/research/public-devnet-rollout.json">
              Track the Devnet rollout <ArrowUpRight size={14} />
            </a>
          )}
          <dl className="pool-spec">
            <div>
              <dt>Asset</dt>
              <dd>
                <img
                  className="sol-logomark"
                  src={import.meta.env.BASE_URL + 'brand/solana.svg'}
                  alt=""
                  width="22"
                  height="18"
                />{' '}
                SOL
              </dd>
            </div>
            <div>
              <dt>Network</dt>
              <dd>{cfg ? network(cfg) : loadError ? 'Unavailable' : 'Connecting…'}</dd>
            </div>
            <div>
              <dt>Pool address</dt>
              <dd className="mono" title={row?.address}>
                {row ? short(row.address) : '—'}
              </dd>
            </div>
          </dl>
          <RpcConnection disabled={!!busy} />
          <Link to="/docs/note" className="under-link">
            How to use a note <ArrowUpRight size={14} />
          </Link>
        </div>
        <div className="console">
          <div className="tabbar" role="group" aria-label="Operation">
            {(['Deposit', 'Withdraw'] as const).map((x) => (
              <button
                type="button"
                disabled={!!busy}
                key={x}
                className={x === tab ? 'active' : ''}
                aria-pressed={x === tab}
                onClick={() => {
                  reset();
                  const next = new URLSearchParams(params);
                  if (x === 'Withdraw') next.set('operation', 'withdraw');
                  else next.delete('operation');
                  setParams(next, { replace: true, preventScrollReset: true });
                }}
              >
                {x === tab && <motion.span className="tab-active" layoutId="pool-tab" />}
                <span>{x}</span>
              </button>
            ))}
          </div>
          <div className="console-inner">
            <div className="field-label">Pool amount</div>
            <div className="denoms" role="group" aria-label="SOL denomination">
              {POOLS.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  disabled={!!busy}
                  aria-label={p.id + ' SOL'}
                  aria-pressed={id === p.id}
                  className={id === p.id ? 'selected' : ''}
                  onClick={() => {
                    if (p.id !== id) {
                      reset();
                      setId(p.id);
                    }
                  }}
                >
                  {p.id}
                </button>
              ))}
            </div>
            <div className="amount-line">
              <div className="amount">
                <motion.span key={id} initial={{ y: 5 }} animate={{ y: 0 }}>
                  {id}
                </motion.span>
                <span className="unit">SOL</span>
              </div>
              <img
                className="sol-logomark amount-icon"
                src={import.meta.env.BASE_URL + 'brand/solana.svg'}
                alt=""
                width="34"
                height="28"
              />
            </div>
            {!cfg && !loadError && <div role="status" aria-label="Loading pool data" className="skeleton" />}
            {loadError && (
              <p role="status">
                {loadError}{' '}
                <button type="button" className="inline" onClick={() => setRefresh((v) => v + 1)}>
                  Retry
                </button>
              </p>
            )}
            {tab !== 'Withdraw' && <WalletConnection session={session} busy={!!busy} />}
            <form className="chain-form" noValidate onSubmit={submit}>
              <fieldset disabled={!!busy}>
                {tab === 'Deposit' && !note && <label>
                  Deposit method
                  <select value={noteMode} onChange={e => {
                    reset();
                    setNoteMode(e.target.value as typeof noteMode);
                  }}>
                    <option value="bearer">Create a withdrawal note</option>
                    <option value="encrypted">Create an encrypted backup</option>
                    <option value="invoice">Pay a deposit invoice</option>
                  </select>
                </label>}
                {tab === 'Deposit' && noteMode === 'invoice' && <>
                  <label>Public deposit invoice
                    <input value={invoiceText} autoComplete="off" autoCapitalize="none" autoCorrect="off" maxLength={257}
                      spellCheck={false} placeholder="Paste a public deposit invoice"
                      onChange={e => importInvoice(e.target.value)} />
                  </label>
                  {invoice && <label className="backup-confirm">
                    <input type="checkbox" checked={saved} onChange={e => setSaved(e.target.checked)} />
                    <span>I want to fund this invoice with {invoice.pool} SOL. The note holder can withdraw the funds.</span>
                  </label>}
                </>}
                {depositMessage && (
                  <p className="field-note" role="status">
                    {depositMessage}
                  </p>
                )}
                {tab === 'Deposit' && saved && cfg?.publicDevnetProofBytes && (
                  <>
                    <label>Withdrawal funding
                      <select value={independentFunding ? 'payer' : 'relayer'} onChange={e => setIndependentFunding(e.target.value === 'payer')}>
                        <option value="relayer">Use a funded relayer</option>
                        <option value="payer">Provide my own withdrawal payer</option>
                      </select>
                    </label>
                    {independentFunding && <label>Withdrawal payer address
                      <input value={withdrawalPayer} onChange={e => setWithdrawalPayer(e.target.value)}
                        autoCapitalize="none" spellCheck={false} placeholder="Solana wallet address" />
                      <span className="field-note">Use a wallet you control or a sponsor who has agreed to fund verification. This balance check reserves no funds.</span>
                    </label>}
                  </>
                )}
                {tab === 'Deposit' && depositTarget && cfg?.sponsor && (
                  <label>
                    Network fee payer
                    <select
                      value={useSponsor ? 'sponsor' : 'wallet'}
                      onChange={(e) => setUseSponsor(e.target.value === 'sponsor')}
                    >
                      <option value="wallet">My wallet · 1 signature</option>
                      <option value="sponsor">Sponsor · 2 signatures</option>
                    </select>
                  </label>
                )}
                {tab === 'Withdraw' && (
                  <>
                    {cfg?.devnetReleaseIssue && (
                      <p className="field-note" role="status">
                        You can export a withdrawal proof. Relayer submission is paused. {cfg.devnetReleaseIssue}
                      </p>
                    )}
                    <label>
                      Relayer
                      <select value={selected} onChange={(e) => setRelayerChoice(e.target.value)}>
                        <option value="">Self-submit · no relayer fee</option>
                        {directory?.operators.map((o) => (
                          <option key={o.address} value={o.address} disabled={!o.eligible}>
                            {short(o.worker)} · {(o.feeBps / 100).toFixed(2)}% · {o.status}
                          </option>
                        ))}
                      </select>
                    </label>
                    {quote && (
                      <p className="quote" role="status">
                        Relayer fee {formatUnits(BigInt(quote.feeLamports), 9)} SOL · Recipient
                        receives {formatUnits(BigInt(quote.recipientLamports), 9)} SOL
                      </p>
                    )}
                    <Link className="under-link" to={hostedLegacy ? '/relayers?network=custom' : '/relayers'}>
                      View all relayers <ArrowUpRight size={14} />
                    </Link>
                    <p>
                      Prepare a proof for your recipient. A payment receipt appears only after
                      on-chain settlement.
                    </p>
                  </>
                )}
                {tab !== 'Deposit' && (
                  <WithdrawalNoteInput key={inputVersion} genesis={deploymentGenesis} onNote={n => {
                    setWithdrawalNote(n);
                    if (n) setId(n.pool);
                    setPassword('');
                    setError('');
                    setProof(null);
                    setReceipt(null);
                  }} />
                )}
                {tab === 'Withdraw' && deploymentGenesis === devnetGenesis && (
                  <a className="under-link" href="/pool?operation=withdraw">Recover a custom Devnet note <ArrowUpRight size={14} /></a>
                )}
                {tab === 'Withdraw' && (
                  <label>
                    Recipient address
                    <input
                      value={recipient}
                      onChange={(e) => {
                        setRecipient(e.target.value);
                        setProof(null);
                      }}
                      placeholder="Base58 Solana address"
                      autoCorrect="off"
                      spellCheck={false}
                    />
                  </label>
                )}
                {tab === 'Withdraw' && settlementAvailable && (
                  <label>
                    Proof validity (slots)
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={validForSlots}
                      onChange={(event) => {
                        setValidForSlots(event.target.value);
                        setProof(null);
                      }}
                    />
                  </label>
                )}
                {((tab === 'Deposit' && !note && noteMode === 'encrypted') ||
                  (tab === 'Withdraw' && withdrawalNote?.encrypted)) && (
                  <label>
                    Backup password
                    <div className="password-field">
                      <KeyRound size={15} />
                      <input
                        autoComplete={tab === 'Deposit' ? 'new-password' : 'off'}
                        type="password"
                        placeholder={tab === 'Deposit' ? 'At least 10 characters' : 'Note password'}
                        value={password}
                        maxLength={1024}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                    </div>
                  </label>
                )}
                {tab === 'Withdraw' && withdrawalNote?.encrypted && <details className="note-options">
                  <summary>Convert encrypted backup</summary>
                  <p>Export a passwordless copy for this deposit. Anyone who holds that copy can withdraw.</p>
                  <button type="button" className="under-link" disabled={!password}
                    onClick={exportEncryptedNote}>Export withdrawal note <Download size={15} /></button>
                </details>}
                {tab === 'Deposit' && !note && noteMode !== 'invoice' ? (
                  <>
                    {noteHint && <p className="field-note" id="note-prerequisite">{noteHint}</p>}
                    {noteMode === 'bearer' && <p className="field-note">Anyone with the withdrawal note can spend this deposit. Keep your copy private.</p>}
                    <button
                      type="submit"
                      className="button primary wide"
                      disabled={!!noteHint || creating}
                      aria-describedby={noteHint ? 'note-prerequisite' : undefined}
                      aria-busy={creating}
                    >
                      {creating ? busy : noteMode === 'encrypted' ? 'Create encrypted note' : 'Create withdrawal note'}
                      {creating ? <LoaderCircle className="spin" size={16} /> : <ArrowRight size={16} />}
                    </button>
                  </>
                ) : (
                  <>
                    {tab === 'Deposit' && note && (
                      <>
                        <p className="field-note">
                          {saved
                            ? !cfg || !row?.initialized
                              ? 'Pool data must be available before you can sign this deposit.'
                              : walletMayDeposit(cfg) ? 'Sign the deposit to fund your saved note.'
                              : 'Note saved. No deposit has been signed.'
                            : 'Save your note somewhere private before funding it.'}
                        </p>
                        <button
                          type="button"
                          className="under-link"
                          onClick={() => {
                            const name = 'hurricash-' + id + '-' + note.commitment.slice(0, 10);
                            if ('text' in note) writeDownload(name + '.txt', note.text + '\n', 'text/plain');
                            else writeDownload(name + '.json', JSON.stringify(note, null, 2), 'application/json');
                            setExported(true);
                          }}
                        >
                          {'text' in note ? 'Download withdrawal note' : 'Download encrypted note'} <Download size={15} />
                        </button>
                        <label className="backup-confirm">
                          <input type="checkbox" disabled={!exported} checked={saved} onChange={e => setSaved(e.target.checked)} />
                          <span>I have saved my note in a private place.</span>
                        </label>
                        {saved && <details className="note-options">
                          <summary>Share a deposit invoice</summary>
                          <p>A payer can use this public invoice to fund your note with {id} SOL. Keep the withdrawal note private.</p>
                          <label>Public deposit invoice
                            <input readOnly value={encodeDepositInvoice(note)} onFocus={e => e.target.select()} />
                          </label>
                        </details>}
                      </>
                    )}
                    <button
                      type="submit"
                      className="button primary wide"
                      disabled={
                        !row?.initialized ||
                        (tab === 'Deposit' && !confirmingReceipt && (!account || !saved || !depositTarget || !!fundedEntry || !walletMayDeposit(cfg))) ||
                        (tab === 'Withdraw' && (!withdrawalNote || (withdrawalNote.encrypted && !password) || (!!selected && !quote)))
                      }
                    >
                      {tab === 'Deposit' ? confirmingReceipt
                        ? 'Check deposit entry' : 'Sign deposit' : 'Generate and verify proof'}
                      <ArrowRight size={16} />
                    </button>
                  </>
                )}
              </fieldset>
            </form>
            {busy && !creating && (
              <p role="status" className="work-status">
                <LoaderCircle className="spin" size={16} />
                {busy}
              </p>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            {receipt && tab !== 'Withdraw' && !fundedEntry?.alreadyFunded &&
              (!depositTarget || (activeReceipt?.commitment === depositTarget.commitment && activeReceipt.signature === receipt.signature)) && (
              <div className="chain-receipt" role="status" aria-label="Transaction receipt">
                <strong>
                  {receipt.state === 'finalized' ? 'Transaction finalized' : receipt.state}
                </strong>
                <code>{receipt.signature}</code>
              </div>
            )}
            {fundedEntry && tab === 'Deposit' && <div className="chain-receipt" role="status" aria-label="Deposit entry">
              <strong>{fundedEntry.alreadyFunded ? 'Deposit already funded' : 'Deposit entry confirmed'}</strong>
              <span>{fundedEntry.pool} SOL · Leaf {fundedEntry.index}</span>
              <code>{fundedEntry.entry}</code>
            </div>}
            {tab === 'Withdraw' && !proof && directory && cfg?.genesis === directory.genesis && (
              <SavedSponsoredWithdrawals directory={directory} />
            )}
            {proof && (
              <div className="chain-receipt">
                <strong>Withdrawal proof verified</strong>
                {quote && !cfg?.publicDevnetProofBytes && !cfg?.devnetReleaseIssue && (
                  <button
                    type="button"
                    className="under-link"
                    disabled={!!busy || !!job}
                    onClick={sendProof}
                  >
                    Send public proof to selected relayer <ArrowUpRight size={15} />
                  </button>
                )}
                {settlementAvailable && quote && endpoint && (
                  <SealedWithdrawal
                    key={proof.expiry + '/' + quote.relayer}
                    rpc={endpoint}
                    requireSponsorshipEstimate={devnetRelayer}
                    walletSession={devnetRelayer ? session : undefined}
                    id={id}
                    recipient={recipient.trim()}
                    quote={quote}
                    packet={proof.packet}
                    expiry={proof.expiry}
                    currentSlot={cfg?.slot ?? null}
                    newerDeposits={row?.count == null ? null : row.count - proof.checkpointCount}
                  />
                )}
                {job && (
                  <p role="status">
                    Operator verified the proof. Job <code>{job.id}</code>
                  </p>
                )}
                <button
                  className="under-link"
                  onClick={() =>
                    writeDownload(
                      'hurricash-withdrawal.bin',
                      proof.packet,
                      'application/octet-stream',
                    )
                  }
                >
                  Download proof <Download size={15} />
                </button>
                {settlementAvailable && (
                  <>
                    <button type="button" className="under-link" onClick={() =>
                      writeDownload('hurricash-payout.json', JSON.stringify(proof.terms, null, 2), 'application/json')
                    }>
                      Download payout terms <Download size={15} />
                    </button>
                    <Link className="under-link" to="/docs/withdrawals">
                      Prepare or settle with your own RPC <ArrowUpRight size={15} />
                    </Link>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
