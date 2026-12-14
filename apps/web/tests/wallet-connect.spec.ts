import { test, expect } from '@playwright/test';
import { EventEmitter } from 'node:events';
import type SignClient from '@walletconnect/sign-client';
import {
  AccountRole,
  address,
  appendTransactionMessageInstruction,
  blockhash,
  compileTransaction,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase58Decoder,
  getBase64Decoder,
  getTransactionEncoder,
  partiallySignTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from '@solana/kit';
import { sessionWallet } from '../src/wallet-connect';

const genesis = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const chainId = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const method = 'solana_signTransaction';
const system = '11111111111111111111111111111111';

function fixture(signer: string) {
  const session: Parameters<typeof sessionWallet>[1] = {
    topic: 'current',
    acknowledged: true,
    expiry: Math.floor(Date.now() / 1000) + 300,
    namespaces: {
      solana: {
        methods: [method],
        chains: [chainId],
        accounts: [chainId + ':' + signer],
        events: ['accountsChanged', 'chainChanged'],
      },
    },
  };
  const events = new EventEmitter();
  const client = Object.assign(events, {
    session: { get: () => session },
  }) as unknown as SignClient;
  return { client, session, events };
}

test('WalletConnect restores only a live session authorized for this chain and signing method', () => {
  const { session, client, events } = fixture(system);
  expect(() =>
    sessionWallet(client, session, 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'),
  ).toThrow();
  expect(() => sessionWallet(client, { ...session, expiry: 1 }, genesis)).toThrow();
  expect(() => sessionWallet(client, { ...session, acknowledged: false }, genesis)).toThrow();
  const wallet = sessionWallet(client, session, genesis);
  const changes: number[] = [];
  const off = wallet.features['standard:events']!.on('change', ({ accounts }) => {
    changes.push(accounts!.length);
  });
  events.emit('session_delete', { topic: 'another session' });
  expect(wallet.accounts[0].address).toBe(system);
  session.namespaces.solana.methods = ['solana_signAndSendTransaction'];
  events.emit('session_update', { topic: session.topic });
  expect(wallet.accounts).toHaveLength(0);
  expect(() => sessionWallet(client, session, genesis)).toThrow();
  off();
  events.emit('session_expire', { topic: session.topic });
  expect(changes).toEqual([0]);
});

test('either WalletConnect response signs the requested message and preserves a separate fee payer', async () => {
  const payer = await generateKeyPairSigner();
  const signer = await generateKeyPairSigner();
  const original = pipe(
    createTransactionMessage({ version: 'legacy' }),
    (m) => setTransactionMessageFeePayer(payer.address, m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: blockhash(system), lastValidBlockHeight: 1n },
        m,
      ),
    (m) =>
      appendTransactionMessageInstruction(
        {
          programAddress: address(system),
          accounts: [{ address: signer.address, role: AccountRole.READONLY_SIGNER }],
        },
        m,
      ),
    compileTransaction,
  );
  const payerSigned = await partiallySignTransaction([payer.keyPair], original);
  const walletSigned = await partiallySignTransaction([signer.keyPair], original);
  const both = await partiallySignTransaction([signer.keyPair], payerSigned);
  const encoder = getTransactionEncoder();
  const wire = Uint8Array.from(encoder.encode(payerSigned));
  const { client, session } = fixture(signer.address);
  const wallet = sessionWallet(client, session, genesis);
  const sign = () =>
    wallet.features['solana:signTransaction'].signTransaction({
      transaction: wire,
      account: wallet.accounts[0],
      chain: 'solana:mainnet',
    });
  for (const result of [
    { signature: getBase58Decoder().decode(walletSigned.signatures[signer.address]!) },
    { transaction: getBase64Decoder().decode(encoder.encode(walletSigned)) },
  ]) {
    client.request = async <T>({
      request,
      chainId: target,
      topic,
    }: Parameters<SignClient['request']>[0]) => {
      expect(target).toBe(chainId);
      expect(topic).toBe(session.topic);
      expect(request).toEqual({ method, params: { transaction: getBase64Decoder().decode(wire) } });
      return result as T;
    };
    expect((await sign())[0].signedTransaction).toEqual(encoder.encode(both));
  }
  client.request = async <T>() =>
    ({ signature: getBase58Decoder().decode(payerSigned.signatures[payer.address]!) }) as T;
  await expect(sign()).rejects.toThrow('Invalid wallet signature');
  client.request = async <T>() => {
    session.namespaces.solana.accounts = [];
    return { transaction: getBase64Decoder().decode(encoder.encode(both)) } as T;
  };
  await expect(sign()).rejects.toThrow('wallet session changed');
});
