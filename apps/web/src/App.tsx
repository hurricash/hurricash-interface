import { useCallback, useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import { poolPath, relayersPath } from './pool-link';
import { BrandIntro } from './BrandIntro';
import { StormField } from './StormField';
import { headline, positioning } from './brandGeometry';
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Check,
  FileKey2,
  FileCheck2,
  Fingerprint,
  Layers3,
  Menu,
  X,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
export function Brand({ href = '/' }: { href?: string }) {
  return (
    <Link className="brand" to={href} aria-label="Hurricash home">
      <img src="/brand/symbol-display.svg" alt="" width="34" height="34" />
      <span>hurricash.</span>
    </Link>
  );
}

const navigation = [
  ['SOL pools', poolPath],
  ['How it works', '/#how-it-works'],
  ['Relayers', relayersPath],
  ['Documentation', '/docs'],
];

export function XProfileLink() {
  return (
    <a
      className="x-profile"
      href="https://x.com/hurridotcash"
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Hurricash on X, @hurridotcash (opens in a new tab)"
      title="@hurridotcash on X"
    >
      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
        <path d="M18.9 2H22l-7.6 8.7L23.3 22h-7L10.8 15 4.6 22H1.5l7.8-8.9L.8 2H8l5 6.5L18.9 2Zm-1.1 18h1.9L7 3.9H5z" />
      </svg>
    </a>
  );
}

export function Header() {
  const [open, setOpen] = useState(false);
  return (
    <header className="top">
      <div className="wrap mast">
        <Brand />
        <nav className="desktop-nav" aria-label="Main navigation">
          {navigation.map(([label, url]) => (
            <Link key={url} to={url}>
              {label}
            </Link>
          ))}
        </nav>
        <XProfileLink />
        <button
          className="menu icon-button"
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
          aria-controls="mobile-nav"
          onClick={() => setOpen(!open)}
        >
          {open ? <X size={20} /> : <Menu size={20} />}
        </button>
        {open && (
          <nav
            id="mobile-nav"
            className="mobile-nav"
            aria-label="Mobile navigation"
            onKeyDown={(e) => {
              if (e.key === 'Escape') setOpen(false);
            }}
          >
            {navigation.map(([label, url]) => (
              <Link key={url} to={url} onClick={() => setOpen(false)}>
                {label}
                <ArrowDownRight size={16} />
              </Link>
            ))}
          </nav>
        )}
      </div>
    </header>
  );
}

function Hero({ revealed }: { revealed: boolean }) {
  return (
    <section className="hero">
      <div className="wrap hero-grid">
        <div className="hero-copy">
          <h1>
            {headline.split(' ')[0]}
            <br />
            <em>{headline.split(' ').slice(1).join(' ')}</em>
          </h1>
          <p>{positioning}</p>
          <div className="hero-actions">
            <Link className="button primary" to={poolPath}>
              Open pools <ArrowRight size={19} />
            </Link>
            <a className="text-link" href="#how-it-works">
              How it works <ArrowDownRight size={15} />
            </a>
          </div>
        </div>
        <StormField revealed={revealed} />
      </div>
    </section>
  );
}

const steps = [
  {
    icon: Layers3,
    title: 'Choose a pool',
    body: 'Choose 0.1, 1, 10, 25, 50 or 100 SOL. Each note in the pool represents the same amount.',
  },
  {
    icon: Fingerprint,
    title: 'Save your note',
    body: 'Download the text file before signing. Anyone with a copy of a funded note can withdraw its SOL.',
  },
  {
    icon: Check,
    title: 'Prove ownership',
    body: 'Your note and a path through the commitment tree let you prove ownership for a chosen recipient.',
  },
];

function HowItWorks() {
  const reduced = useReducedMotion();
  return (
    <section id="how-it-works" className="process">
      <div className="wrap">
        <div className="kicker">
          <span className="dash" />
          Protocol
        </div>
        <h2>
          How it works<span>.</span>
        </h2>
        <motion.div
          className="steps"
          initial={reduced ? false : 'hidden'}
          whileInView="shown"
          viewport={{ once: true, amount: 0.12 }}
          variants={{ hidden: {}, shown: { transition: { staggerChildren: 0.1 } } }}
        >
          {steps.map(({ icon: Icon, title, body }) => (
            <motion.article key={title} variants={{ hidden: { y: 15 }, shown: { y: 0 } }}>
              <div className="step-head">
                <Icon size={24} strokeWidth={1.4} />
                <span className="step-line" />
              </div>
              <h3>{title}</h3>
              <p>{body}</p>
            </motion.article>
          ))}
        </motion.div>
      </div>
    </section>
  );
}

function NoteFiles() {
  return (
    <section id="note-files" className="note-files">
      <div className="wrap split">
        <div>
          <h2>
            Your deposit records<span>.</span>
          </h2>
          <Link className="under-link" to="/docs/protocol">
            How withdrawals work <ArrowUpRight size={14} />
          </Link>
        </div>
        <div className="file-list">
          <Link className="file-row" to="/docs/note">
            <FileKey2 aria-hidden="true" />
            <div>
              <h3>
                Private note <code>.txt</code>
              </h3>
              <p>
                Keep the original file private. Open it in Withdraw to read the pool amount on this device.
              </p>
            </div>
            <ArrowUpRight size={16} />
          </Link>
          <Link className="file-row" to="/docs/withdrawals">
            <FileCheck2 aria-hidden="true" />
            <div>
              <h3>
                Public receipt
              </h3>
              <p>
                Check the transaction signature on Solana. A receipt cannot replace your withdrawal note.
              </p>
            </div>
            <ArrowUpRight size={16} />
          </Link>
        </div>
      </div>
    </section>
  );
}

export function Home() {
  const [revealed, setRevealed] = useState(false);
  const reveal = useCallback(() => setRevealed(true), []);
  return (
    <>
      <BrandIntro onReveal={reveal} />
      <Hero revealed={revealed} />
      <HowItWorks />
      <NoteFiles />
    </>
  );
}

export function App() {
  const { pathname } = useLocation();
  useEffect(() => {
    const titles: Record<string, string> = {
      '/pool': 'SOL pools · Hurricash',
      '/relayers': 'Relayers · Hurricash',
    };
    document.title = titles[pathname.replace(/\/$/, '')] ?? 'Hurricash · Private transactions';
  }, [pathname]);
  return (
    <div id="top">
      <a className="skip" href="#main-content">
        Skip to content
      </a>
      <Header key={pathname} />
      <main id="main-content" tabIndex={-1}>
        <Outlet />
      </main>
      <footer>
        <div className="wrap footer-inner">
          <div>
            <Brand />
            <p>A force of nature. A new era of privacy.</p>
          </div>
          <div className="footer-links">
            <a href="#top">
              Back to top <ArrowUp size={14} />
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
