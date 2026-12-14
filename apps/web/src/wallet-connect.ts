import SignClient from '@walletconnect/sign-client';
import {
  address,
  getAddressEncoder,
  getBase58Encoder,
  getBase64Decoder,
  getBase64Encoder,
  getPublicKeyFromAddress,
  getTransactionDecoder,
  getTransactionEncoder,
  signatureBytes,
  verifySignature,
} from '@solana/kit';
import { walletChainForGenesis } from '@hurricash/sdk/network';
import type { WalletAccount } from '@wallet-standard/base';
import type { SigningWallet } from './wallet-session';

type Session = Pick<
  ReturnType<SignClient['session']['get']>,
  'topic' | 'expiry' | 'acknowledged' | 'namespaces'
>;
type SignResponse = { signature?: string; transaction?: string };
const method = 'solana_signTransaction';
const reason = { code: 6000, message: 'User disconnected.' };
let clientPromise: Promise<SignClient> | undefined;

// WalletConnect uses the first 32 characters of Solana's genesis hash for CAIP-2.
function chainIdFor(genesis: string) {
  return 'solana:' + genesis.slice(0, 32);
}

function getClient(projectId: string, genesis: string) {
  clientPromise ??= SignClient.init({
    projectId,
    customStoragePrefix: 'hurri-' + genesis,
    logger: 'silent',
    telemetryEnabled: false,
    metadata: {
      name: 'Hurricash',
      description: 'Private SOL transactions',
      url: location.origin,
      icons: [location.origin + '/brand/symbol-display.svg'],
    },
  }).catch((error) => {
    clientPromise = undefined;
    throw error;
  });
  return clientPromise;
}

function approvedAccounts(session: Session, genesis: string): WalletAccount[] {
  const chainId = chainIdFor(genesis);
  const permissions = session.namespaces[chainId] ?? session.namespaces.solana;
  if (
    !session.acknowledged ||
    !Number.isSafeInteger(session.expiry) ||
    session.expiry <= Date.now() / 1000 ||
    !permissions?.methods.includes(method) ||
    (permissions.chains && !permissions.chains.includes(chainId))
  )
    return [];
  return permissions.accounts
    .filter((id) => id.startsWith(chainId + ':'))
    .map((id) => {
      const key = address(id.slice(chainId.length + 1));
      return {
        address: key,
        publicKey: getAddressEncoder().encode(key),
        chains: [walletChainForGenesis(genesis)],
        features: ['solana:signTransaction'],
      };
    });
}

// WalletConnect wallets can return the signed transaction or just the signer's signature.
async function signedWire(wire: Uint8Array, signer: string, response: SignResponse) {
  const account = address(signer);
  const original = getTransactionDecoder().decode(wire);
  const signed = response.transaction
    ? getTransactionDecoder().decode(getBase64Encoder().encode(response.transaction))
    : null;
  const signature = signed
    ? signed.signatures[account]
    : signatureBytes(getBase58Encoder().encode(response.signature ?? ''));
  if (
    !Object.hasOwn(original.signatures, account) ||
    !signature ||
    !(await verifySignature(
      await getPublicKeyFromAddress(account),
      signature,
      original.messageBytes,
    ))
  )
    throw Error('Invalid wallet signature.');
  // Keep the original message and every other signer's slot, including a sponsor's.
  return Uint8Array.from(
    getTransactionEncoder().encode({
      ...original,
      signatures: { ...original.signatures, [account]: signature },
    }),
  );
}

export function sessionWallet(
  client: SignClient,
  session: Session,
  genesis: string,
): SigningWallet {
  const { topic } = session;
  const chain = walletChainForGenesis(genesis);
  const chainId = chainIdFor(genesis);
  let accounts = approvedAccounts(session, genesis);
  if (!accounts.length) throw Error('No approved Solana signer.');

  function currentAccounts() {
    try {
      return approvedAccounts(client.session.get(topic), genesis);
    } catch {
      // A remote disconnect may remove the session while a request is in flight.
      return [];
    }
  }

  return {
    name: 'WalletConnect',
    chains: [chain],
    get accounts() {
      return accounts;
    },
    features: {
      'standard:disconnect': {
        version: '1.0.0',
        disconnect: () => client.disconnect({ topic, reason }),
      },
      'standard:events': {
        version: '1.0.0',
        on: (_, change) => {
          function update(next: WalletAccount[]) {
            accounts = next;
            change({ accounts });
          }
          function end(event: { topic: string }) {
            if (event.topic === topic) update([]);
          }
          function refresh(event: { topic: string }) {
            if (event.topic === topic) update(currentAccounts());
          }
          function changed({
            topic: target,
            params,
          }: {
            topic: string;
            params: { event: { name: string; data: unknown } };
          }) {
            if (target !== topic) return;
            const { name, data } = params.event;
            if (
              name === 'chainChanged' &&
              data !== chainId &&
              data !== chain &&
              data !== genesis.slice(0, 32)
            )
              update([]);
            if (name === 'accountsChanged') {
              const authorized = currentAccounts();
              update(
                authorized.filter(
                  (a) =>
                    Array.isArray(data) &&
                    (data.includes(a.address) || data.includes(chainId + ':' + a.address)),
                ),
              );
            }
          }
          client.on('session_update', refresh);
          client.on('session_event', changed);
          client.on('session_expire', end);
          client.on('session_delete', end);
          return () => {
            client.off('session_update', refresh);
            client.off('session_event', changed);
            client.off('session_expire', end);
            client.off('session_delete', end);
          };
        },
      },
      'solana:signTransaction': {
        version: '1.0.0',
        supportedTransactionVersions: ['legacy', 0],
        async signTransaction(...inputs) {
          const results = [];
          for (const input of inputs) {
            const signer = input.account.address;
            const authorized = () =>
              accounts.some((a) => a.address === signer) &&
              currentAccounts().some((a) => a.address === signer);
            if (input.chain !== chain || !authorized()) throw Error('The wallet session changed.');
            const response = await client.request<SignResponse>({
              topic,
              chainId,
              request: {
                method,
                params: { transaction: getBase64Decoder().decode(input.transaction) },
              },
            });
            if (!authorized()) throw Error('The wallet session changed.');
            results.push({
              signedTransaction: await signedWire(input.transaction, signer, response),
            });
          }
          return results;
        },
      },
    },
  };
}

export async function connectWalletConnect(
  projectId: string,
  genesis: string,
  signal: AbortSignal,
  showCode?: (uri: string) => void,
  savedTopic?: string,
) {
  const client = await getClient(projectId, genesis);
  signal.throwIfAborted();
  if (savedTopic) {
    const session = client.session.get(savedTopic);
    return { wallet: sessionWallet(client, session, genesis), topic: savedTopic };
  }
  if (!showCode) throw Error();
  const { uri, approval } = await client.connect({
    optionalNamespaces: {
      solana: {
        chains: [chainIdFor(genesis)],
        methods: [method],
        events: ['accountsChanged', 'chainChanged'],
      },
    },
  });
  if (!uri?.startsWith('wc:')) throw Error();
  const pairing = uri.slice(3).split('@')[0];
  const cancel = () => void client.core.pairing.disconnect({ topic: pairing }).catch(() => {});
  if (signal.aborted) cancel();
  else {
    signal.addEventListener('abort', cancel, { once: true });
    showCode(uri);
  }
  try {
    const session = await approval();
    try {
      signal.throwIfAborted();
      return { wallet: sessionWallet(client, session, genesis), topic: session.topic };
    } catch (error) {
      void client.disconnect({ topic: session.topic, reason }).catch(() => {});
      throw error;
    }
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}
