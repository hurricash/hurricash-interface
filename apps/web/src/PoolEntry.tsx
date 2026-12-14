import { lazy, Suspense } from 'react';
import { Link, useSearchParams } from 'react-router';
import { mainnet, release } from './classic-release';
import { PoolLab } from './PoolLab';

const ClassicPool = lazy(() => import('./ClassicPool'));

export function PoolEntry() {
  const [params] = useSearchParams();
  if (!release) return mainnet ? <p className="wrap" role="status">Mainnet pools are awaiting release verification.</p> : <PoolLab />;
  if (!mainnet && params.get('version') === '1')
    return (
      <>
        <div className="wrap">
          <Link className="under-link" to="/pool">
            Open v2 pools
          </Link>
        </div>
        <PoolLab />
      </>
    );
  return (
    <Suspense
      fallback={
        <p className="wrap" role="status">
          Loading SOL pools…
        </p>
      }
    >
      <ClassicPool pin={release} />
    </Suspense>
  );
}
