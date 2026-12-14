import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { address } from '@solana/kit';
import { bytesToHex, type PoolId } from '@hurricash/sdk';
import { walletTransaction } from '@hurricash/sdk/chain';
import { formatUnits, type Directory, type Quote } from '@hurricash/sdk/relayers';
import { makeClassicNote, openClassicNote, type ClassicTerms } from '@hurricash/classic';
import {
  classicContext,
  classicMainnetGenesis,
  classicDevnetGenesis,
  classicPools,
  classicDepositInstruction,
  classicWithdrawInstruction,
  readClassicEntry,
  readClassicLeaves,
  readClassicPool,
  assertClassicRelease,
  type ClassicPin,
} from '@hurricash/classic/chain';
import { activeEndpoint, nodeAt } from './connection';
import {
  checkPayout,
  rememberPayout,
  restoreTracking,
  sendClassicPayout,
  type Tracking,
} from './classic-client';
import { checkedClassicQuote, classicDirectory, mayCheckWorker, RelayerHealthError } from './relayer-health';
import { short, useWallet, WalletConnection } from './wallet';
import { RpcConnection } from './RpcConnection';
import { poolPriorityFeeLamports, signatureFeeLamports } from './pool-fees';

const cliFile = import.meta.env.VITE_HC_CLASSIC_CLI;
const cliDownload =
  typeof cliFile === 'string' && /^hurricash-cli-\d+\.\d+\.\d+\.tgz$/.test(cliFile)
    ? import.meta.env.BASE_URL + 'downloads/' + cliFile
    : 'https://hurri.cash/downloads/hurricash-cli-0.9.0.tgz';

