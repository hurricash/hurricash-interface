import { test, expect } from '@playwright/test';
import {
  generateKeyPairSigner,
  getAddressEncoder,
  getCompiledTransactionMessageDecoder,
  getCompiledTransactionMessageEncoder,
  getTransactionDecoder,
  getTransactionEncoder,
  partiallySignTransaction,
} from '@solana/kit';
import {
  classicContext,
  classicDepositInstruction,
  classicDevnetGenesis,
  classicMainnetGenesis,
  classicProgram,
  classicWithdrawInstruction,
} from '@hurricash/classic/chain';
import { poolProgram, walletTransaction } from '@hurricash/sdk/chain';
import { lighthouseProgram } from '@hurricash/classic/wallet-guards';
import { verifyMainnetWalletResult } from '../src/wallet-transaction';
import { poolPriorityFeeLamports, signatureFeeLamports } from '../src/pool-fees';

const cfg = {
  chain: 'solana:mainnet',
  poolProgram,
  genesis: classicMainnetGenesis,
  blockhash: classicMainnetGenesis,
  slot: 1,
  lastValidBlockHeight: 2,
  sponsor: null,
  privateSettlementEnabled: false,
};
const transactions = getTransactionDecoder();
const messages = getCompiledTransactionMessageDecoder();
function legacy(wire: Uint8Array) {
  const msg = messages.decode(transactions.decode(wire).messageBytes);
  if (msg.version !== 'legacy') throw Error('Expected a legacy transaction');
  return msg;
}

// Lighthouse SDK v3 encodings. The batch checks minimum lamports, System ownership
// and empty data, as in the published AssertAccountInfoMulti example.
const single = Uint8Array.of(5, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 4);
const batch = Uint8Array.of(6, 5, 3, ...single.subarray(2), 3, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0);
function guarded(m: ReturnType<typeof legacy>, data = batch, accountIndices = [0]) {
  const guard = { programAddressIndex: m.staticAccounts.length, accountIndices, data };
  return {
    ...m,
    header: { ...m.header, numReadonlyNonSignerAccounts: m.header.numReadonlyNonSignerAccounts + 1 },
    staticAccounts: [...m.staticAccounts, lighthouseProgram],
    instructions: [...m.instructions, guard],
  };
}

async function fixture(withdraw = false) {
  const signer = await generateKeyPairSigner();
  const ctx = await classicContext(cfg.genesis, '0.1');
  const recipient = (await generateKeyPairSigner()).address;
  const ix = withdraw
    ? await classicWithdrawInstruction(ctx, signer.address, {
        recipient, feeRecipient: recipient, fee: 0n, expiry: 1n,
        proof: new Uint8Array(256), root: new Uint8Array(32), nullifier: new Uint8Array(32),
      })
    : await classicDepositInstruction(ctx, signer.address, new Uint8Array(32), 0);
  const requested = walletTransaction(cfg, signer.address, [ix], poolPriorityFeeLamports(cfg.genesis));
  const original = legacy(requested);
  const message = () => structuredClone(original);
  async function sign(m: ReturnType<typeof messages.decode> = message()) {
    const bytes = getCompiledTransactionMessageEncoder().encode(m);
    const wire = new Uint8Array(65 + bytes.length);
    wire[0] = 1;
    wire.set(bytes, 65);
    const signed = await partiallySignTransaction([signer.keyPair], transactions.decode(wire));
    return Uint8Array.from(getTransactionEncoder().encode(signed));
  }
  const verify = (returned: Uint8Array) =>
    verifyMainnetWalletResult(requested, returned, signer.address);
  return { message, sign, requested, verify, signer, ix };
}

test('Mainnet v2 deposits and self-submissions cost 0.001 SOL per transaction including priority', async () => {
  expect(poolPriorityFeeLamports(classicDevnetGenesis)).toBe(0n);
  expect(poolPriorityFeeLamports('local')).toBe(0n);
  for (const withdraw of [false, true]) {
    const { message, sign, verify, signer, ix } = await fixture(withdraw);
    const budget = message().instructions.slice(0, 3).map(i => Buffer.from(i.data!));
    expect(budget.map(data => data[0])).toEqual([1, 2, 3]);
    const units = BigInt(budget[1].readUInt32LE(1));
    const price = budget[2].readBigUInt64LE(1);
    const priorityFee = (units * price + 999_999n) / 1_000_000n;
    expect(priorityFee).toBe(995_000n);
    expect(message().header.numSignerAccounts).toBe(1);
    expect(priorityFee + signatureFeeLamports).toBe(1_000_000n);
    const noFee = walletTransaction(cfg, signer.address, [ix]);
    expect(legacy(noFee).instructions).toHaveLength(3);
    await verify(await sign());
  }
});

