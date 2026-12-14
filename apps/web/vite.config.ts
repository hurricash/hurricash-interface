import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
const release = JSON.parse(
  readFileSync(new URL('../../sdk/releases/mainnet.json', import.meta.url), 'utf8'),
);
if ((process.env.HC_NETWORK && process.env.HC_NETWORK !== 'mainnet') ||
    (process.env.VITE_HC_GENESIS && process.env.VITE_HC_GENESIS !== release.genesis))
  throw Error('A conflicting network was requested. This build requires Solana Mainnet.');

export default defineConfig({
  define: {
    __HC_GENESIS__: JSON.stringify(release.genesis),
    'import.meta.env.VITE_HC_CLASSIC_RELEASE': JSON.stringify(JSON.stringify(release)),
  },
  plugins: [
    react(),
    tailwind(),
    {
      name: 'walletconnect-notices',
      configResolved({ env }) {
        const projectId = env.VITE_HC_WALLETCONNECT_PROJECT_ID?.trim();
        if (projectId && !/^[0-9a-f]{32}$/i.test(projectId))
          throw Error('VITE_HC_WALLETCONNECT_PROJECT_ID must be the public Reown project ID.');
      },
      generateBundle() {
        const license = new URL('../LICENSE.md', import.meta.resolve('@walletconnect/sign-client'));
        const qrLicense = new URL('../../LICENSE', import.meta.resolve('qrcode.react'));
        this.emitFile({
          type: 'asset',
          fileName: 'third-party/walletconnect/NOTICE.txt',
          source: [
            'Portions © 2025 Reown, Inc. All Rights Reserved',
            readFileSync(license, 'utf8'),
            'qrcode.react',
            readFileSync(qrLicense, 'utf8'),
          ].join('\n\n'),
        });
      },
    },
  ],
  worker: { format: 'es' },
  build: { target: 'es2022' },
});
