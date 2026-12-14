import React from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Link, Outlet, redirectDocument, ScrollRestoration, useLocation } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { MotionConfig } from 'motion/react';
import '@fontsource-variable/space-grotesk/wght.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import './style.css';
import { App, Home } from './App';
import { WalletProvider } from './wallet';
import { poolPath, relayersPath, routeToDevnet } from './pool-link';

function RouteError() {
  return (
    <main className="wrap doc-missing" role="alert">
      <h1>Hurricash could not open this page.</h1>
      <p>Reload to request a fresh copy of the application.</p>
      <button className="button primary" onClick={() => location.reload()}>
        Reload page
      </button>
    </main>
  );
}

function Site() {
  const { pathname, hash } = useLocation();
  const previousPath = React.useRef(pathname);
  React.useLayoutEffect(() => {
    if (pathname !== previousPath.current && !hash) {
      document.querySelector<HTMLElement>('main')?.focus({ preventScroll: true });
    }
    previousPath.current = pathname;
  }, [pathname, hash]);
  return (
    <WalletProvider>
      <Outlet />
      <ScrollRestoration />
    </WalletProvider>
  );
}

function TransactionRoutes() {
  const [revision, refresh] = React.useReducer((value: number) => value + 1, 0);
  return <Outlet key={revision} context={refresh} />;
}

function MissingPage() {
  return (
    <main className="wrap doc-missing" tabIndex={-1}>
      <h1>Page not found.</h1>
      <Link className="under-link" to="/">
        Return home
      </Link>
    </main>
  );
}

const base = import.meta.env.BASE_URL;
if (location.pathname === base && location.hash === '#pool') {
  history.replaceState(null, '', base + 'pool' + location.search);
}
const router = createBrowserRouter([
  {
    path: '/',
    Component: Site,
    ErrorBoundary: RouteError,
    HydrateFallback: () => (
      <div className="wrap" role="status">
        Loading Hurricash…
      </div>
    ),
    children: [
      {
        Component: App,
        children: [
          { index: true, Component: Home },
          { path: 'index.html', Component: Home },
          {
            Component: TransactionRoutes,
            children: [
              {
                path: 'pool',
                loader: ({ request }) => routeToDevnet && new URL(request.url).searchParams.get('operation') !== 'withdraw'
                  ? redirectDocument(poolPath)
                  : null,
                lazy: { Component: async () => (await import('./PoolEntry')).PoolEntry },
              },
              {
                path: 'relayers',
                loader: ({ request }) => routeToDevnet && new URL(request.url).searchParams.get('network') !== 'custom'
                  ? redirectDocument(relayersPath)
                  : null,
                lazy: { Component: async () => (await import('./Relayers')).Relayers },
              },
            ],
          },
        ],
      },
      { path: 'docs/*', lazy: { Component: async () => (await import('./Docs')).default } },
      { path: '*', Component: MissingPage },
    ],
  },
], { basename: base });
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MotionConfig reducedMotion="user">
      <RouterProvider router={router} />
    </MotionConfig>
  </React.StrictMode>,
);
