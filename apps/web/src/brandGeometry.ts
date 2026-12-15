import copy from './tagline.txt?raw';

export const tagline = copy.trim();
export const [headline, positioning] = tagline.split(/(?<=\.)\s+/, 2);

// The four cubic segments of a blade in the original Hurricash hurricane symbol.
const start = [-9, -61] as const;
const curves = [
  [39, -64, 69, -22, 43, 14],
  [29, 34, 8, 34, -9, 16],
  [19, 22, 37, -2, 23, -24],
  [15, -38, 0, -41, -9, -61],
] as const;
export const bladePath =
  'M' + start.join(' ') + curves.map((curve) => 'C' + curve.join(' ')).join('') + 'Z';

// Evaluate either side of the original blade without flattening it to a polygon.
export function bladePoint(segment: number): readonly [number, number] {
  const i = Math.min(3, Math.floor(segment));
  const [cx, cy, dx, dy, ex, ey] = curves[i];
  const [x, y] = i === 0 ? start : curves[i - 1].slice(4);
  const t = segment - i,
    s = 1 - t;
  return [
    s ** 3 * x + 3 * s * s * t * cx + 3 * s * t * t * dx + t ** 3 * ex,
    s ** 3 * y + 3 * s * s * t * cy + 3 * s * t * t * dy + t ** 3 * ey,
  ];
}
