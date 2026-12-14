import { useState, type FormEvent } from 'react';
import { useOutletContext } from 'react-router';
import { customEndpoint, defaultRpcDescription, selectEndpoint } from './connection';

export function RpcConnection({ disabled }: { disabled: boolean }) {
  const refreshPage = useOutletContext<() => void>();
  const saved = customEndpoint();
  const [url, setUrl] = useState(() => typeof saved === 'string' ? saved : saved?.[0] ?? '');
  const [backups, setBackups] = useState(() => typeof saved === 'string' ? '' : saved?.slice(1).join('\n') ?? '');
  const [error, setError] = useState(''),
    [checking, setChecking] = useState(false);
  async function apply(e: FormEvent) {
    e.preventDefault();
    setError('');
    setChecking(true);
    try {
      await selectEndpoint(url, backups);
      refreshPage();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not connect to this RPC.');
    } finally {
      setChecking(false);
    }
  }
  return (
    <details className="rpc-connection">
      <summary>RPC connection</summary>
      <form className="chain-form" onSubmit={apply}>
        <fieldset disabled={disabled || checking}>
          <label>
            Solana RPC URL
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://"
              spellCheck={false}
              autoCapitalize="none"
            />
          </label>
          <label>
            Backup RPC URLs (optional)
            <textarea value={backups} onChange={(e) => setBackups(e.target.value)}
              rows={2} placeholder="One HTTPS URL per line" spellCheck={false} autoCapitalize="none" />
          </label>
          <p>{defaultRpcDescription()}</p>
          <button type="submit" className="under-link">
            {checking ? 'Checking network…' : 'Apply connection'}
          </button>
        </fieldset>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </form>
    </details>
  );
}