function saveNote(text: string) {
  const url = URL.createObjectURL(new Blob([text, '\n'], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `hurricash-v2-${Date.now()}.txt`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function prove(note: string, leaves: Uint8Array[], terms: ClassicTerms, signal: AbortSignal) {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./classic.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<{ proof: Uint8Array; nullifier: Uint8Array; root: Uint8Array }>((resolve, reject) => {
    signal.onabort = () => reject(signal.reason);
    worker.onmessage = (event) =>
      event.data.error ? reject(Error(event.data.error)) : resolve(event.data.result);
    worker.onerror = () => reject(Error('The local prover failed to load.'));
    worker.postMessage({ note, leaves, terms });
  }).finally(() => {
    signal.onabort = null;
    worker.terminate();
  });
}

export default function ClassicPool({ pin }: { pin: ClassicPin }) {
  const [params, setParams] = useSearchParams();
  const withdraw = params.get('operation') === 'withdraw';
  const priorityFee = poolPriorityFeeLamports(pin.genesis);
  const denominations = classicPools(pin.genesis);
  const [id, setId] = useState<PoolId>(denominations[0].id);
  const rpc = activeEndpoint();
  const node = rpc ? nodeAt(rpc) : null;
  const wallet = useWallet();
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof readClassicPool>>>(null);
  const [chainError, setChainError] = useState('');
  const [directory, setDirectory] = useState<Directory | null>(null);
  const [relayer, setRelayer] = useState<string | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState('');
  const [quoteRevision, retryQuote] = useState(0);
  const [note, setNote] = useState<Awaited<ReturnType<typeof makeClassicNote>> | null>(null);
  const [saved, setSaved] = useState(false),
    [downloaded, setDownloaded] = useState(false);
  const [input, setInput] = useState(''),
    [recipient, setRecipient] = useState('');
  const [notePool, setNotePool] = useState<PoolId | null>(null);
  const [noteIssue, setNoteIssue] = useState('');
  const inputVersion = useRef(0);
  const hasAmount = !withdraw || (notePool !== null && notePool === id && !!input.trim());
  async function readNote(value: string | File) {
    const version = ++inputVersion.current;
    setNotePool(null);
    setQuote(null);
    setNoteIssue('');
    setError('');
    setInput(typeof value === 'string' ? value : '');
    if (typeof value === 'string' && !value.trim()) return;
    if (typeof value !== 'string' && value.size > 256) {
      setNoteIssue('Choose a v2 text note.');
      return;
    }
    try {
      const text = (typeof value === 'string' ? value : await value.text()).trim();
      const opened = await openClassicNote(text);
      opened.secret.fill(0);
      if (inputVersion.current !== version) return;
      if (opened.context.genesis !== pin.genesis) {
        setNoteIssue('This note belongs to a different network.');
        return;
      }
      setInput(text);
      setId(opened.context.id);
      setNotePool(opened.context.id);
    } catch {
      if (inputVersion.current === version) setNoteIssue('Enter a complete, valid v2 note.');
    }
  }
  const [busy, setBusy] = useState(''),
    lock = useRef(false);
  const transaction = useRef<AbortController | null>(null);
  useEffect(() => () => transaction.current?.abort(), []);
  const [status, setStatus] = useState(''),
    [error, setError] = useState('');
  const [pending, setPending] = useState(() => restoreTracking(pin.genesis));
  const [revision, refresh] = useState(0);
  const selected = relayer ?? '';
  useEffect(() => {
    if (relayer === null && !lock.current) {
      const first = directory?.operators.find((op) => op.eligible);
      if (first) setRelayer(first.address);
    }
  }, [directory, relayer]);
  const current = directory?.operators.find((op) => op.address === selected);
  function track(p: Tracking | null) {
    rememberPayout(pin.genesis, p);
    setPending(p);
  }

  useEffect(() => {
    let live = true,
      timer: ReturnType<typeof setTimeout>;
    setSnapshot(null);
    setChainError('');
    if (!hasAmount) return;
    async function check() {
      try {
        if (!node) throw Error('Select a Solana RPC to open v2 pools.');
        await assertClassicRelease(node, pin);
        const ctx = await classicContext(pin.genesis, id);
        const state = await readClassicPool(node, ctx, pin.slot);
        if (!state) throw Error('This denomination is not initialized in the v2 program.');
        if (live) {
          setSnapshot(state);
          setChainError('');
        }
      } catch (e) {
        if (live) {
          setSnapshot(null);
          setChainError(e instanceof Error ? e.message : 'Pool unavailable.');
        }
      }
      if (live) timer = setTimeout(check, 20000);
    }
    void check();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [node, pin, id, revision, hasAmount]);

  useEffect(() => {
    if (!withdraw || !node) return;
    const request = new AbortController();
    let live = true,
      timer: ReturnType<typeof setTimeout>;
    async function update() {
      try {
        const list = await classicDirectory(await node!.directory(), pin, request.signal);
        if (live) setDirectory(list);
      } catch {
        if (live) setDirectory(null);
      }
      if (live) timer = setTimeout(update, 15000);
    }
    void update();
    return () => {
      live = false;
      request.abort();
      clearTimeout(timer);
    };
  }, [node, withdraw, pin]);

  useEffect(() => {
    const check = new AbortController();
    setQuote(null);
    setQuoteError('');
    if (node && withdraw && selected && hasAmount) {
      (async () => {
        if (!current) throw Error('This relayer is unavailable.');
        const q = await checkedClassicQuote(node, id, selected, pin, check.signal);
        if (!check.signal.aborted) setQuote(q);
      })().catch((e) => {
        if (!check.signal.aborted) setQuoteError(e instanceof Error ? e.message : 'Relayer unavailable.');
      });
    }
    return () => check.abort();
  }, [
    node,
    withdraw,
    selected,
    hasAmount,
    current?.eligible,
    current?.status,
    current?.worker,
    current?.feeBps,
    current?.endpoint,
    id,
    pin,
    revision,
    quoteRevision,
  ]);

  useEffect(() => {
    if (!pending || !rpc) return;
    let live = true,
      timer: ReturnType<typeof setTimeout>;
    async function inspect() {
      try {
        const result = await checkPayout(rpc!, pin, pending!);
        if (!live) return;
        if (result.state === 'finalized') {
          setStatus('Payout finalized in slot ' + result.slot + '.');
          setError('');
          setInput('');
          track(null);
          refresh((x) => x + 1);
          return;
        }
        if (result.state === 'failed' || result.state === 'expired') {
          setError(
            result.state === 'failed'
              ? 'Solana rejected the payout. You can try again with the same note.'
              : 'The authorization expired before a finalized payout was found. You can generate a fresh proof.',
          );
          track(null);
          return;
        }
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : 'Could not check the payout.');
      }
      if (live) timer = setTimeout(inspect, 4500);
    }
    void inspect();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [pending, rpc, pin, revision]);

  function resetForm() {
    inputVersion.current++;
    setInput('');
    setNotePool(null);
    setNoteIssue('');
    setNote(null);
    setSaved(false);
    setDownloaded(false);
    setError('');
    setStatus('');
  }
  async function create() {
    if (lock.current) return;
    lock.current = true;
    setBusy('Creating withdrawal note…');
    setError('');
    try {
      setNote(await makeClassicNote(await classicContext(pin.genesis, id)));
    } catch {
      setError('The note could not be created on this device.');
    } finally {
      lock.current = false;
      setBusy('');
    }
  }

  async function transact() {
    if (lock.current || !node || !snapshot || !hasAmount || (withdraw && pending)) return;
    lock.current = true;
    setBusy('Checking the pool…');
    setError('');
    setStatus('');
    const abort = new AbortController();
    transaction.current = abort;
    try {
      await assertClassicRelease(node, pin);
      const ctx = await classicContext(pin.genesis, id);
      const head = await node.config();
      const state = await readClassicPool(node, ctx, head.slot);
      if (!state) throw Error('The selected v2 pool is unavailable.');
      if (!withdraw) {
        if (!note || !saved || !downloaded || !wallet.account)
          throw Error('Save the note and connect the depositing wallet.');
        const opened = await openClassicNote(note.text);
        try {
          if (
            opened.context.pool !== ctx.pool ||
            bytesToHex(opened.commitment) !== bytesToHex(note.commitment)
          )
            throw Error('The note belongs to another pool.');
        } finally {
          opened.secret.fill(0);
        }
        if (await readClassicEntry(node, ctx, note.commitment, head.slot)) {
          setStatus('This note already has a finalized deposit.');
          return;
        }
        const owner = address(wallet.account.address);
        const ix = await classicDepositInstruction(ctx, owner, note.commitment, state.count);
        abort.signal.throwIfAborted();
        const receipt = await wallet.send(
          head,
          walletTransaction(head, owner, [ix], priorityFee),
          (job) => setStatus('Deposit signature: ' + job.signature),
          setBusy,
        );
        if (!(await readClassicEntry(node, ctx, note.commitment, receipt.slot ?? head.slot)))
          throw Error('The deposit entry is unavailable. Keep the note and check it before retrying.');
        setStatus('Deposit finalized. ' + receipt.signature);
        setNote(null);
        setSaved(false);
        setDownloaded(false);
        refresh((x) => x + 1);
        return;
      }

      const to = address(recipient.trim()),
        text = input.trim();
      const opened = await openClassicNote(text);
      try {
        if (opened.context.pool !== ctx.pool || opened.context.genesis !== pin.genesis)
          throw Error('The note does not match this network or pool.');
      } finally {
        opened.secret.fill(0);
      }
      if (!selected && !wallet.account) throw Error('Connect the wallet paying the network fee.');
      if (selected) setBusy('Checking the relayer…');
      const chosen = selected ? await checkedClassicQuote(node, id, selected, pin, abort.signal) : null;
      if (chosen) {
        if (
          !quote ||
          chosen.worker !== quote.worker ||
          chosen.feeLamports !== quote.feeLamports ||
          chosen.endpoint !== quote.endpoint ||
          chosen.relayer !== quote.relayer
        )
          throw Error('The quote changed. Review the fee and try again.');
      }
      const terms: ClassicTerms = {
        recipient: to,
        feeRecipient: chosen?.worker ?? to,
        feeLamports: BigInt(chosen?.feeLamports ?? '0'),
        expirySlot: BigInt(head.slot + 900),
      };
      setBusy('Generating the proof on this device…');
      const leaves = await readClassicLeaves(node, ctx, state.observedSlot, state.count);
      const packet = await prove(text, leaves, terms, abort.signal);
      if (bytesToHex(packet.root) !== bytesToHex(state.root))
        throw Error('The reconstructed root does not match the pool.');
      const currentHead = await node.config();
      const fresh = await readClassicPool(node, ctx, currentHead.slot);
      if (
        !fresh?.roots.some((root) => bytesToHex(root) === bytesToHex(packet.root)) ||
        BigInt(currentHead.slot) >= terms.expirySlot
      )
        throw Error('The checkpoint expired. Generate a new proof.');
      await assertClassicRelease(node, pin);
      const p: Tracking = {
        genesis: pin.genesis,
        id,
        recipient: to,
        feeRecipient: terms.feeRecipient,
        fee: String(terms.feeLamports),
        nullifier: bytesToHex(packet.nullifier),
        expiry: Number(terms.expirySlot),
      };
      if (chosen) {
        abort.signal.throwIfAborted();
        setBusy('Submitting the withdrawal…');
        track(p);
        const sig = await sendClassicPayout(chosen, p, packet.root, packet.proof);
        if (sig) track({ ...p, signature: sig });
      } else {
        const payer = address(wallet.account!.address);
        const ix = await classicWithdrawInstruction(ctx, payer, {
          ...packet,
          recipient: to,
          feeRecipient: to,
          fee: 0n,
          expiry: terms.expirySlot,
        });
        abort.signal.throwIfAborted();
        await wallet.send(
          currentHead,
          walletTransaction(currentHead, payer, [ix], priorityFee),
          (job) => {
            track({ ...p, signature: job.signature });
          },
          setBusy,
        );
      }
    } catch (e) {
      if (e instanceof RelayerHealthError) {
        setQuote(null);
        setQuoteError(e.message);
      } else {
        setError(e instanceof Error ? e.message : 'The transaction could not be completed.');
      }
    } finally {
      transaction.current = null;
      lock.current = false;
      setBusy('');
    }
  }

  return (
    <section className="pool-section" aria-busy={hasAmount && !snapshot && !chainError}>
      <div className="wrap split lab-grid">
        <div className="pool-copy">
          <h1>
            SOL pools<span>.</span>
          </h1>
          <p className="intro">
            Save a v2 note when depositing. Withdraw to a recipient of your choice in one Solana transaction.
          </p>
          <dl className="pool-spec">
            {(pin.genesis === classicMainnetGenesis || pin.genesis === classicDevnetGenesis) && (
              <div>
                <dt>Network</dt>
                <dd>{pin.genesis === classicMainnetGenesis ? 'Solana Mainnet' : 'Solana Devnet'}</dd>
              </div>
            )}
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
          </dl>
          <RpcConnection disabled={!!busy} />
          {cliDownload && (
            <p className="field-note">
              <a className="under-link" href={cliDownload} download>
                Download the CLI
              </a>
              {' · '}
              <a className="under-link" href={cliDownload + '.sha256'}>
                SHA-256 checksum
              </a>
            </p>
          )}
          {pin.genesis !== classicMainnetGenesis && (
            <Link className="under-link" to="/pool?version=1&operation=withdraw">
              Recover a v1 note
            </Link>
          )}
        </div>
        <div className="console">
          <div className="tabbar" role="group" aria-label="Operation">
            {['Deposit', 'Withdraw'].map((tab, i) => (
              <button
                type="button"
                disabled={!!busy}
                className={withdraw === !!i ? 'active' : ''}
                key={tab}
                aria-pressed={withdraw === !!i}
                onClick={() => {
                  if (withdraw !== !!i) {
                    resetForm();
                    setParams(i ? { operation: 'withdraw' } : {}, {
                      replace: true,
                      preventScrollReset: true,
                    });
                  }
                }}
              >
                {withdraw === !!i && <span className="tab-active" />}
                <span>{tab}</span>
              </button>
            ))}
          </div>
          <div className="console-inner">
            {!withdraw && (
              <>
                <div className="field-label">Pool amount</div>
                <div className="denoms" role="group" aria-label="SOL denomination">
                  {denominations.map((p) => (
                    <button
                      type="button"
                      key={p.id}
                      disabled={!!busy}
                      className={p.id === id ? 'selected' : ''}
                      aria-label={p.id + ' SOL'}
                      aria-pressed={p.id === id}
                      onClick={() => {
                        if (p.id !== id) {
                          resetForm();
                          setId(p.id);
                        }
                      }}
                    >
                      {p.id} SOL
                    </button>
                  ))}
                </div>
              </>
            )}
            <form
              className="chain-form"
              onSubmit={(e) => {
                e.preventDefault();
                void transact();
              }}
            >
              <fieldset disabled={!!busy}>
                {!withdraw && <WalletConnection session={wallet} busy={!!busy} />}
                {withdraw ? (
                  <>
                    <label>
                      Withdrawal note
                      <input
                        type="password"
                        value={input}
                        onChange={(e) => void readNote(e.target.value)}
                        maxLength={256}
                        autoCapitalize="none"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="Paste your v2 note"
                      />
                    </label>
                    <label className="backup-picker">
                      <span>Choose note file</span>
                      <input
                        type="file"
                        aria-label="Note backup file"
                        accept=".txt,text/plain"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (file) await readNote(file);
                        }}
                      />
                    </label>
                    {noteIssue && <p role="alert">{noteIssue}</p>}
                    {hasAmount && <p className="field-note" role="status">Note amount <strong>{id} SOL</strong></p>}
                    <label>
                      Recipient address
                      <input
                        value={recipient}
                        onChange={(e) => setRecipient(e.target.value)}
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                      />
                    </label>
                    <label>
                      Relayer
                      <select
                        value={selected}
                        onChange={(e) => {
                          if (selected !== e.target.value) {
                            setRelayer(e.target.value);
                            setQuote(null);
                          }
                        }}
                      >
                        <option value="">Self-submit · no relayer fee</option>
                        {directory?.operators.map((op) => (
                          <option key={op.address} value={op.address} disabled={!mayCheckWorker(directory!, op)}>
                            {short(op.worker)} · {(op.feeBps / 100).toFixed(2)}% · {!op.eligible && mayCheckWorker(directory!, op) ? 'Check availability' : op.status}
                          </option>
                        ))}
                      </select>
                    </label>
                    {hasAmount && quote && (
                      <p className="quote" role="status">
                        Relayer fee {formatUnits(BigInt(quote.feeLamports), 9)} SOL · Recipient receives{' '}
                        {formatUnits(BigInt(quote.recipientLamports), 9)} SOL
                      </p>
                    )}
                    {hasAmount && selected && !quote && !quoteError && <p role="status">Checking the relayer…</p>}
                    {hasAmount && quoteError && (
                      <p role="status">
                        {quoteError}{' '}
                        {directory && current && mayCheckWorker(directory, current) && (
                          <button type="button" className="inline" onClick={() => retryQuote((n) => n + 1)}>
                            Retry relayer check
                          </button>
                        )}
                      </p>
                    )}
                    {!selected && (
                      <>
                        <p className="field-note">
                          Your connected wallet will be visible as the network fee payer.
                        </p>
                        <WalletConnection session={wallet} busy={!!busy} />
                      </>
                    )}
                  </>
                ) : (
                  <>
                    {!note ? (
                      <button type="button" className="button primary wide" onClick={create}>
                        Create withdrawal note
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="under-link"
                          onClick={() => {
                            saveNote(note.text);
                            setDownloaded(true);
                          }}
                        >
                          Download withdrawal note
                        </button>
                        <label className="backup-confirm">
                          <input
                            type="checkbox"
                            disabled={!downloaded}
                            checked={saved}
                            onChange={(e) => setSaved(e.target.checked)}
                          />
                          <span>I have saved my note in a private place.</span>
                        </label>
                        <p className="field-note">
                          Anyone with the note can withdraw this deposit. Your wallet also funds the account
                          rent for its spend record when depositing.
                        </p>
                      </>
                    )}
                  </>
                )}
                {priorityFee > 0n && (withdraw ? !selected : !!note) && (
                  <p className="field-note">
                    Estimated network fee {formatUnits(signatureFeeLamports + priorityFee, 9)} SOL, including{' '}
                    {formatUnits(priorityFee, 9)} SOL for priority.{!withdraw && ' Account rent is separate.'}
                  </p>
                )}
                {(withdraw || note) && (
                  <button
                    type="submit"
                    className="button primary wide"
                    disabled={
                      !snapshot ||
                      !!busy ||
                      (withdraw
                        ? !hasAmount ||
                          !recipient ||
                          !!pending ||
                          (!!selected && !quote) ||
                          (!selected && !wallet.account)
                        : !saved || !wallet.account)
                    }
                  >
                    {busy || (withdraw ? 'Withdraw SOL' : 'Sign deposit')}
                  </button>
                )}
              </fieldset>
            </form>
            {chainError && <p role="status">{chainError}</p>}
            {error && <p role="alert">{error}</p>}
            {status && <p role="status">{status}</p>}
            {pending && (
              <div className="chain-receipt">
                <strong>Tracking withdrawal</strong>
                {pending.signature && <code>{pending.signature}</code>}
                <p>The payout is confirmed when its spend record finalizes on Solana.</p>
                <button type="button" className="under-link" onClick={() => refresh((n) => n + 1)}>
                  Check payout receipt
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