test('the same instructions may use different table indices or a lower priority price', async () => {
  for (const withdraw of [false, true]) {
    const { message, sign, verify } = await fixture(withdraw);
    const m = message();
    const swap = (i: number) => i === 1 ? 2 : i === 2 ? 1 : i;
    const instructions = m.instructions.map(ix => ({
      ...ix, programAddressIndex: swap(ix.programAddressIndex),
      accountIndices: ix.accountIndices?.map(swap),
    }));
    [instructions[0], instructions[1]] = [instructions[1], instructions[0]];
    await verify(await sign({
      ...m, instructions, staticAccounts: m.staticAccounts.map((_, i) => m.staticAccounts[swap(i)]),
    }));
    const lower = message();
    const cheaper = lower.instructions.map((ix, i) => i === 2
      ? { ...ix, data: Uint8Array.of(3, 1, 0, 0, 0, 0, 0, 0, 0) } : ix);
    await verify(await sign({ ...lower, instructions: cheaper }));
  }
});

test('signed native SOL wallet checks survive recompilation and stay in the submitted message', async () => {
  for (const withdraw of [false, true]) {
    const { message, sign, verify } = await fixture(withdraw);
    const systemOwner = Uint8Array.of(5, 0, 2, ...new Uint8Array(32), 0);
    for (const data of [single, batch, systemOwner]) {
      const m = guarded(message(), data);
      const signed = await sign(m);
      const before = signed.slice();
      await verify(signed);
      expect(signed).toEqual(before);
      expect(legacy(signed).instructions.at(-1)!.data).toEqual(data);
    }
    const m = guarded(message());
    const [heap, limit, price, action, assertion] = m.instructions;
    const pool = { ...assertion, data: single, accountIndices: [action.accountIndices![1]] };
    const swap = (i: number) => i === 1 ? 2 : i === 2 ? 1 : i;
    await verify(await sign({
      ...m,
      staticAccounts: m.staticAccounts.map((_, i) => m.staticAccounts[swap(i)]),
      instructions: [price, heap, limit, action, assertion, pool].map(ix => ({
        ...ix, accountIndices: ix.accountIndices?.map(swap),
      })),
    }));
  }
});

test('Phantom can check entry balance and pool ownership before a deposit and the signer balance afterwards', async () => {
  const { message, sign, verify } = await fixture();
  const m = guarded(message());
  const [heap, limit, price, action, guard] = m.instructions;
  const [payer, pool, entry, page] = action.accountIndices!;
  const check = (index: number, data: Uint8Array) => ({ ...guard, accountIndices: [index], data });
  const empty = Uint8Array.of(6, 4, 1, 0, ...new Uint8Array(8), 0);
  const owner = Uint8Array.of(6, 4, 1, 2, ...getAddressEncoder().encode(classicProgram), 0);
  const balance = batch.slice();
  balance[1] = 4;
  const signed = await sign({
    ...m,
    instructions: [
      limit, price, check(entry, empty), check(pool, owner), check(page, owner), heap, action, check(payer, balance),
    ],
  });
  expect(signed.byteLength).toBe(556);
  await verify(signed);
});

test('only complete native assertions against existing payment accounts can be added', async () => {
  const { message, sign, verify } = await fixture();
  const m = message();
  const check = async (value: ReturnType<typeof legacy>) =>
    expect(verify(await sign(value))).rejects.toThrow(/Nothing was sent/);
  for (let length = 0; length < batch.length; length++)
    await check(guarded(m, batch.slice(0, length)));
  for (const [offset, value] of [[0, 0], [0, 4], [0, 9], [1, 255], [2, 0], [2, 2], [2, 128],
    [3, 8], [12, 255], [14, 2], [15, 2], [25, 7]]) {
    const data = batch.slice();
    data[offset] = value;
    await check(guarded(m, data));
  }
  await check(guarded(m, Uint8Array.of(...batch, 0)));
  for (const indices of [[], [255], [0, 1], [m.instructions[0].programAddressIndex],
    [m.instructions[3].accountIndices!.at(-1)!], [m.staticAccounts.length]])
    await check(guarded(m, single, indices));
  const g = guarded(m);
  await check({ ...g, header: m.header });
  await check({ ...g, instructions: m.instructions });
  await check({ ...g, staticAccounts: [...g.staticAccounts, (await generateKeyPairSigner()).address] });
  const unknown = (await generateKeyPairSigner()).address;
  await expect(verify(await sign({ ...g, staticAccounts: [...m.staticAccounts, unknown] })))
    .rejects.toThrow('Unexpected wallet program (' + unknown.slice(0, 6));
});

