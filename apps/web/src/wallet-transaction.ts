import {
  address,
  getCompiledTransactionMessageDecoder,
  getCompiledTransactionMessageEncoder,
  getPublicKeyFromAddress,
  getTransactionDecoder,
  verifySignature,
  type ReadonlyUint8Array,
} from '@solana/kit';
import { classicProgram } from '@hurricash/classic/chain';
import { hasValidWalletGuards, lighthouseProgram } from '@hurricash/classic/wallet-guards';

const compute = 'ComputeBudget111111111111111111111111111111';
const decoder = getCompiledTransactionMessageDecoder();
const encoder = getCompiledTransactionMessageEncoder();
const transactions = getTransactionDecoder();
const same = (a: ReadonlyUint8Array, b: ReadonlyUint8Array) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

function refuse(reason: string): never {
  throw Error(reason + ' Nothing was sent. Keep your note.');
}

function inspect(bytes: ReadonlyUint8Array, allowGuards: boolean) {
  const msg = decoder.decode(bytes);
  if (msg.version !== 'legacy' || msg.header.numSignerAccounts !== 1 ||
      msg.header.numReadonlySignerAccounts !== 0 || !same(encoder.encode(msg), bytes))
    return refuse('The wallet changed the transaction format.');
  const keys = msg.staticAccounts;
  if (new Set(keys).size !== keys.length) return refuse('Duplicate transaction accounts.');
  const firstReadOnly = keys.length - msg.header.numReadonlyNonSignerAccounts;
  if (firstReadOnly < 1) return refuse('Invalid transaction permissions.');
  const writable = keys.slice(1, firstReadOnly).sort();
  const guarded = keys.includes(lighthouseProgram);
  if (guarded && (!allowGuards || !hasValidWalletGuards(msg)))
    return refuse('The wallet added an unsupported Lighthouse check.');
  const readonly = keys.slice(firstReadOnly).filter(key => key !== lighthouseProgram).sort();
  const budget = new Map<number, ReadonlyUint8Array>();
  const actions = [];
  for (const ix of msg.instructions) {
    const program = keys[ix.programAddressIndex];
    const indices = ix.accountIndices ?? [];
    const data = ix.data ?? new Uint8Array();
    if (program === lighthouseProgram) continue;
    if (program === compute) {
      const tag = data[0];
      if (indices.length || budget.has(tag) || ![1, 2, 3].includes(tag) ||
          data.length !== (tag === 3 ? 9 : 5))
        return refuse('The wallet changed the compute budget.');
      budget.set(tag, data);
    } else {
      if (!program || indices.some((i) => !keys[i]))
        return refuse('The wallet returned an invalid account index.');
      if (program !== classicProgram)
        return refuse(`Unexpected wallet program (${program.slice(0, 6)}…${program.slice(-5)}).`);
      actions.push({ accounts: indices.map((i) => keys[i]).join(','), data });
    }
  }
  if (actions.length !== 1 || budget.size !== 3)
    return refuse('The wallet added or removed an instruction.');
  const price = new DataView(Uint8Array.from(budget.get(3)!).buffer).getBigUint64(1, true);
  return {
    blockhash: msg.lifetimeToken,
    permissions: JSON.stringify([keys[0], writable, readonly]),
    action: actions[0],
    heap: budget.get(1)!,
    units: budget.get(2)!,
    price,
  };
}

// A wallet may recompile the account table or move a compute instruction. Compare resolved
// accounts and privileges so no change to the payment or increase in its fee can pass.
export async function verifyMainnetWalletResult(
  requested: Uint8Array,
  returned: Uint8Array,
  account: string,
) {
  if (requested[0] !== 1 || returned[0] !== 1 || returned.length > 1232 || returned.length < 66)
    return refuse('The wallet changed the signer list or transaction size.');
  const signer = address(account);
  const sent = transactions.decode(requested);
  const received = transactions.decode(returned);
  const signature = received.signatures[signer];
  if (!Object.hasOwn(sent.signatures, signer) || !signature ||
      !(await verifySignature(await getPublicKeyFromAddress(signer), signature, received.messageBytes)))
    return refuse('The wallet returned an invalid signature.');
  if (same(sent.messageBytes, received.messageBytes)) return;
  const a = inspect(sent.messageBytes, false);
  const b = inspect(received.messageBytes, true);
  if (a.blockhash !== b.blockhash)
    refuse('The wallet replaced the blockhash. Retry with a fresh transaction.');
  if (a.permissions !== b.permissions || a.action.accounts !== b.action.accounts ||
      !same(a.action.data, b.action.data))
    refuse('The wallet changed the payment instructions or account permissions.');
  if (!same(a.heap, b.heap) || !same(a.units, b.units))
    refuse('The wallet changed the compute limit.');
  if (b.price > a.price)
    refuse('The wallet raised the priority fee above the displayed amount.');
}
