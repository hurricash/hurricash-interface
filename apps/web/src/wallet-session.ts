import { useCallback, useEffect, useRef, useState } from 'react';
import { getWallets } from '@wallet-standard/app';
import type { Wallet, WalletAccount } from '@wallet-standard/base';
import type {
  StandardConnectFeature,
  StandardDisconnectFeature,
  StandardEventsFeature,
} from '@wallet-standard/features';
import type { SolanaSignTransactionFeature } from '@solana/wallet-standard-features';
import { walletChainForGenesis } from '@hurricash/sdk/network';

declare const __HC_GENESIS__: string;
const storageKey = 'hurri/wallet/' + __HC_GENESIS__;
const projectId = import.meta.env.VITE_HC_WALLETCONNECT_PROJECT_ID?.trim();
const chain = walletChainForGenesis(__HC_GENESIS__);
export const walletConnectEnabled = !!projectId && chain !== 'solana:localnet';
const topicPrefix = 'wc:';

export type SigningWallet = Pick<Wallet, 'accounts' | 'chains' | 'name'> & {
  features: SolanaSignTransactionFeature &
    Partial<StandardEventsFeature & StandardDisconnectFeature>;
};
type Extension = Wallet & SigningWallet & { features: StandardConnectFeature };
type Connection = { wallet: SigningWallet; account: WalletAccount; id: string };

function compatible(wallet: Wallet): wallet is Extension {
  return 'standard:connect' in wallet.features && 'solana:signTransaction' in wallet.features;
}

function preference() {
  try {
    return localStorage.getItem(storageKey);
  } catch {
    return null;
  }
}

function remember(id: string | null) {
  try {
    if (id) localStorage.setItem(storageKey, id);
    else localStorage.removeItem(storageKey);
  } catch {
    // Storage may be disabled. The connection still works in this tab.
  }
}

async function openWallet(
  target: Extension | 'walletconnect',
  signal: AbortSignal,
  showCode?: (uri: string) => void,
  saved?: string,
): Promise<Connection> {
  if (target === 'walletconnect') {
    if (!walletConnectEnabled) throw Error();
    const { connectWalletConnect } = await import('./wallet-connect');
    signal.throwIfAborted();
    const { wallet, topic } = await connectWalletConnect(
      projectId,
      __HC_GENESIS__,
      signal,
      showCode,
      saved?.slice(topicPrefix.length),
    );
    return { wallet, account: wallet.accounts[0], id: topicPrefix + topic };
  }
  const { accounts } =
    saved && target.accounts.length
      ? target
      : await target.features['standard:connect'].connect(saved ? { silent: true } : undefined);
  const account = accounts.find((a) => a.features.includes('solana:signTransaction'));
  if (!account || !getWallets().get().includes(target)) throw Error();
  return { wallet: target, account, id: 'extension:' + target.name };
}

export function useWalletLink() {
  const [wallets, setWallets] = useState<Extension[]>([]);
  const [connection, setConnection] = useState<Connection | null>(null);
  const active = useRef<Connection | null>(null);
  const pending = useRef<AbortController | null>(null);
  const [saved, setSaved] = useState(preference);
  const [restoring, setRestoring] = useState(false);
  const [pairing, setPairing] = useState<{ name: string; uri?: string } | null>(null);
  const [error, setError] = useState('');
  const wallet = connection?.wallet ?? null;
  const restoreTarget = saved?.startsWith(topicPrefix)
    ? 'walletconnect'
    : wallets.find((w) => 'extension:' + w.name === saved);

  const cancel = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    setPairing(null);
    setSaved(null);
    setRestoring(false);
    setError('');
  }, []);

  const select = useCallback((next: Connection | null) => {
    active.current = next;
    setConnection(next);
    remember(next?.id ?? null);
  }, []);

  useEffect(() => {
    const registry = getWallets();
    const sync = () => setWallets(registry.get().filter(compatible));
    sync();
    const offRegister = registry.on('register', sync);
    const offUnregister = registry.on('unregister', (...removed) => {
      if (removed.some((w) => Object.is(w, active.current?.wallet))) select(null);
      sync();
    });
    function changed(event: StorageEvent) {
      if (event.key !== storageKey && event.key !== null) return;
      const id = preference();
      if (id === active.current?.id) return;
      cancel();
      active.current = null;
      setConnection(null);
    }
    window.addEventListener('storage', changed);
    return () => {
      offRegister();
      offUnregister();
      window.removeEventListener('storage', changed);
      pending.current?.abort();
    };
  }, [cancel, select]);

  useEffect(() => {
    if (!saved || !restoreTarget) {
      setRestoring(false);
      return;
    }
    const attempt = new AbortController();
    pending.current = attempt;
    setRestoring(true);
    const timer = window.setTimeout(cancel, 10_000);
    void openWallet(restoreTarget, attempt.signal, undefined, saved)
      .then((next) => {
        if (!attempt.signal.aborted && preference() === saved) select(next);
      })
      .catch(() => {
        if (!attempt.signal.aborted && preference() === saved) remember(null);
      })
      .finally(() => {
        if (!attempt.signal.aborted) cancel();
      });
    return () => {
      clearTimeout(timer);
      attempt.abort();
    };
  }, [restoreTarget, saved, cancel, select]);

  useEffect(() => {
    if (!wallet) return;
    return wallet.features['standard:events']?.on('change', ({ accounts }) => {
      const current = active.current;
      if (!accounts || current?.wallet !== wallet) return;
      const account = accounts.find((a) => a.features.includes('solana:signTransaction'));
      select(account ? { ...current, account } : null);
    });
  }, [wallet, select]);

  async function connect(target: Extension | 'walletconnect') {
    cancel();
    const attempt = new AbortController();
    pending.current = attempt;
    const name = target === 'walletconnect' ? 'WalletConnect' : target.name;
    setPairing({ name });
    try {
      const next = await openWallet(target, attempt.signal, (uri) => {
        if (!attempt.signal.aborted) setPairing({ name, uri });
      });
      if (!attempt.signal.aborted) select(next);
    } catch {
      if (!attempt.signal.aborted) {
        setError(
          target === 'walletconnect'
            ? 'WalletConnect could not open a Solana session. Try a new code or choose another wallet.'
            : 'The wallet connection was not approved.',
        );
      }
    } finally {
      if (pending.current === attempt) {
        pending.current = null;
        setPairing(null);
      }
    }
  }

  async function disconnect() {
    cancel();
    select(null);
    try {
      await wallet?.features['standard:disconnect']?.disconnect();
    } catch {
      if (!active.current) setError('Disconnected here. Check connected apps in your wallet.');
    }
  }

  return {
    active,
    wallets,
    wallet,
    account: connection?.account ?? null,
    connect,
    disconnect,
    cancel,
    restoring,
    pairing,
    error,
  };
}
