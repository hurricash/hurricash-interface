import { classicDevnetGenesis, classicMainnetGenesis, type ClassicPin } from '@hurricash/classic/chain';
import { checkClassicWorker, workerUrl, identity, mayCheckWorker } from '@hurricash/classic/availability';
import type { Directory, Operator } from '@hurricash/sdk/relayers';

export { checkClassicWorker, workerUrl, checkedClassicQuote, mayCheckWorker, RelayerHealthError } from '@hurricash/classic/availability';

function firstParty(op: Operator, pin: ClassicPin) {
  try {
    const url = workerUrl(op, '/health');
    if (pin.genesis === classicMainnetGenesis)
      return location.origin === 'https://hurri.cash' && url.href === 'https://hurri.cash/mainnet-worker/health';
    return pin.genesis !== classicDevnetGenesis && location.hostname === '127.0.0.1' && url.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

export async function classicDirectory(list: Directory, pin: ClassicPin, signal: AbortSignal): Promise<Directory> {
  if (list.genesis !== pin.genesis) throw Error('The registry belongs to a different network.');
  // Third-party endpoints receive no browser request before manual selection.
  if (list.stakingMode === 'uninitialized' || pin.genesis === classicDevnetGenesis) return list;
  const operators = await Promise.all(list.operators.map(async (op) => {
    // A public record alone must never cause a request to an operator's host.
    const official = list.stakingMode === 'bootstrap' ? list.bootstrapOperator : pin.registry.authority;
    if (op.operator !== official || !firstParty(op, pin)) {
      if (list.stakingMode !== 'required') return op;
      if (mayCheckWorker(list, op)) return { ...op, eligible: false, status: 'Check on selection' };
      return op.eligible ? { ...op, eligible: false, status: 'Operating balance low' } : op;
    }
    if (op.eligible && pin.genesis !== classicMainnetGenesis) return op;
    if (!mayCheckWorker(list, op)) {
      return op.eligible ? { ...op, eligible: false, status: 'Operating balance low' } : op;
    }
    try {
      await checkClassicWorker(identity(op, pin), pin, signal, true);
      return { ...op, eligible: true, status: 'Available' };
    } catch {
      signal.throwIfAborted();
      return { ...op, eligible: false, status: 'Offline' };
    }
  }));
  return { ...list, operators };
}

