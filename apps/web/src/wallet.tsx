import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ChevronRight, QrCode, Wallet as WalletIcon, X } from 'lucide-react';
import { getBase58Decoder } from '@solana/kit';
import { classicMainnetGenesis } from '@hurricash/classic/chain';
import type { ChainConfig } from '@hurricash/sdk/chain';
import { useWalletLink, walletConnectEnabled } from './wallet-session';

const QrCodeImage = lazy(async () => ({ default: (await import('qrcode.react')).QRCodeSVG }));

export type JobState = { signature: string; state: string; error?: string; slot?: number };
export const network = (cfg: ChainConfig) =>
  cfg.chain === 'solana:mainnet' && cfg.genesis === classicMainnetGenesis ? 'Solana Mainnet' : 'Unsupported network';
export const short = (s: string) => s.slice(0, 6) + '…' + s.slice(-5);
function useWalletSession() {
  const { active, ...link } = useWalletLink();
  const { wallet, account } = link;
  async function signTransaction(conf: ChainConfig, wire: Uint8Array<ArrayBuffer>) {
    if (conf.chain !== 'solana:mainnet' || conf.genesis !== classicMainnetGenesis)
      throw new Error('Signing requires Solana Mainnet.');
    if (!wallet || !account) throw new Error('Connect a wallet to sign.');
    if (active.current?.wallet !== wallet || active.current.account.address !== account.address)
      throw new Error('The active wallet account or network changed.');
    if (
      !account.chains.some((c) => c === conf.chain) ||
      !wallet.chains.some((c) => c === conf.chain)
    )
      throw new Error('Select ' + network(conf) + ' in your wallet.');
    let signed;
    try {
      [signed] = await wallet.features['solana:signTransaction'].signTransaction({
        account,
        chain: conf.chain as `solana:${string}`,
        transaction: Uint8Array.from(wire),
      });
    } catch {
      throw new Error('The wallet did not approve the transaction.');
    }
    const selected = active.current;
    if (
      selected?.wallet !== wallet ||
      selected.account.address !== account.address ||
      !selected.account.chains.some((c) => c === conf.chain) ||
      !wallet.accounts.some(
        (a) => a.address === account.address && a.chains.some((c) => c === conf.chain),
      )
    )
      throw new Error('The active wallet account or network changed.');
    if (!signed) throw new Error('The wallet did not return a signed transaction.');
    const received = Uint8Array.from(signed.signedTransaction),
      start = 1 + wire[0] * 64;
    if (conf.chain === 'solana:mainnet' && wire[0] === 1) {
      const { verifyMainnetWalletResult } = await import('./wallet-transaction');
      await verifyMainnetWalletResult(wire, received, account.address);
      if (active.current !== selected) throw Error('The active wallet account or network changed.');
      return received;
    }
    if (
      received.length !== wire.length ||
      received[0] !== wire[0] ||
      !wire.subarray(start).every((v, i) => received[start + i] === v)
    )
      throw new Error('The wallet returned a different transaction.');
    return received;
  }
  async function send(
    conf: ChainConfig,
    wire: Uint8Array<ArrayBuffer>,
    report: (j: JobState) => void,
    stage: (s: string) => void,
  ) {
    const { api, Unavailable } = await import('./connection');
    stage('Waiting for your wallet…');
    const received = await signTransaction(conf, wire);
    // The first signature identifies a wallet-paid transaction even if the reply is lost.
    const payerSignature = received.subarray(1, 65);
    const expected = payerSignature.some((byte) => byte !== 0)
      ? getBase58Decoder().decode(payerSignature)
      : null;
    if (expected) report({ signature: expected, state: 'signed' });
    const endpoint = expected && conf.directSubmission ? 'transactions' : 'relay';
    const broadcast = async () => {
      const reply = await api<JobState>(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: received,
      });
      if (expected && reply.signature !== expected)
        throw new Error('The transaction signature changed.');
      return reply;
    };
    let j: JobState;
    try {
      j = await broadcast();
    } catch (e) {
      if (!expected || !(e instanceof Unavailable)) throw e;
      j = { signature: expected, state: 'unknown' };
    }
    report(j);
    stage('Waiting for finality…');
    for (let i = 0; i < 110; i++) {
      try {
        const pending = await api<JobState>(endpoint + '/' + j.signature);
        if (pending.signature !== j.signature)
          throw new Error('The receipt is for another transaction.');
        report(pending);
        if (pending.state === 'finalized') return pending;
        if (pending.state === 'failed' || pending.state === 'expired')
          throw new Error(pending.error ?? 'The transaction did not finalize.');
        if (pending.state === 'unknown' && i % 5 === 4) await broadcast();
      } catch (e) {
        if (!(e instanceof Unavailable)) throw e;
      }
      await new Promise((r) => setTimeout(r, 1100));
    }
    throw new Error('The transaction is still pending. Its signature is shown below.');
  }
  return { ...link, send, signTransaction };
}
const WalletContext = createContext<ReturnType<typeof useWalletSession> | null>(null);

