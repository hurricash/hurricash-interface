import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import { poolPath, relayersPath, routeToDevnet } from './pool-link';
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

function Header() {
  const [open, setOpen] = useState(false);
  return (
    <header className="top">
      <div className="wrap mast">
        <Brand />
        <nav className="desktop-nav" aria-label="Main navigation">
          {navigation.map(([label, url]) => (
            <Link key={url} to={url} reloadDocument={routeToDevnet && url.startsWith('/devnet/')}>
              {label}
            </Link>
          ))}
        </nav>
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
              <Link key={url} to={url} reloadDocument={routeToDevnet && url.startsWith('/devnet/')} onClick={() => setOpen(false)}>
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

function Hero() {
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
            <Link className="button primary" to={poolPath} reloadDocument={routeToDevnet}>
              Open pools <ArrowRight size={19} />
            </Link>
            <a className="text-link" href="#how-it-works">
              How it works <ArrowDownRight size={15} />
            </a>
          </div>
        </div>
        <StormField />
      </div>
    </section>
  );
}

const steps = [
  {
    icon: Layers3,
    title: 'Choose a pool',
    body: 'Every note in a pool represents the same amount of SOL. Choose from 0.01 to 100 SOL.',
  },
  {
    icon: Fingerprint,
    title: 'Save your note',
    body: 'Save the encrypted backup before signing. The program records your commitment when your wallet funds the vault.',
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
            Your note files<span>.</span>
          </h2>
          <Link className="under-link" to="/docs/protocol">
            View the file formats <ArrowUpRight size={14} />
          </Link>
        </div>
        <div className="file-list">
          <Link className="file-row" to="/docs/note">
            <FileKey2 aria-hidden="true" />
            <div>
              <h3>
                Encrypted backup <code>.json</code>
              </h3>
              <p>
                Save this file before signing a deposit. Your password opens the note on another
                device.
              </p>
            </div>
            <ArrowUpRight size={16} />
          </Link>
          <Link className="file-row" to="/docs/api">
            <FileCheck2 aria-hidden="true" />
            <div>
              <h3>
                Withdrawal proof <code>.bin</code>
              </h3>
              <p>
                Download the public proof after verification. The gateway can check it without your
                backup or password.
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
  return (
    <>
      <BrandIntro />
      <Hero />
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
