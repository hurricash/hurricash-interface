import { poolPath } from './pool-link';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSlug from 'rehype-slug';
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, Check, Copy } from 'lucide-react';
import { Brand, XProfileLink } from './App';
import './docs.css';

const pages = [
  ['', 'Getting started', 'START'],
  ['note', 'Withdrawal notes', 'NOTES'],
  ['withdrawals', 'Withdraw SOL', 'WITHDRAWALS'],
  ['relayers', 'Run a relayer', 'RELAYERS'],
  ['cli', 'Command line', 'CLI'],
  ['protocol', 'Protocol', 'PROTOCOL'],
  ['api', 'SDK and API', 'API'],
  ['rpc', 'RPC endpoints', 'RPC'],
] as const;

const source = import.meta.glob<string>('../../../content/docs/*.md', {
  query: '?raw', import: 'default', eager: true,
});

const url = (slug: string) => (slug ? '/docs/' + slug : '/docs');
const docLink = (href?: string) => {
  if (!href) return undefined;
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
function AgentPrompt({ text }: { text: string }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'manual'>('idle');
  useEffect(() => {
    if (status !== 'copied') return;
    const timer = window.setTimeout(() => setStatus('idle'), 3000);
    return () => window.clearTimeout(timer);
  }, [status]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('copied');
    } catch {
      setStatus('manual');
    }
  }
  return (
    <div className="agent-prompt">
      <p>{text}</p>
      <button type="button" className="button primary" onClick={copy}>
        {status === 'copied' ? <Check size={16} /> : <Copy size={16} />}
        Copy agent prompt
      </button>
      <span role="status">
        {status === 'copied' && 'Copied'}
        {status === 'manual' && 'Select and copy the message above.'}
      </span>
    </div>
  );
}

function DocsHeader() {
  return (
    <header className="top">
      <div className="wrap mast doc-mast">
        <div className="doc-brand">
          <Brand />
          <span>Documentation</span>
        </div>
        <Link className="back-lab" to={poolPath}>
          Open pools <ArrowUpRight size={15} />
        </Link>
        <XProfileLink />
      </div>
    </header>
  );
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
      <>
        <DocsHeader />
        <main className="wrap doc-missing" tabIndex={-1}>
          <h1>Page not found.</h1>
          <Link className="under-link" to="/docs">
            Back to documentation <ArrowRight size={16} />
          </Link>
        </main>
      </>
    );
  return (
    <div>
      <a className="skip" href="#article">
        Skip to article
      </a>
      <DocsHeader />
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
                pre: ({ node, children }) => {
                  const code = node?.children[0];
                  if (code?.type === 'element' && code.tagName === 'code') {
                    const classes = code.properties.className;
                    const content = code.children[0];
                    if (Array.isArray(classes) && classes.includes('language-agent') && content?.type === 'text')
                      return <AgentPrompt text={content.value.trim()} />;
                  }
                  return <pre tabIndex={0}>{children}</pre>;
                },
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
