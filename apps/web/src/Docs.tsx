import { poolPath, routeToDevnet } from './pool-link';
import { useEffect, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSlug from 'rehype-slug';
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen } from 'lucide-react';
import { Brand } from './App';
import deploymentCostsUrl from '../../../content/verification/results/deployment-costs.json?url&no-inline';
import './docs.css';

const pages = [
  ['', 'Getting started', 'START'],
  ['note', 'Deposits and withdrawals', 'NOTES'],
  ['withdrawals', 'Withdrawal paths', 'WITHDRAWALS'],
  ['settlement', 'Staged withdrawals', 'STAGED'],
  ['relayers', 'Run a relayer', 'RELAYERS'],
  ['local', 'Run the local stack', 'LOCAL'],
  ['protocol', 'Protocol and wire format', 'PROTOCOL'],
  ['api', 'SDK and API', 'API'],
  ['rpc', 'RPC providers and rotation', 'RPC'],
  ['benchmark', 'Tests and benchmarks', 'BENCHMARK'],
  ['plan', 'Implementation plan', 'BUILD'],
  ['status', 'Stack status', 'STATUS'],
  ['checklist', 'Delivery checklist', 'TODO'],
] as const;
const source = import.meta.glob<string>('../../../content/docs/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const settlementEvidence = import.meta.glob<string>(
  '../../../content/verification/results/{staged-*,ood-checkpoint,pcs-checkpoint,air-checkpoint,fri-checkpoint,sponsored-http,public-devnet-release,public-rpc-endpoints,public-rpc-round-robin}.json',
  { query: '?url&no-inline', import: 'default', eager: true },
);
const url = (slug: string) => (slug ? '/docs/' + slug : '/docs');
const docLink = (href?: string) => {
  if (!href) return undefined;
  if (href === '../apps/web/public/research/report.json') return '/research/report.json';
  if (href === '../verification/results/release.json') return '/research/release.json';
  if (href === '../verification/results/deployment-costs.json') return deploymentCostsUrl;
  const evidence = href.startsWith('../verification/results/')
    ? settlementEvidence['../../../content/' + href.slice(3)]
    : undefined;
  if (evidence) return evidence;
  if (href === 'http://127.0.0.1:5173/pool') return '/pool';
  const local = /^(?:\.\/)?([A-Z]+)\.md(#.*)?$/.exec(href);
  const target = local && pages.find((p) => p[2] === local[1]);
  return target ? url(target[0]) + (local![2] ?? '') : href;
};
function ArticleLink({ href, children }: { href?: string; children?: ReactNode }) {
  const target = docLink(href);
  if (target) {
    const url = new URL(target, location.href);
    if (
      !target.startsWith('#') &&
      (url.origin === location.origin || url.origin === 'https://hurri.cash') &&
      /^\/(?:$|pool\/?$|relayers\/?$|docs(?:\/|$))/.test(url.pathname)
    )
      return <Link to={url.pathname + url.search + url.hash}>{children}</Link>;
  }
  return <a href={target}>{children}</a>;
}
export default function Docs() {
  const slug = (useParams()['*'] ?? '').replace(/\/$/, '');
  const navigate = useNavigate();
  const index = pages.findIndex((p) => p[0] === slug),
    item = pages[index];
  useEffect(() => {
    document.title = (item?.[1] ?? 'Page not found') + ' · Hurricash Docs';
  }, [item]);
  if (!item)
    return (
      <main className="wrap doc-missing" tabIndex={-1}>
        <h1>Page not found.</h1>
        <Link className="under-link" to="/docs">
          Back to documentation <ArrowRight size={16} />
        </Link>
      </main>
    );
  return (
    <div>
      <a className="skip" href="#article">
        Skip to article
      </a>
      <header className="top">
        <div className="wrap mast">
          <div className="doc-brand">
            <Brand href="/" />
            <span>Documentation</span>
          </div>
          <Link className="back-lab" to={poolPath} reloadDocument={routeToDevnet}>
            Open pools <ArrowUpRight size={15} />
          </Link>
        </div>
      </header>
      <div className="wrap doc-layout">
        <aside className="doc-aside">
          <div className="kicker">
            <BookOpen size={14} />
            Hurricash guides
          </div>
          <nav aria-label="Documentation">
            {pages.map(([s, t]) => (
              <Link to={url(s)} aria-current={s === slug ? 'page' : undefined} key={s}>
                {t}
              </Link>
            ))}
          </nav>
          <div className="doc-select">
            <label htmlFor="doc-page">Page</label>
            <select id="doc-page" value={slug} onChange={(e) => void navigate(url(e.target.value))}>
              {pages.map(([s, t]) => (
                <option key={s} value={s}>
                  {t}
                </option>
              ))}
            </select>
          </div>
        </aside>
        <main id="article" className="doc-prose" tabIndex={-1}>
          <article>
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              rehypePlugins={[rehypeSlug]}
              components={{
                a: ArticleLink,
                pre: ({ children }) => <pre tabIndex={0}>{children}</pre>,
                table: ({ children }) => (
                  <div className="doc-table" tabIndex={0}>
                    <table>{children}</table>
                  </div>
                ),
              }}
            >
              {source['../../../content/docs/' + item[2] + '.md']}
            </ReactMarkdown>
          </article>
          <nav className="doc-turn" aria-label="Previous and next pages">
            {index > 0 && (
              <Link to={url(pages[index - 1][0])}>
                <ArrowLeft size={15} />
                {pages[index - 1][1]}
              </Link>
            )}
            {index + 1 < pages.length && (
              <Link to={url(pages[index + 1][0])}>
                {pages[index + 1][1]}
                <ArrowRight size={15} />
              </Link>
            )}
          </nav>
        </main>
      </div>
    </div>
  );
}
