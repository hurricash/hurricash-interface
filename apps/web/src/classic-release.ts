import { classicMainnetGenesis, parseClassicPin } from '@hurricash/classic/chain';
import { deploymentGenesis } from './connection';

export const release = parseClassicPin(JSON.parse(import.meta.env.VITE_HC_CLASSIC_RELEASE));
if (release.genesis !== deploymentGenesis || release.genesis !== classicMainnetGenesis)
  throw Error('The release and Mainnet genesis do not match.');
