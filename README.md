# Hurricash interface

The React single-page application for Hurricash SOL pools. It reads the denomination from a withdrawal note, supports registered relayers and self-submission, and runs the Classic prover in the browser.

## Run locally

Install Node.js 24 or later, npm and Git. Clone with submodules to fetch the [SDK](https://github.com/hurricash/hurricash-sdk) and [documentation](https://github.com/hurricash/hurricash-docs) at the revisions this interface uses.

```sh
git clone --recurse-submodules https://github.com/hurricash/hurricash-interface.git
cd hurricash-interface
npm ci --ignore-scripts
npm run dev
```

Open the loopback address printed by Vite. If you already cloned the repository, run `git submodule update --init --recursive` before installing dependencies. Repeat that command when the parent revision changes.

## Network and build

The app runs on Solana Mainnet. The SDK submodule supplies the genesis hash and both program pins in [the release file](https://github.com/hurricash/hurricash-sdk/blob/main/releases/mainnet.json). Review the pins before using a build with funds.

```sh
npm run build
npm run preview
```

Each build writes to `apps/web/dist/`. Serve the assets over HTTPS and return `index.html` for application routes such as `/pool`, `/relayers` and `/docs`.

| Setting | Purpose |
| --- | --- |
| `VITE_HC_WALLETCONNECT_PROJECT_ID` | Enable QR pairing with a public Reown project ID configured for your origin |
| `VITE_HC_RPC_URL` | Override the public RPC list with a browser-accessible endpoint |

Every `VITE_` value is visible to visitors. Keep provider credentials, signing keys and funded notes out of the build environment and repository. Wallet Standard extensions work without a Reown project ID. The CLI download link points to the public release on [hurri.cash](https://hurri.cash).

## Tests

Build the app before running the browser suite. It uses Google Chrome by default and starts local servers on ports 4174 and 4175. To use Playwright Chromium instead, run `npx playwright install chromium` and set `PLAYWRIGHT_CHROME_CHANNEL=chromium` for the test command.

```sh
npm run build
npm test
```

The suite covers SPA navigation, documentation, note handling, wallet sessions, transaction checks, relayer availability and withdrawal recovery. It uses test accounts and fixtures. It does not require a funded wallet.

## Source layout

- [Application](apps/web/src) contains the components, wallet integration and proof workers.
- [Browser tests](apps/web/tests) exercise the public routes and isolated fixtures.
- [Classic artifacts](https://github.com/hurricash/hurricash-sdk/tree/main/packages/classic/artifacts) come from the SDK submodule. The build copies the associated upstream notices and source archive.
