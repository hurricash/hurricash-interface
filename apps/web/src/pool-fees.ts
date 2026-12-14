import { classicMainnetGenesis } from '@hurricash/classic/chain';
import { walletPriorityFeeLamports } from '@hurricash/classic/policy';

export { signatureFeeLamports } from '@hurricash/classic/policy';

export function poolPriorityFeeLamports(genesis: string) {
  return genesis === classicMainnetGenesis ? walletPriorityFeeLamports : 0n;
}
