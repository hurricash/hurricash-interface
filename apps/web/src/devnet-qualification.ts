import type { BrowserRpc } from './connection';
import { address, type Address } from '@solana/kit';
import type { ChainConfig } from '@hurricash/sdk/chain';
import type { Directory, Quote } from '@hurricash/sdk/relayers';
import { devnetGenesis, isRegisteredQuote } from '@hurricash/sdk/devnet-admission';
export { checkSponsorship } from '@hurricash/sdk/devnet-admission';

export type PoolConfig = ChainConfig & {
  devnetDepositor?: Address;
  publicDevnetProofBytes?: number;
  devnetReleaseIssue?: string;
};

// Called only after the direct RPC returns the genesis pinned in this build.
export function qualificationConfig(cfg: ChainConfig, rpc: BrowserRpc, depositor?: string): PoolConfig {
  if (!depositor) return cfg;
  const urls = typeof rpc === 'string' ? [rpc] : rpc;
  if (
    cfg.genesis !== devnetGenesis ||
    cfg.chain !== 'solana:devnet' ||
    !cfg.directSubmission ||
    cfg.localDepositAccount ||
    !urls.length || urls.some((url) => new URL(url).protocol !== 'https:')
  )
    throw new Error('The Devnet qualification site requires a public Devnet HTTPS RPC.');
  return { ...cfg, devnetDepositor: address(depositor) };
}

export function canDeposit(cfg: PoolConfig | null, signer?: string, walletSupportsChain = false, fundedWorker = false) {
  if (!cfg || cfg.devnetReleaseIssue) return false;
  if (cfg.devnetDepositor)
    return (
      cfg.genesis === devnetGenesis &&
      cfg.chain === 'solana:devnet' &&
      cfg.directSubmission === true &&
      walletSupportsChain &&
      !!signer && (cfg.publicDevnetProofBytes ? fundedWorker : signer === cfg.devnetDepositor)
    );
  return (
    cfg.privateSettlementEnabled ||
    (!!signer && cfg.chain === 'solana:localnet' && cfg.localDepositAccount === signer)
  );
}

export function hasDevnetQuote(
  cfg: PoolConfig | null,
  directory: Directory | null,
  quote: Quote | null,
  selected: string,
) {
  if (
    !cfg?.devnetDepositor ||
    cfg.devnetReleaseIssue ||
    cfg.genesis !== devnetGenesis ||
    cfg.chain !== 'solana:devnet' ||
    cfg.directSubmission !== true ||
    directory?.genesis !== cfg.genesis ||
    quote?.genesis !== cfg.genesis ||
    !isRegisteredQuote(directory, quote, selected)
  )
    return false;
  return true;
}