test('a valid Lighthouse check cannot authorize extra transfers, a different payment or a higher fee', async () => {
  for (const withdraw of [false, true]) {
    const { message, sign, verify } = await fixture(withdraw);
    const g = guarded(message());
    const [heap, limit, price, payment, assertion] = g.instructions;
    const transfer = {
      programAddressIndex: payment.accountIndices!.at(-1)!,
      data: Uint8Array.of(2, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0),
      accountIndices: payment.accountIndices!.slice(0, 2),
    };
    const changed = (ix: typeof payment) => {
      const data = Uint8Array.from(ix.data!);
      data[1]++;
      return { ...ix, data };
    };
    for (const instructions of [
      [...g.instructions, transfer], [...g.instructions, payment], [heap, limit, price, assertion],
      [heap, limit, price, changed(payment), assertion], [heap, limit, changed(price), payment, assertion],
    ]) await expect(verify(await sign({ ...g, instructions }))).rejects.toThrow(/Nothing was sent/);
    const target = payment.accountIndices![withdraw ? 3 : 1];
    const substitute = (await generateKeyPairSigner()).address;
    const keys = g.staticAccounts.map((key, i) => i === target ? substitute : key);
    await expect(verify(await sign({ ...g, staticAccounts: keys }))).rejects.toThrow(/payment/);
    const bad = await sign(g);
    bad[2] ^= 1;
    await expect(verify(bad)).rejects.toThrow(/signature/);
  }
});

test('signatures are bound to the connected payer and exact signed message', async () => {
  const { requested, sign, verify } = await fixture();
  const signed = await sign();
  await expect(verify(requested)).rejects.toThrow(/signature/);
  await expect(verifyMainnetWalletResult(requested, signed, (await generateKeyPairSigner()).address))
    .rejects.toThrow(/signature/);
  signed[5] ^= 1;
  await expect(verify(signed)).rejects.toThrow(/signature/);
  await expect(verify(await (await fixture()).sign())).rejects.toThrow(/signature/);
  await expect(verify(signed.slice(0, 65))).rejects.toThrow(/size/);
});

test('even correctly signed changes to fees, instructions, permissions or lifetime are rejected', async () => {
  const { message, verify, sign } = await fixture(true);
  const m = message();
  const ix = [...m.instructions];
  const last = ix[3];
  const changed = (n: number) => ix.map((item, i) => {
    if (i !== n) return item;
    const data = Uint8Array.from(item.data!);
    data[1] += 1;
    return { ...item, data };
  });
  for (const [n, reason] of [[0, /compute limit/], [1, /compute limit/], [2, /priority fee/], [3, /payment/]] as const)
    await expect(verify(await sign({ ...m, instructions: changed(n) }))).rejects.toThrow(reason);
  const swapped = [...last.accountIndices!];
  [swapped[1], swapped[3]] = [swapped[3], swapped[1]];
  for (const instructions of [
    [...ix, last], [...ix, ix[0]], ix.slice(1), [...ix.slice(0, 3), { ...last, accountIndices: swapped }],
    [...ix.slice(0, 3), { ...last, programAddressIndex: 0 }],
    [{ ...ix[0], accountIndices: [0] }, ...ix.slice(1)],
  ]) await expect(verify(await sign({ ...m, instructions }))).rejects.toThrow(/Nothing was sent/);
  const header = { ...m.header, numReadonlyNonSignerAccounts: m.header.numReadonlyNonSignerAccounts + 1 };
  await expect(verify(await sign({ ...m, header }))).rejects.toThrow(/permissions/);
  const other = (await generateKeyPairSigner()).address;
  const keys = m.staticAccounts.map((k, i) => i === last.accountIndices![3] ? other : k);
  await expect(verify(await sign({ ...m, staticAccounts: keys }))).rejects.toThrow(/payment/);
  await expect(verify(await sign({ ...m, lifetimeToken: other }))).rejects.toThrow(/blockhash/);
  await expect(verify(await sign({ ...m, version: 0, addressTableLookups: [] }))).rejects.toThrow(/format/);
});
