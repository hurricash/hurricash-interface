import { useEffect, useRef, useState } from 'react';
import type { stormRenderer } from './stormRenderer';

export function StormField({ revealed }: { revealed: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [poster, setPoster] = useState(false);
  useEffect(() => {
    const canvas = ref.current;
    const frame = canvas?.parentElement;
    if (!canvas || !frame || !revealed) return;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let renderer: ReturnType<typeof stormRenderer>;
    let running = true,
      inView = false,
      pending = false,
      raf = 0,
      last = 0,
      time = 0;
    let x = 0,
      y = 0,
      targetX = 0,
      targetY = 0;

    const tick = (now: number) => {
      raf = 0;
      if (document.hidden || !inView || !renderer) return;
      const delta = last ? Math.min((now - last) / 1000, 0.08) : 0;
      if (!last || delta >= 1 / 60 - 0.001) {
        last = now;
        time += delta;
        const ease = 1 - Math.exp(-5 * delta);
        x += (targetX - x) * ease;
        y += (targetY - y) * ease;
        renderer.draw(time, x, y, motion.matches);
        if (!canvas.dataset.ready) canvas.dataset.ready = 'true';
      }
      if (!motion.matches) raf = requestAnimationFrame(tick);
    };
    const sync = () => {
      cancelAnimationFrame(raf);
      last = 0;
      if (motion.matches) time = x = y = targetX = targetY = 0;
      if (!inView || document.hidden || !running) return;
      if (renderer) raf = requestAnimationFrame(tick);
      else if (!pending) {
        pending = true;
        void import('./stormRenderer')
          .then(({ stormRenderer }) => {
            if (!running) return;
            const gl = canvas.getContext('webgl2', {
              alpha: true,
              antialias: true,
              powerPreference: 'low-power',
            });
            if (gl && !gl.isContextLost()) renderer = stormRenderer(gl);
            if (renderer) sync();
            else setPoster(true);
          })
          .catch(() => {
            if (running) setPoster(true);
          });
      }
    };
    const resize = () => {
      const { clientWidth: w, clientHeight: h } = frame;
      if (!w || !h) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(1200000 / (w * h)));
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      sync();
    };
    const point = (e: PointerEvent) => {
      if (motion.matches || e.pointerType === 'touch') return;
      const box = frame.getBoundingClientRect();
      targetX = ((e.clientX - box.left) / box.width) * 2 - 1;
      targetY = ((e.clientY - box.top) / box.height) * 2 - 1;
    };
    const leave = () => {
      targetX = targetY = 0;
    };
    const lost = (event: Event) => {
      event.preventDefault();
      cancelAnimationFrame(raf);
      renderer = undefined;
      delete canvas.dataset.ready;
      setPoster(true);
    };
    const restore = () => {
      pending = false;
      sync();
    };
    const size = new ResizeObserver(resize);
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      sync();
    });
    size.observe(frame);
    observer.observe(canvas);
    frame.addEventListener('pointermove', point);
    frame.addEventListener('pointerleave', leave);
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', restore);
    document.addEventListener('visibilitychange', sync);
    motion.addEventListener('change', sync);
    resize();
    return () => {
      running = false;
      cancelAnimationFrame(raf);
      size.disconnect();
      observer.disconnect();
      renderer?.dispose();
      frame.removeEventListener('pointermove', point);
      frame.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restore);
      document.removeEventListener('visibilitychange', sync);
      motion.removeEventListener('change', sync);
    };
  }, [revealed]);
  return (
    <figure className="field" aria-hidden="true">
      <div className="field-inner">
        <img
          src={poster ? '/brand/hurricane.webp' : '/brand/symbol-display.svg'}
          onError={() => setPoster(false)}
          alt=""
          className={poster ? 'field-fallback still' : 'field-fallback'}
          width="960"
          height="816"
        />
        <canvas ref={ref} className="storm-sculpture" />
      </div>
    </figure>
  );
}
