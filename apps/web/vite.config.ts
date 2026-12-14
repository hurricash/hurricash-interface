import { defineConfig } from 'vite';
import { existsSync, readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
const network = process.env.HC_NETWORK || 'devnet';
if (network !== 'mainnet' && network !== 'devnet') throw Error('Choose mainnet or devnet with HC_NETWORK.');
const release = JSON.parse(
  readFileSync(new URL('../../sdk/releases/' + network + '.json', import.meta.url), 'utf8'),
);
const target = process.env.HC_WEB_GATEWAY || 'http://127.0.0.1:8791';
const proxy = { '/v1': { target, changeOrigin: target.startsWith('https://') } };
export default defineConfig({
  define: {
    __HC_GENESIS__: JSON.stringify(release.genesis),
    'import.meta.env.VITE_HC_CLASSIC_RELEASE': JSON.stringify(JSON.stringify(release)),
  },
  server: { proxy },
  preview: { proxy },
  plugins: [
    react(),
    tailwind(),
    {
      name: 'hurricash-public-receipts',
      generateBundle() {
        for (const name of ['public-devnet-release', 'public-rpc-endpoints', 'public-rpc-round-robin', 'public-devnet-qualification', 'public-devnet-admission', 'public-devnet-canary']) {
          const file = new URL('../../content/verification/results/' + name + '.json', import.meta.url);
          if (!existsSync(file)) continue;
          this.emitFile({ type: 'asset', fileName: 'research/' + name + '.json', source: readFileSync(file) });
        }
      },
    },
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
