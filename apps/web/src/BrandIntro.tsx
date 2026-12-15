import { useEffect, useState } from 'react';
import { bladePath, headline, positioning } from './brandGeometry';

const seenKey = 'hurricash-opening-v1';

export function BrandIntro({ onReveal }: { onReveal: () => void }) {
  const [visible, setVisible] = useState(() => {
    if (location.hash) return false;
    try {
      return sessionStorage.getItem(seenKey) !== 'seen';
    } catch {
      return true;
    }
  });
  useEffect(() => {
    if (!visible) {
      onReveal();
      return;
    }
    try {
      sessionStorage.setItem(seenKey, 'seen');
    } catch {
      /* Storage is optional for the opening. */
    }
    const finish = () => setVisible(false);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timeout = window.setTimeout(finish, reduced ? 950 : 3600);
    const reveal = window.setTimeout(onReveal, reduced ? 0 : 2990);
    window.addEventListener('keydown', finish);
    window.addEventListener('pointerdown', finish, { passive: true });
    window.addEventListener('wheel', finish, { passive: true });
    window.addEventListener('pagehide', finish);
    return () => {
      clearTimeout(timeout);
      clearTimeout(reveal);
      window.removeEventListener('keydown', finish);
      window.removeEventListener('pointerdown', finish);
      window.removeEventListener('wheel', finish);
      window.removeEventListener('pagehide', finish);
    };
  }, [visible, onReveal]);
  if (!visible) return null;
  return (
    <div className="brand-intro" aria-hidden="true">
      <div className="opening-contours" />
      <div className="opening-lockup">
        <svg className="opening-symbol" viewBox="-83 -83 166 166">
          {[0, 120, 240].map((turn) => (
            <g key={turn} transform={'rotate(' + turn + ')'}>
              <path className="opening-blade" d={bladePath} pathLength="1" />
            </g>
          ))}
          <circle className="opening-eye" r="8" />
        </svg>
        <div className="opening-type">
          <div className="opening-mask">
            <strong>hurricash.</strong>
          </div>
          <div className="opening-mask">
            <p>
              {headline} {positioning}
            </p>
          </div>
        </div>
      </div>
      <div className="opening-rule" />
    </div>
  );
}
