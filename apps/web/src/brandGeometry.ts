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

type Point = readonly [number, number];
export function bladeOutline(): Point[] {
  const points: Point[] = [];
  let from: Point = start;
  for (const [cx, cy, dx, dy, endX, endY] of curves) {
    for (let step = 0; step < 16; step++) {
      const t = step / 16,
        s = 1 - t;
      points.push([
        s ** 3 * from[0] + 3 * s * s * t * cx + 3 * s * t * t * dx + t ** 3 * endX,
        s ** 3 * from[1] + 3 * s * s * t * cy + 3 * s * t * t * dy + t ** 3 * endY,
      ]);
    }
    from = [endX, endY];
  }
  return points;
}
