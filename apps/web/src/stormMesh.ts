import { bladePoint } from './brandGeometry';

type Point = [number, number, number];
type Surface = (u: number, v: number) => Point;
const { PI, sin, cos, pow } = Math;
const turn = 2 * PI;

function spin([x, y, z]: Point, angle: number): Point {
  return [x * cos(angle) - y * sin(angle), x * sin(angle) + y * cos(angle), z];
}

// Both rails share the original tip and root. Varying the crown between them
// gives a curved highlight without changing the mark seen from above.
function crown(u: number, v: number): Point {
  // The joining control handles have unequal lengths on the two rails.
  const [x, y] = bladePoint(u < 0.645 ? u / 0.645 : 1 + (u - 0.645) / 0.355);
  const [a, b] = bladePoint(u < 0.38 ? 4 - u / 0.38 : 3 - (u - 0.38) / 0.62);
  const arch = sin(PI * u);
  const z = 24 + 5 * sin(turn * u) + arch * (3.5 * sin(PI * v) - 9 * v);
  return [x + (a - x) * v, y + (b - y) * v, z];
}

function funnel([x, y, z]: Point, t: number, angle: number): Point {
  const radius = 0.015 + 0.985 * pow(1 - t, 1.88);
  return spin([radius * x, radius * y, z * (1 - t) - 71 * t], angle + t * (4.7 + 3.3 * t));
}

export function hurricaneMesh() {
  const vertices: number[] = [],
    indices: number[] = [];
  // Each vertex stores a position, a surface normal or strand tangent,
  // texture coordinates, material number and a phase for the passing lights.
  const surface = (
    cols: number,
    rows: number,
    material: number,
    phase: number,
    sample: Surface,
  ) => {
    const base = vertices.length / 10;
    const stride = cols + 1;
    const grid: Point[] = [];
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) grid.push(sample(i / cols, j / rows));
    }
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) {
        const k = j * stride + i;
        const l = grid[i ? k - 1 : k],
          r = grid[i === cols ? k : k + 1];
        const m = k + (material === 0 ? (!i ? 1 : i === cols ? -1 : 0) : 0);
        const a = grid[j ? m - stride : m],
          b = grid[j === rows ? m : m + stride];
        const dx = r[0] - l[0],
          dy = r[1] - l[1],
          dz = r[2] - l[2];
        const ex = b[0] - a[0],
          ey = b[1] - a[1],
          ez = b[2] - a[2];
        const x = dy * ez - dz * ey,
          y = dz * ex - dx * ez,
          z = dx * ey - dy * ex;
        const [nx, ny, nz] = material === 4 ? [dx, dy, dz] : [x, y, z];
        const norm = Math.hypot(nx, ny, nz) || 1;
        vertices.push(
          ...grid[k],
          nx / norm,
          ny / norm,
          nz / norm,
          i / cols,
          j / rows,
          material,
          phase,
        );
        if (i < cols && j < rows) {
          const n = base + k;
          indices.push(n, n + 1, n + stride, n + stride, n + 1, n + stride + 1);
        }
      }
    }
  };
  for (let arm = 0; arm < 3; arm++) {
    const angle = (arm * turn) / 3;
    surface(84, 20, 0, arm, (u, v) => spin(crown(u, v), angle));
    surface(84, 76, 1, arm, (u, t) => funnel(crown(u, 0), t, angle));
    surface(84, 56, 2, arm, (u, t) => funnel(crown(u, 1), t, angle));
  }
  surface(48, 32, 3, 0, (u, v) => {
    const radius = 7.6 * sin(v * PI);
    return [radius * cos(u * turn), radius * sin(u * turn), 25 + 7.6 * cos(v * PI)];
  });
  const solidCount = indices.length;

  // The filaments use camera-facing quads to keep subpixel lines continuous.
  for (let i = 0; i < 48; i++) {
    const seed = (i * 0.618033989) % 1;
    const phase = (i * turn) / 3 + 0.13 * sin(i * 7.3);
    surface(156, 1, 4, seed, (u) => {
      const t = u * 1.18 - 0.18;
      const radius = 2 + (62 + seed * 12) * pow(1 - t / (1 + 14 * Math.max(-t, 0)), 1.93);
      const angle = phase + t * (5.9 + t * 3.1) + seed * 1.23;
      return [radius * cos(angle), radius * sin(angle), 23 - 93 * t - 8 * seed];
    });
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices), solidCount };
}
