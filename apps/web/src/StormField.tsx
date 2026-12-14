import { useEffect, useRef } from 'react';
import { bladeOutline } from './brandGeometry';

type Point3 = { x: number; y: number; z: number };
const tau = 2 * Math.PI;
const outline = bladeOutline();
const eye = Array.from(
  { length: 28 },
  (_, i) => [8 * Math.cos((i * tau) / 28), 8 * Math.sin((i * tau) / 28)] as const,
);

// Parallel sections of three twisted fins. Viewed along the vertical axis, the cap
// has precisely the two-dimensional outline and eye of the supplied symbol.
const sections = Array.from({ length: 23 }, (_, level) => {
  const t = level / 22;
  const radius = 0.21 + 0.85 * Math.pow(t, 0.76);
  const twist = (1 - t) ** 1.25 * 1.49;
  const z = -44 + t * 80;
  const curves: Point3[][] = [];
  for (let arm = 0; arm < 4; arm++) {
    const spin = ((arm % 3) * tau) / 3 + twist;
    const cos = Math.cos(spin),
      sin = Math.sin(spin);
    curves.push(
      (arm === 3 ? eye : outline).map(([x, y]) => ({
        x: (x * cos - y * sin) * radius,
        y: (x * sin + y * cos) * radius,
        z,
      })),
    );
  }
  return curves;
});

function draw(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  angle: number,
  pitch: number,
  offset: number,
) {
  const ratio = canvas.width / width;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const scale = Math.min(width / 173, height / 131);
  const yawC = Math.cos(angle),
    yawS = Math.sin(angle);
  const tiltC = Math.cos(pitch),
    tiltS = Math.sin(pitch);
  const project = (point: Point3) => {
    const x = point.x * yawC - point.y * yawS;
    const y = point.x * yawS + point.y * yawC;
    const perspective = 420 / (420 - y * tiltS - point.z * tiltC);
    return [
      width * 0.5 + x * scale * perspective,
      height * 0.545 + (y * tiltC - point.z * tiltS + offset) * scale * perspective,
    ];
  };
  sections.forEach((arms, level) => {
    const t = level / (sections.length - 1);
    const top = level === sections.length - 1;
    const shade = ctx.createLinearGradient(width * 0.2, height * 0.12, width * 0.8, height * 0.76);
    if (top) {
      shade.addColorStop(0, '#d7f499');
      shade.addColorStop(0.58, '#b8db73');
      shade.addColorStop(1, '#7f9e54');
    } else {
      shade.addColorStop(
        0,
        'rgb(' + [49 + 51 * t, 65 + 56 * t, 49 + 21 * t].map(Math.round).join(' ') + ')',
      );
      shade.addColorStop(0.54, '#26382e');
      shade.addColorStop(1, '#14221a');
    }
    ctx.lineJoin = 'round';
    ctx.fillStyle = shade;
    ctx.strokeStyle = top ? '#d9efa9' : 'rgba(170,200,137,' + (0.25 + 0.48 * t) + ')';
    ctx.lineWidth = top ? 0.8 : 0.65;
    for (const curve of arms) {
      ctx.beginPath();
      curve.forEach((point, i) => {
        const [x, y] = project(point);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  });
}

export function StormField() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const frame = canvas?.parentElement;
    if (!canvas || !frame) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let width = 0,
      height = 0,
      raf = 0,
      time = 0,
      last = 0,
      inView = true;
    let pointerX = 0,
      pointerY = 0,
      x = 0,
      y = 0;
    const paint = () =>
      draw(
        canvas,
        ctx,
        width,
        height,
        -0.48 + time * 0.00016 + x * 0.2,
        0.91 + y * 0.11,
        Math.sin(time * 0.00055) * 1.35,
      );
    const tick = (now: number) => {
      raf = 0;
      if (!inView || document.hidden || !width || !height) return;
      if (!last || now - last >= 1000 / 30 - 1) {
        const delta = last ? Math.min(now - last, 80) : 0;
        last = now;
        time += delta;
        x += (pointerX - x) * 0.1;
        y += (pointerY - y) * 0.1;
        paint();
      }
      if (!motion.matches) raf = requestAnimationFrame(tick);
    };
    const sync = () => {
      cancelAnimationFrame(raf);
      last = 0;
      if (motion.matches) {
        time = 0;
        x = 0;
        y = 0;
      }
      raf = requestAnimationFrame(tick);
    };
    const resize = () => {
      width = frame.clientWidth;
      height = frame.clientHeight;
      if (!width || !height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      paint();
      canvas.dataset.ready = 'true';
      sync();
    };
    const point = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || motion.matches) return;
      const box = frame.getBoundingClientRect();
      pointerX = ((e.clientX - box.left) / box.width) * 2 - 1;
      pointerY = ((e.clientY - box.top) / box.height) * 2 - 1;
    };
    const leave = () => {
      pointerX = 0;
      pointerY = 0;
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
    document.addEventListener('visibilitychange', sync);
    motion.addEventListener('change', sync);
    resize();
    return () => {
      cancelAnimationFrame(raf);
      size.disconnect();
      observer.disconnect();
      frame.removeEventListener('pointermove', point);
      frame.removeEventListener('pointerleave', leave);
      document.removeEventListener('visibilitychange', sync);
      motion.removeEventListener('change', sync);
    };
  }, []);
  return (
    <figure className="field" aria-hidden="true">
      <div className="field-inner">
        <div className="cross cross-nw" />
        <div className="cross cross-ne" />
        <div className="cross cross-sw" />
        <div className="cross cross-se" />
        <div className="field-axes" aria-hidden="true" />
        <img src="/brand/contours.svg" alt="" className="field-art" width="655" height="510" />
        <img
          src="/brand/symbol-display.svg"
          alt=""
          className="field-fallback"
          width="200"
          height="200"
        />
        <canvas ref={ref} className="storm-sculpture" aria-hidden="true" />
      </div>
    </figure>
  );
}