export function WalletProvider({ children }: PropsWithChildren) {
  const session = useWalletSession();
  return <WalletContext.Provider value={session}>{children}</WalletContext.Provider>;
}

export function useWallet() {
  const session = useContext(WalletContext);
  if (!session) throw new Error('A wallet session is required.');
  return session;
}

type WalletSession = ReturnType<typeof useWallet>;

function WalletPicker({ session, onDismiss }: { session: WalletSession; onDismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const { cancel, pairing } = session;
  const uri = pairing?.uri;

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => {
      element.close();
      cancel();
    };
  }, [cancel]);

  function close() {
    cancel();
    dialog.current?.close();
    onDismiss();
  }

  return createPortal(
    <dialog
      ref={dialog}
      aria-labelledby={title}
      className="wallet-picker"
      onCancel={close}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="modal">
        <div className="modal-top">
          <h2 id={title}>{uri ? 'WalletConnect' : 'Connect wallet'}</h2>
          <button
            type="button"
            className="icon-button"
            aria-label="Close wallet picker"
            onClick={close}
          >
            <X size={18} />
          </button>
        </div>
        {pairing ? (
          <div className="wallet-pending">
            {uri ? (
              <>
                <p role="status">Scan with a Solana wallet that supports WalletConnect.</p>
                <Suspense fallback={<div className="skeleton wallet-qr" />}>
                  <QrCodeImage
                    className="wallet-qr"
                    title="WalletConnect pairing code"
                    value={uri}
                    size={256}
                    marginSize={4}
                  />
                </Suspense>
                <a className="button primary wallet-mobile" href={uri} rel="noreferrer">
                  Open wallet app
                </a>
              </>
            ) : (
              <p role="status">Waiting for {pairing.name}…</p>
            )}
            <button type="button" className="inline" onClick={cancel}>
              <ArrowLeft size={15} /> Choose another wallet
            </button>
          </div>
        ) : (
          <div className="wallet-options">
            {session.wallets.map((w) => (
              <button
                type="button"
                key={w.name}
                className="wallet-choice"
                aria-label={'Connect ' + w.name}
                onClick={() => session.connect(w)}
              >
                {w.icon?.startsWith('data:image/') ? (
                  <img src={w.icon} alt="" width="28" height="28" />
                ) : (
                  <WalletIcon size={24} />
                )}
                <span>{w.name}</span>
                <ChevronRight size={17} />
              </button>
            ))}
            {walletConnectEnabled && (
              <button
                type="button"
                className="wallet-choice"
                onClick={() => session.connect('walletconnect')}
              >
                <img
                  src={import.meta.env.BASE_URL + 'brand/walletconnect.svg'}
                  alt=""
                  width="28"
                  height="28"
                />
                <span>WalletConnect</span>
                <QrCode size={18} />
              </button>
            )}
            {!walletConnectEnabled && !session.wallets.length && (
              <p>Open this page in a Solana wallet or enable its browser extension.</p>
            )}
            {session.error && (
              <p className="error" role="alert">
                {session.error}
              </p>
            )}
          </div>
        )}
      </div>
    </dialog>,
    document.body,
  );
}

export function WalletConnection({
  session,
  busy = false,
}: {
  session: WalletSession;
  busy?: boolean;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (session.account || busy) setOpen(false);
  }, [session.account, busy]);
  return (
    <div className="wallet-actions">
      {session.account ? (
        <>
          <span className="wallet-identity">
            <span>{session.wallet?.name}</span>
            <span className="mono" title={session.account.address}>
              {short(session.account.address)}
            </span>
          </span>
          <button
            type="button"
            disabled={busy}
            className="inline"
            onClick={() => session.disconnect()}
          >
            Disconnect
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            disabled={busy}
            className="button wallet-button"
            aria-haspopup="dialog"
            onClick={() => {
              session.cancel();
              setOpen(true);
            }}
          >
            <WalletIcon size={16} />
            {session.restoring ? 'Reconnecting…' : 'Connect wallet'}
          </button>
          {open && <WalletPicker session={session} onDismiss={() => setOpen(false)} />}
        </>
      )}
      {!open && session.error && <p role="alert">{session.error}</p>}
    </div>
  );
}
