import { classicDevnetGenesis, classicMainnetGenesis, parseClassicPin } from '@hurricash/classic/chain';
import { deploymentGenesis } from './connection';

export const mainnet = deploymentGenesis === classicMainnetGenesis;
const publicNetwork = mainnet || deploymentGenesis === classicDevnetGenesis;
export const release = (() => {
  const raw = import.meta.env.VITE_HC_CLASSIC_RELEASE;
  if (!raw) return null;
  const localQualification =
    import.meta.env.VITE_HC_QUALIFY_WITHDRAWALS === '1' &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
  if (!publicNetwork && !localQualification) return null;
  try {
    const pin = parseClassicPin(JSON.parse(raw));
    if (pin.genesis !== deploymentGenesis) return null;
    return pin;
  } catch {
    return null;
  }
})();

