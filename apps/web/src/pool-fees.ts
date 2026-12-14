import { classicMainnetGenesis } from '@hurricash/classic/chain';

// A wallet-funded v2 deposit or self-submitted withdrawal has one signer.
export const signatureFeeLamports = 5_000n;
const mainnetWalletFeeLamports = 1_000_000n;

export function poolPriorityFeeLamports(genesis: string) {
  return genesis === classicMainnetGenesis ? mainnetWalletFeeLamports - signatureFeeLamports : 0n;
}
