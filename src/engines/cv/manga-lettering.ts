// Clean-boundary manga lettering: pure pixel math core + thin DOM/Canvas helpers.
import type { BubbleKind, NormRect } from '../../core/types';

export interface MangaAnalysis {
  mask: Uint8Array;
  interior: Uint8Array;
  safe: Uint8Array;
  rects: NormRect[];
  bounds: NormRect;
  rgb: [number, number, number];
}

export interface ExpansionSpan {
  l: number;
  r: number;
}

export interface ExpansionOption {
  span: ExpansionSpan[];
  outer: Uint8Array;
  rects: NormRect[];
  bounds: NormRect;
  stroke: number;
  rgb: [number, number, number];
}

export interface MangaLobe {
  pixels: Uint8Array;
  bounds: NormRect;
  letters: NormRect;
  ink: number;
  capacity: number;
  center: [number, number];
  rects: NormRect[];
}

export interface ClosedMangaBubble extends NormRect {
  letters: NormRect;
  outline: NormRect;
  lineBoxes: NormRect[];
  closed: boolean;
  mangaNote: boolean;
  capacity: number;
  vertical: boolean;
  source: string;
  split: boolean;
  linkGroup: string | null;
}

export interface LocalCleanResult {
  replacement: Uint8ClampedArray;
  ink: NormRect;
  rects: NormRect[];
  selected: number;
  mask: Uint8Array;
}

export interface TextSplitOption {
  texts: [string, string];
  penalty: number;
}

export interface MangaSamplePart {
  source?: NormRect | null;
  letters?: NormRect | null;
  hint?: { closed?: boolean; outline?: NormRect | null } | null;
}

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

const overlap = (a: NormRect, b: NormRect): number =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

export const isJapanese = (v: { source?: string; kind?: BubbleKind } | null | undefined): boolean =>
  /[\u3040-\u30ff\u3400-\u9fff\uff66-\uff9f]/u.test(String(v?.source ?? '')) &&
  v?.kind !== 'sfx' &&
  v?.kind !== 'sign';

export function analyze(
  data: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
  core: NormRect,
  threshold = 168,
  compound = false,
): MangaAnalysis | null {
  if (w < 16 || h < 16 || data.length !== w * h * 4) return null;
  const n = w * h;
  const light = new Uint8Array(n);
  const labels = new Int32Array(n);
  const queue = new Int32Array(n);

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const r = data[p] ?? 0;
    const g = data[p + 1] ?? 0;
    const b = data[p + 2] ?? 0;
    const a = data[p + 3] ?? 0;
    const lo = Math.min(r, g, b);
    const hi = Math.max(r, g, b);
    light[i] = lo >= threshold && hi - lo <= 30 && a > 245 ? 1 : 0;
  }

  const x0 = clamp(Math.floor(core.x), 0, w - 1);
  const y0 = clamp(Math.floor(core.y), 0, h - 1);
  const x1 = clamp(Math.ceil(core.x + core.w), x0 + 1, w);
  const y1 = clamp(Math.ceil(core.y + core.h), y0 + 1, h);

  interface Component {
    id: number;
    tail: number;
    hit: number;
    loX: number;
    loY: number;
    bw: number;
    bh: number;
    rgb: [number, number, number];
  }
  const found: Component[] = [];
  let serial = 0;

  const visit = (start: number): void => {
    let head = 0;
    let tail = 1;
    let border = false;
    let loX = w;
    let loY = h;
    let hiX = 0;
    let hiY = 0;
    let hit = 0;
    let sr = 0;
    let sg = 0;
    let sb = 0;
    const id = ++serial;
    queue[0] = start;
    labels[start] = id;
    const push = (i: number): void => {
      if (light[i] && !labels[i]) {
        labels[i] = id;
        queue[tail++] = i;
      }
    };
    while (head < tail) {
      const i = queue[head++]!;
      const x = i % w;
      const y = (i / w) | 0;
      const p = i * 4;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border = true;
      if (x < loX) loX = x;
      if (x > hiX) hiX = x;
      if (y < loY) loY = y;
      if (y > hiY) hiY = y;
      if (x >= x0 && x < x1 && y >= y0 && y < y1) hit++;
      sr += data[p] ?? 0;
      sg += data[p + 1] ?? 0;
      sb += data[p + 2] ?? 0;
      if (x > 0) push(i - 1);
      if (x < w - 1) push(i + 1);
      if (y > 0) push(i - w);
      if (y < h - 1) push(i + w);
    }
    const bw = hiX - loX + 1;
    const bh = hiY - loY + 1;
    const coreArea = (x1 - x0) * (y1 - y0);
    if (!border && bw >= 12 && bh >= 12 && tail >= Math.max(80, coreArea * 0.18) && hit >= coreArea * 0.14 && tail / (bw * bh) > 0.4 && bw * bh < n * 0.85) {
      found.push({
        id,
        tail,
        hit,
        loX,
        loY,
        bw,
        bh,
        rgb: [Math.round(sr / tail), Math.round(sg / tail), Math.round(sb / tail)],
      });
    }
  };

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y * w + x;
      if (light[i] && !labels[i]) visit(i);
    }
  }
  found.sort((a, b) => b.hit - a.hit || b.tail - a.tail);

  for (const c of found.slice(0, 3)) {
    const exterior = new Uint8Array(n);
    let head = 0;
    let tail = 0;
    const push = (i: number): void => {
      if (!exterior[i] && labels[i] !== c.id) {
        exterior[i] = 1;
        queue[tail++] = i;
      }
    };
    for (let x = 0; x < w; x++) {
      push(x);
      push((h - 1) * w + x);
    }
    for (let y = 0; y < h; y++) {
      push(y * w);
      push(y * w + w - 1);
    }
    while (head < tail) {
      const i = queue[head++]!;
      const x = i % w;
      const y = (i / w) | 0;
      if (x > 0) push(i - 1);
      if (x < w - 1) push(i + 1);
      if (y > 0) push(i - w);
      if (y < h - 1) push(i + w);
    }

    const interior = new Uint8Array(n);
    let total = 0;
    let covered = 0;
    let ink = 0;
    for (let y = c.loY; y < c.loY + c.bh; y++) {
      for (let x = c.loX; x < c.loX + c.bw; x++) {
        const i = y * w + x;
        if (exterior[i]) continue;
        interior[i] = 1;
        total++;
        if (x >= x0 && x < x1 && y >= y0 && y < y1) {
          covered++;
          if (!light[i]) ink++;
        }
      }
    }
    const coreArea = (x1 - x0) * (y1 - y0);
    const center = clamp(Math.floor(core.x + core.w / 2), 0, w - 1) + clamp(Math.floor(core.y + core.h / 2), 0, h - 1) * w;
    if ((!compound && !interior[center]) || covered / coreArea < (compound ? 0.34 : 0.63) || ink < Math.max(4, coreArea * (compound ? 0.004 : 0.012)) || c.tail / total < 0.49) {
      continue;
    }

    const mask = new Uint8Array(n);
    const safe = new Uint8Array(n);
    const erode = (src: Uint8Array, out: Uint8Array, pad: number): void => {
      for (let y = pad; y < h - pad; y++) {
        for (let x = pad; x < w - pad; x++) {
          const i = y * w + x;
          if (!src[i]) continue;
          let ok = true;
          for (let dy = -pad; dy <= pad && ok; dy++) {
            for (let dx = -pad; dx <= pad; dx++) {
              if (!src[i + dy * w + dx]) {
                ok = false;
                break;
              }
            }
          }
          if (ok) out[i] = 1;
        }
      }
    };
    erode(interior, mask, 1);
    erode(mask, safe, Math.max(1, Math.min(5, Math.round(Math.min(c.bw, c.bh) * 0.035))));

    let missed = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = y * w + x;
        if (interior[i] && !light[i] && !mask[i]) missed++;
      }
    }
    if (missed > Math.max(2, ink * 0.035)) continue;

    const stride = w + 1;
    const integral = new Uint32Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++) {
        row += safe[y * w + x]!;
        integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1]! + row;
      }
    }
    const rects: NormRect[] = [];
    const cx = c.loX + c.bw / 2;
    const cy = c.loY + c.bh / 2;
    for (const sy of [0.88, 0.78, 0.68, 0.58, 0.48, 0.38, 0.28]) {
      for (const sx of [0.94, 0.84, 0.74, 0.64, 0.54, 0.44, 0.34]) {
        const rw = Math.floor(c.bw * sx);
        const rh = Math.floor(c.bh * sy);
        if (rw < 10 || rh < 8) continue;
        const x = Math.round(cx - rw / 2);
        const y = Math.round(cy - rh / 2);
        if (x < 0 || y < 0 || x + rw > w || y + rh > h) continue;
        const a =
          integral[(y + rh) * stride + x + rw]! -
          integral[y * stride + x + rw]! -
          integral[(y + rh) * stride + x]! +
          integral[y * stride + x]!;
        if (a === rw * rh) rects.push({ x, y, w: rw, h: rh });
      }
    }
    if (!rects.length && !compound) continue;
    return { mask, interior, safe, rects, bounds: { x: c.loX, y: c.loY, w: c.bw, h: c.bh }, rgb: c.rgb };
  }
  return null;
}

export function expansionOptions(
  data: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
  found: Pick<MangaAnalysis, 'bounds' | 'interior' | 'rgb'>,
  blocked: NormRect[] = [],
  comfort = false,
): ExpansionOption[] {
  const B = found.bounds;
  const { interior, rgb } = found;
  if (!interior || !B || B.w < 14 || B.h < 16) return [];

  const rows: ExpansionSpan[] = [];
  let maxSpan = 0;
  for (let y = B.y; y < B.y + B.h; y++) {
    let l = w;
    let r = -1;
    let count = 0;
    for (let x = B.x; x < B.x + B.w; x++) {
      if (interior[y * w + x]) {
        if (x < l) l = x;
        if (x > r) r = x;
        count++;
      }
    }
    if (r < l || count < (r - l + 1) * 0.92) return [];
    rows.push({ l, r });
    if (r - l + 1 > maxSpan) maxSpan = r - l + 1;
  }

  const dark = (i: number): boolean => Math.min(data[i * 4] ?? 255, data[i * 4 + 1] ?? 255, data[i * 4 + 2] ?? 255) < 115;
  const runs: number[] = [];
  for (let k = Math.floor(rows.length * 0.2); k < rows.length * 0.8; k += Math.max(1, Math.floor(rows.length / 20))) {
    const row = rows[k]!;
    const y = B.y + k;
    for (const [x, dir] of [
      [row.l, -1],
      [row.r, 1],
    ] as const) {
      let n = 0;
      while (n < 6 && x + dir * (n + 1) >= 0 && x + dir * (n + 1) < w && dark(y * w + x + dir * (n + 1))) n++;
      if (n > 0 && n < 6) runs.push(n);
    }
  }
  if (!runs.length) return [];
  runs.sort((a, b) => a - b);
  const stroke = Math.max(2, Math.min(6, runs[Math.floor(runs.length * 0.85)]! + 1));

  const oldOuter = new Uint8Array(w * h);
  const markOuter = (span: ExpansionSpan[], out: Uint8Array, radius = stroke): void => {
    for (let k = 0; k < span.length; k++) {
      const row = span[k]!;
      const y = B.y + k;
      for (let dy = -radius; dy <= radius; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        const dx = Math.floor(Math.sqrt(radius * radius - dy * dy));
        const a = Math.max(0, row.l - dx);
        const b = Math.min(w - 1, row.r + dx);
        out.fill(1, yy * w + a, yy * w + b + 1);
      }
    }
  };
  markOuter(rows, oldOuter, stroke + 2);

  const result: ExpansionOption[] = [];
  const growths = comfort ? [0.22, 0.42, 0.65, 0.9, 1.1] : [0.22, 0.42, 0.65, 0.85];
  const splits: ReadonlyArray<readonly [number, number]> = [
    [0.5, 0.5],
    [1, 0],
    [0, 1],
  ];

  for (const growth of growths) {
    for (const [left, right] of splits) {
      const span = rows.map(({ l, r }) => {
        const t = (r - l + 1) / maxSpan;
        const g = B.w * growth * Math.pow(t, 1.8);
        return { l: l - Math.round(g * left), r: r + Math.round(g * right) };
      });
      const l = Math.min(...span.map((q) => q.l)) - stroke;
      const r = Math.max(...span.map((q) => q.r)) + stroke;
      const box: NormRect = { x: l, y: B.y - stroke, w: r - l + 1, h: B.h + 2 * stroke };
      if (
        l < 1 ||
        r >= w - 1 ||
        box.y < 1 ||
        box.y + box.h >= h - 1 ||
        box.w > B.w * (comfort ? 2.3 : 2.0) + stroke * 2 ||
        blocked.some((b) => overlap(box, b) > 0)
      ) {
        continue;
      }
      const outer = new Uint8Array(w * h);
      markOuter(span, outer);
      let added = 0;
      let ink = 0;
      let unsafe = false;
      for (let y = box.y; y < box.y + box.h && !unsafe; y++) {
        let streak = 0;
        for (let x = box.x; x < box.x + box.w; x++) {
          const i = y * w + x;
          if (!outer[i] || oldOuter[i]) {
            streak = 0;
            continue;
          }
          added++;
          const p = i * 4;
          const min = Math.min(data[p] ?? 0, data[p + 1] ?? 0, data[p + 2] ?? 0);
          const max = Math.max(data[p] ?? 0, data[p + 1] ?? 0, data[p + 2] ?? 0);
          if (min < 125) {
            ink++;
            if (++streak >= 4) {
              unsafe = true;
              break;
            }
          } else {
            streak = 0;
          }
          if ((data[p + 3] ?? 0) < 245 || max - min > 34) {
            unsafe = true;
            break;
          }
        }
      }
      if (unsafe || added < 8 || ink > Math.max(3, added * 0.008)) continue;
      for (let x = box.x; x < box.x + box.w && !unsafe; x++) {
        let streak = 0;
        for (let y = box.y; y < box.y + box.h; y++) {
          const i = y * w + x;
          if (outer[i] && !oldOuter[i] && dark(i)) {
            if (++streak >= 4) {
              unsafe = true;
              break;
            }
          } else {
            streak = 0;
          }
        }
      }
      if (unsafe) continue;

      const rects: NormRect[] = [];
      const margin = Math.max(3, Math.round(B.w * 0.035));
      for (const sy of [0.86, 0.76, 0.66, 0.56, 0.46, 0.36]) {
        const rh = Math.floor(B.h * sy);
        const top = Math.round((B.h - rh) / 2);
        if (rh < 10) continue;
        let a = -Infinity;
        let b = Infinity;
        for (let k = Math.max(0, top - margin); k < Math.min(span.length, top + rh + margin); k++) {
          const q = span[k]!;
          if (q.l > a) a = q.l;
          if (q.r < b) b = q.r;
        }
        a += margin;
        b -= margin;
        if (b - a < 12) continue;
        rects.push({ x: a, y: B.y + top, w: b - a + 1, h: rh });
      }
      if (!rects.length) continue;
      result.push({ span, outer, rects, bounds: box, stroke, rgb });
    }
  }
  return result;
}

export function splitLobes(
  data: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
  found: Pick<MangaAnalysis, 'bounds' | 'interior' | 'mask' | 'safe'>,
): [MangaLobe, MangaLobe] | null {
  const B = found.bounds;
  const { interior, mask, safe } = found;
  if (B.w < 20 || B.h < 26) return null;
  const n = w * h;
  const pts: number[] = [];
  let sx = 0;
  let sy = 0;
  for (let y = B.y; y < B.y + B.h; y++) {
    for (let x = B.x; x < B.x + B.w; x++) {
      const i = y * w + x;
      if (interior[i]) {
        pts.push(i);
        sx += x;
        sy += y;
      }
    }
  }
  if (pts.length < 250) return null;

  const cx = sx / pts.length;
  const cy = sy / pts.length;
  let xx = 0;
  let xy = 0;
  let yy = 0;
  for (const i of pts) {
    const x = (i % w) - cx;
    const y = ((i / w) | 0) - cy;
    xx += x * x;
    xy += x * y;
    yy += y * y;
  }
  const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
  const axes: Array<[number, number]> = [
    [0, 1],
    [1, 0],
    [Math.cos(angle), Math.sin(angle)],
    [0.7071, 0.7071],
    [-0.7071, 0.7071],
    [0.85, 0.5268],
    [-0.85, 0.5268],
    [0.5268, 0.85],
    [-0.5268, 0.85],
  ];

  const options: Array<{ dx: number; dy: number; at: number; score: number }> = [];
  for (const axis of axes) {
    let dx = axis[0];
    let dy = axis[1];
    if (dy < -0.01 || (Math.abs(dy) < 0.01 && dx < 0)) {
      dx = -dx;
      dy = -dy;
    }
    const proj = (i: number): number => (i % w) * dx + ((i / w) | 0) * dy;
    let lo = Infinity;
    let hi = -Infinity;
    for (const i of pts) {
      const u = proj(i);
      if (u < lo) lo = u;
      if (u > hi) hi = u;
    }
    const m = Math.ceil(hi - lo) + 2;
    if (m < 35) continue;
    const bins = new Uint32Array(m);
    const inks = new Uint32Array(m);
    for (const i of pts) {
      const k = Math.round(proj(i) - lo);
      bins[k] = (bins[k] ?? 0) + 1;
      if (safe[i] && (data[i * 4] ?? 255) < 125 && (data[i * 4 + 1] ?? 255) < 125 && (data[i * 4 + 2] ?? 255) < 125) {
        inks[k] = (inks[k] ?? 0) + 1;
      }
    }
    const radius = Math.max(2, Math.min(5, Math.round(m * 0.015)));
    const sm = Array.from(bins, (_, k) => {
      let a = 0;
      let c = 0;
      for (let j = Math.max(0, k - radius); j <= Math.min(m - 1, k + radius); j++) {
        a += bins[j]!;
        c++;
      }
      return Math.round(a / c);
    });
    const totalInk = inks.reduce((a, b) => a + b, 0);
    if (totalInk < 15) continue;

    let leftArea = 0;
    let leftInk = 0;
    let peakA = 0;
    const rightPeak = new Uint32Array(m);
    let peak = 0;
    for (let k = m - 1; k >= 0; k--) {
      peak = Math.max(peak, sm[k]!);
      rightPeak[k] = peak;
    }
    for (let k = 0; k < m; k++) {
      leftArea += bins[k]!;
      leftInk += inks[k]!;
      peakA = Math.max(peakA, sm[k]!);
      if (
        k < m * 0.18 ||
        k > m * 0.82 ||
        leftArea < pts.length * 0.17 ||
        leftArea > pts.length * 0.83 ||
        leftInk < Math.max(8, totalInk * 0.04) ||
        totalInk - leftInk < Math.max(8, totalInk * 0.04)
      ) {
        continue;
      }
      const narrow = sm[k]! / Math.max(1, Math.min(peakA, rightPeak[k]!));
      if (narrow > 0.85 || sm[k]! < 3) continue;
      let near = 0;
      for (let j = Math.max(0, k - radius * 2); j <= Math.min(m - 1, k + radius * 2); j++) {
        near += inks[j]!;
      }
      if (near > Math.max(7, totalInk * 0.035)) continue;
      const score = (1 - narrow) * 1.7 + (Math.min(leftArea, pts.length - leftArea) / pts.length) * 0.25 - near / totalInk;
      options.push({ dx, dy, at: lo + k + 0.5, score });
    }
  }

  options.sort((a, b) => b.score - a.score);
  for (const cut of options.slice(0, 12)) {
    const lobes: MangaLobe[] = [];
    for (let side = 0; side < 2; side++) {
      const pixels = new Uint8Array(n);
      const inner = new Uint8Array(n);
      let x0 = w;
      let y0 = h;
      let x1 = -1;
      let y1 = -1;
      let ix0 = w;
      let iy0 = h;
      let ix1 = -1;
      let iy1 = -1;
      let ink = 0;
      let ax = 0;
      let ay = 0;
      let count = 0;
      for (const i of pts) {
        const x = i % w;
        const y = (i / w) | 0;
        const t = x * cut.dx + y * cut.dy - cut.at;
        if ((t >= 0 ? 1 : 0) !== side) continue;
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
        ax += x;
        ay += y;
        count++;
        if (mask[i]) pixels[i] = 1;
        if (safe[i] && Math.abs(t) > 2) {
          inner[i] = 1;
          if ((data[i * 4] ?? 255) < 125 && (data[i * 4 + 1] ?? 255) < 125 && (data[i * 4 + 2] ?? 255) < 125) {
            ink++;
            if (x < ix0) ix0 = x;
            if (y < iy0) iy0 = y;
            if (x > ix1) ix1 = x;
            if (y > iy1) iy1 = y;
          }
        }
      }
      if (ink < 8 || count < pts.length * 0.17) break;

      const bounds: NormRect = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
      const letters: NormRect = { x: ix0, y: iy0, w: ix1 - ix0 + 1, h: iy1 - iy0 + 1 };
      const stride = w + 1;
      const ii = new Uint32Array((w + 1) * (h + 1));
      for (let y = 0; y < h; y++) {
        let a = 0;
        for (let x = 0; x < w; x++) {
          a += inner[y * w + x]!;
          ii[(y + 1) * stride + x + 1] = ii[y * stride + x + 1]! + a;
        }
      }
      const sum = (x: number, y: number, r: number, b: number): number =>
        ii[b * stride + r]! - ii[y * stride + r]! - ii[b * stride + x]! + ii[y * stride + x]!;

      const rects: NormRect[] = [];
      const seen = new Set<string>();
      const C: [number, number] = [ax / count, ay / count];
      const IC: [number, number] = [letters.x + letters.w / 2, letters.y + letters.h / 2];
      const add = (rcx: number, rcy: number, rw: number, rh: number): void => {
        const x = Math.round(rcx - rw / 2);
        const y = Math.round(rcy - rh / 2);
        if (x < 1 || y < 1 || x + rw >= w || y + rh >= h || rw < 10 || rh < 8 || sum(x, y, x + rw, y + rh) !== rw * rh) {
          return;
        }
        const id = `${x},${y},${rw},${rh}`;
        if (seen.has(id)) return;
        seen.add(id);
        rects.push({ x, y, w: rw, h: rh });
      };
      for (const fx of [0.94, 0.84, 0.74, 0.64, 0.54, 0.44, 0.34]) {
        for (const fy of [0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3]) {
          const rw = Math.floor(bounds.w * fx);
          const rh = Math.floor(bounds.h * fy);
          const centers: ReadonlyArray<readonly [number, number]> = [
            C,
            IC,
            [bounds.x + bounds.w / 2, bounds.y + bounds.h / 2],
            [C[0], IC[1]],
            [IC[0], C[1]],
          ];
          for (const [rcx, rcy] of centers) add(rcx, rcy, rw, rh);
        }
      }
      if (!rects.length) break;
      const diverse = rects
        .sort((a, b) => b.w * b.h - a.w * a.h)
        .filter((r, i, A) => !A.slice(0, i).some((q) => q.w >= r.w && q.h >= r.h))
        .slice(0, 12);

      const cols = new Uint32Array(letters.w);
      for (let y = letters.y; y < letters.y + letters.h; y++) {
        for (let x = letters.x; x < letters.x + letters.w; x++) {
          const i = y * w + x;
          if (inner[i] && (data[i * 4] ?? 255) < 125) cols[x - letters.x] = (cols[x - letters.x] ?? 0) + 1;
        }
      }
      const runs: Array<[number, number]> = [];
      let begin = -1;
      for (let j = 0; j <= cols.length; j++) {
        if (j < cols.length && cols[j]! > 0) {
          if (begin < 0) begin = j;
        } else if (begin >= 0) {
          runs.push([begin, j]);
          begin = -1;
        }
      }
      const joined: Array<[number, number]> = [];
      for (const run of runs) {
        const a = joined[joined.length - 1];
        if (a && run[0] - a[1] <= 2) a[1] = run[1];
        else joined.push([run[0], run[1]]);
      }
      const widths = joined.map((a) => a[1] - a[0]).filter((v) => v >= 3).sort((a, b) => a - b);
      const pitch = Math.max(5, (widths[Math.floor(widths.length * 0.5)] ?? letters.w) * 1.05);
      const capacity = Math.max(1, Math.round((letters.h / pitch) * Math.max(1, widths.length)));
      lobes.push({ pixels, bounds, letters, ink, capacity, center: C, rects: diverse });
    }
    if (lobes.length === 2) return [lobes[0]!, lobes[1]!];
  }
  return null;
}

export function detectClosed(
  w: number,
  h: number,
  data: Uint8Array | Uint8ClampedArray,
  threshold = 210,
): ClosedMangaBubble[] {
  const n = w * h;
  if (w < 80 || h < 80 || data.length !== n * 4) return [];
  const light = new Uint8Array(n);
  const labels = new Int32Array(n);
  const queue = new Int32Array(n);
  const found: ClosedMangaBubble[] = [];

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const a = data[p] ?? 0;
    const b = data[p + 1] ?? 0;
    const c = data[p + 2] ?? 0;
    const lo = Math.min(a, b, c);
    const hi = Math.max(a, b, c);
    light[i] = lo >= threshold && hi - lo <= 32 ? 1 : 0;
  }

  let id = 0;
  for (let i = 0; i < n; i++) {
    if (!light[i] || labels[i]) continue;
    const k = ++id;
    let head = 0;
    let tail = 1;
    let x0 = w;
    let y0 = h;
    let x1 = 0;
    let y1 = 0;
    let edge = false;
    queue[0] = i;
    labels[i] = k;
    const push = (j: number): void => {
      if (light[j] && !labels[j]) {
        labels[j] = k;
        queue[tail++] = j;
      }
    };
    while (head < tail) {
      const j = queue[head++]!;
      const x = j % w;
      const y = (j / w) | 0;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge = true;
      if (x > 0) push(j - 1);
      if (x < w - 1) push(j + 1);
      if (y > 0) push(j - w);
      if (y < h - 1) push(j + w);
    }
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    if (
      edge ||
      bw < Math.max(14, w * 0.018) ||
      bh < Math.max(16, h * 0.012) ||
      bw * bh > n * 0.19 ||
      tail < n * 0.00065 ||
      tail / (bw * bh) < 0.4
    ) {
      continue;
    }

    const X = Math.max(0, x0 - 2);
    const Y = Math.max(0, y0 - 2);
    const R = Math.min(w, x1 + 3);
    const D = Math.min(h, y1 + 3);
    const W = R - X;
    const H = D - Y;
    const N = W * H;
    const pix = new Uint8ClampedArray(N * 4);
    const interior = new Uint8Array(N);
    const mask = new Uint8Array(N);
    const safe = new Uint8Array(N);
    const outside = new Uint8Array(N);
    const component = new Uint8Array(N);
    const q = new Int32Array(N);

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const j = (Y + y) * w + X + x;
        const t = y * W + x;
        pix[t * 4] = data[j * 4] ?? 0;
        pix[t * 4 + 1] = data[j * 4 + 1] ?? 0;
        pix[t * 4 + 2] = data[j * 4 + 2] ?? 0;
        pix[t * 4 + 3] = data[j * 4 + 3] ?? 0;
        component[t] = labels[j] === k ? 1 : 0;
      }
    }

    let a = 0;
    let b = 0;
    const ext = (j: number): void => {
      if (!outside[j] && !component[j]) {
        outside[j] = 1;
        q[b++] = j;
      }
    };
    for (let x = 0; x < W; x++) {
      ext(x);
      ext((H - 1) * W + x);
    }
    for (let y = 0; y < H; y++) {
      ext(y * W);
      ext(y * W + W - 1);
    }
    while (a < b) {
      const j = q[a++]!;
      const x = j % W;
      const y = (j / W) | 0;
      if (x > 0) ext(j - 1);
      if (x < W - 1) ext(j + 1);
      if (y > 0) ext(j - W);
      if (y < H - 1) ext(j + W);
    }

    let inside = 0;
    for (let j = 0; j < N; j++) {
      if (!outside[j]) {
        interior[j] = 1;
        inside++;
      }
    }
    if (tail / inside < 0.68 || inside > n * 0.16) continue;

    const pad = 2;
    for (let y = pad; y < H - pad; y++) {
      for (let x = pad; x < W - pad; x++) {
        const j = y * W + x;
        if (!interior[j]) continue;
        if (interior[j - 1] && interior[j + 1] && interior[j - W] && interior[j + W]) mask[j] = 1;
        let ok = true;
        for (let dy = -pad; dy <= pad && ok; dy++) {
          for (let dx = -pad; dx <= pad; dx++) {
            if (!interior[j + dy * W + dx]) {
              ok = false;
              break;
            }
          }
        }
        if (ok) safe[j] = 1;
      }
    }

    interface GlyphRect extends NormRect {
      count: number;
    }
    const glyphs: GlyphRect[] = [];
    const seen = new Uint8Array(N);
    let dark = 0;
    const isInk = (j: number): boolean =>
      Boolean(safe[j]) && Math.max(pix[j * 4] ?? 255, pix[j * 4 + 1] ?? 255, pix[j * 4 + 2] ?? 255) <= 140;
    const maxGlyph = Math.max(9, Math.min(55, h * 0.036, Math.max(bw, bh) * 0.34));

    for (let j = 0; j < N; j++) {
      if (!isInk(j) || seen[j]) continue;
      let qh = 0;
      let qt = 1;
      let loX = W;
      let loY = H;
      let hiX = 0;
      let hiY = 0;
      q[0] = j;
      seen[j] = 1;
      while (qh < qt) {
        const t = q[qh++]!;
        const x = t % W;
        const y = (t / W) | 0;
        if (x < loX) loX = x;
        if (y < loY) loY = y;
        if (x > hiX) hiX = x;
        if (y > hiY) hiY = y;
        dark++;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const xx = x + dx;
            const yy = y + dy;
            if (xx < 0 || xx >= W || yy < 0 || yy >= H) continue;
            const z = yy * W + xx;
            if (!seen[z] && isInk(z)) {
              seen[z] = 1;
              q[qt++] = z;
            }
          }
        }
      }
      const gw = hiX - loX + 1;
      const gh = hiY - loY + 1;
      if (qt >= 4 && Math.max(gw, gh) >= 3 && gw <= maxGlyph && gh <= maxGlyph * 1.35 && qt / (gw * gh) >= 0.07) {
        glyphs.push({ x: loX, y: loY, w: gw, h: gh, count: qt });
      }
    }

    if (glyphs.length < 2 || glyphs.length > 260 || dark > inside * 0.2 || dark < 12) continue;
    if (glyphs.length === 2) {
      const ga = glyphs[0]!;
      const gb = glyphs[1]!;
      const m = Math.max(ga.w, ga.h, gb.w, gb.h);
      const ax = ga.x + ga.w / 2;
      const ay = ga.y + ga.h / 2;
      const bx = gb.x + gb.w / 2;
      const by = gb.y + gb.h / 2;
      if (
        Math.min(Math.max(ga.w, ga.h), Math.max(gb.w, gb.h)) < m * 0.55 ||
        Math.min(Math.abs(ax - bx), Math.abs(ay - by)) > m * 0.45 ||
        Math.max(Math.abs(ax - bx), Math.abs(ay - by)) > m * 2.7
      ) {
        continue;
      }
    }
    const good = glyphs.reduce((sum, g) => sum + g.count, 0);
    if (good < dark * 0.62) continue;

    const bounds: NormRect = { x: x0 - X, y: y0 - Y, w: bw, h: bh };
    let lobes = splitLobes(pix, W, H, { bounds, interior, mask, safe });
    const legacyLobes = !lobes || lobes.every((l) => l.capacity >= 3);
    if (lobes && lobes.some((l) => !glyphs.some((g) => overlap(g, l.letters) >= g.w * g.h * 0.4))) {
      lobes = null;
    }

    let group: string | null = lobes ? `closed:${k}` : null;
    const mergeGlyphs = (gs: GlyphRect[]): NormRect =>
      gs.reduce<NormRect>(
        (r, g) => {
          const lx = Math.min(r.x, g.x);
          const ly = Math.min(r.y, g.y);
          const rx = Math.max(r.x + r.w, g.x + g.w);
          const by = Math.max(r.y + r.h, g.y + g.h);
          return { x: lx, y: ly, w: rx - lx, h: by - ly };
        },
        { x: gs[0]!.x, y: gs[0]!.y, w: gs[0]!.w, h: gs[0]!.h },
      );

    interface RegionInfo {
      letters: NormRect;
      capacity: number;
      bounds: NormRect;
      ink: number;
      note?: boolean;
    }
    let regions: RegionInfo[] = lobes
      ? lobes.map((l) => ({ letters: l.letters, capacity: l.capacity, bounds: l.bounds, ink: l.ink }))
      : [{ letters: mergeGlyphs(glyphs), bounds, capacity: 0, ink: good }];

    if (!lobes && glyphs.length >= 10 && regions[0]!.letters.h >= regions[0]!.letters.w * 0.85) {
      const ds = glyphs.map((g) => Math.max(g.w, g.h)).sort((a, b) => a - b);
      const font = Math.max(6, ds[Math.floor(ds.length * 0.75)]!);
      const ordered = glyphs.slice().sort((a, b) => a.x - b.x);
      const clusters: Array<{ gs: GlyphRect[]; right: number }> = [];
      for (const g of ordered) {
        const qLast = clusters[clusters.length - 1];
        if (!qLast || g.x - qLast.right > Math.max(7, font * 0.95)) {
          clusters.push({ gs: [g], right: g.x + g.w });
        } else {
          qLast.gs.push(g);
          qLast.right = Math.max(qLast.right, g.x + g.w);
        }
      }
      const validClusters = clusters
        .filter((qItem) => qItem.gs.length >= 4)
        .map((qItem) => ({
          letters: mergeGlyphs(qItem.gs),
          bounds,
          capacity: 0,
          ink: qItem.gs.reduce((acc, g) => acc + g.count, 0),
        }))
        .sort((a, b) => b.ink - a.ink);
      if (
        validClusters.length === 2 &&
        validClusters[0]!.ink > good * 0.48 &&
        validClusters[1]!.ink > good * 0.075 &&
        validClusters[1]!.letters.h > font * 2.5
      ) {
        const note = validClusters[1]!.ink < validClusters[0]!.ink * 0.43;
        regions = validClusters.map((qItem, idx) => ({ ...qItem, note: note && idx > 0 }));
        if (!note) group = `columns:${k}`;
      }
    }

    for (const z of regions) {
      const l = z.letters;
      if (l.w < 4 || l.h < 5 || l.w * l.h < 30) continue;
      const legacyAccepted = legacyLobes && glyphs.length >= 3 && l.h >= 7 && (l.h >= l.w * 0.86 || l.w >= l.h * 1.9);
      if (!legacyAccepted && (dark < inside * 0.006 || (!lobes && glyphs.length <= 8 && bw * bh > n * 0.018 && l.w * l.h < bw * bh * 0.075))) {
        continue;
      }
      const mid = glyphs.map((g) => Math.max(g.w, g.h)).sort((a, b) => a - b);
      const font = Math.max(5, Math.min(maxGlyph, mid[Math.floor(mid.length * 0.75)] ?? 10));
      const margin = Math.max(3, Math.floor(font * 0.43));
      const lx = Math.max(0, X + l.x - margin);
      const ly = Math.max(0, Y + l.y - margin);
      const rx = Math.min(w, X + l.x + l.w + margin);
      const by = Math.min(h, Y + l.y + l.h + margin);
      const capacity = z.capacity || Math.max(1, Math.round((l.h / font) * Math.max(1, Math.round(l.w / (font * 1.12)))));
      found.push({
        x: lx / w,
        y: ly / h,
        w: (rx - lx) / w,
        h: (by - ly) / h,
        letters: { x: (X + l.x) / w, y: (Y + l.y) / h, w: l.w / w, h: l.h / h },
        outline: { x: (X + z.bounds.x) / w, y: (Y + z.bounds.y) / h, w: z.bounds.w / w, h: z.bounds.h / h },
        lineBoxes: [],
        closed: !z.note,
        mangaNote: Boolean(z.note),
        capacity,
        vertical: l.h >= l.w * 0.75,
        source: z.note ? 'manga-note' : 'manga-closed',
        split: Boolean(lobes),
        linkGroup: group,
      });
    }
  }
  return found.slice(0, 60);
}

export function chooseLobes(
  lobes: [MangaLobe, MangaLobe],
  core: NormRect | null | undefined,
  model: NormRect | null | undefined,
  blocked: NormRect[],
  source: string,
  exact = false,
): number[] {
  const area = (r: NormRect): number => r.w * r.h;
  const covers = (r: NormRect | null | undefined, l: MangaLobe): boolean =>
    Boolean(r && overlap(r, l.letters) / Math.max(1, Math.min(area(r), area(l.letters))) >= 0.38);
  const protectedLobes = lobes.map((l) => blocked.some((r) => covers(r, l)));
  let ids = lobes
    .map((l, i) => (!protectedLobes[i] && (covers(core, l) || covers(model, l)) ? i : -1))
    .filter((i) => i >= 0);
  if (!ids.length) return [];
  if (ids.length === 1 && !exact && !protectedLobes.some(Boolean)) {
    const a = lobes[ids[0]!]!;
    const b = lobes[1 - ids[0]!]!;
    const len = (String(source).match(/[\u3040-\u30ff\u3400-\u9fff\uff66-\uff9f]/gu) ?? []).length;
    if (len >= 8 && len > a.capacity * 1.7 && len > a.capacity + 4 && len <= (a.capacity + b.capacity) * 1.8 && len >= (a.capacity + b.capacity) * 0.48) {
      ids = [0, 1];
    }
  }
  return ids;
}

export function splitText(text: string, ratio = 0.5): TextSplitOption[] {
  const s = String(text).trim();
  const out: TextSplitOption[] = [];
  for (const m of s.matchAll(/\s+/g)) {
    const at = m.index ?? 0;
    const a = s.slice(0, at).trimEnd();
    const b = s.slice(at + m[0].length).trimStart();
    if (!a || !b || /(?:^|\s)(?:в|к|с|у|о|и|а|но|не|на|по|за|до|из|от)$/iu.test(a)) continue;
    const frac = a.length / (a.length + b.length);
    const punct = /[.!?…]$/.test(a) ? 3 : /[,;:—–]$/.test(a) ? 1.4 : 0;
    out.push({ texts: [a, b], penalty: Math.abs(frac - ratio) * 3 - punct * 0.75 });
  }
  return out.sort((a, b) => a.penalty - b.penalty).slice(0, 9);
}

export function localPixels(
  data: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
  core: NormRect,
  source: NormRect,
  blocked: NormRect[] = [],
  strict = false,
): LocalCleanResult | null {
  if (w < 12 || h < 12 || data.length !== w * h * 4) return null;
  const n = w * h;
  const gray = new Uint8Array(n);
  const labels = new Int32Array(n);
  const queue = new Int32Array(n);
  interface CompRect extends NormRect {
    id: number;
    count: number;
  }
  const components: CompRect[] = [];
  const tiny: CompRect[] = [];
  const large = new Set<number>();

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    gray[i] = ((data[p] ?? 0) * 77 + (data[p + 1] ?? 0) * 150 + (data[p + 2] ?? 0) * 29) >> 8;
  }
  const inside = (x: number, y: number, r: NormRect, pad = 0): boolean =>
    x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;

  const widths = Math.max(5, Math.min(core.w, core.h * 0.36, source.w * 0.5));
  const maxGlyph = Math.max(9, Math.min(50, widths * 1.05));
  const minPixels = Math.max(3, Math.floor(maxGlyph * 0.2));
  let id = 0;

  for (let i = 0; i < n; i++) {
    if (gray[i]! > 142 || labels[i]) continue;
    const key = ++id;
    let head = 0;
    let tail = 1;
    let xx = w;
    let yy = h;
    let rr = 0;
    let bb = 0;
    let edge = false;
    queue[0] = i;
    labels[i] = key;
    while (head < tail) {
      const q = queue[head++]!;
      const x = q % w;
      const y = (q / w) | 0;
      if (x < xx) xx = x;
      if (y < yy) yy = y;
      if (x > rr) rr = x;
      if (y > bb) bb = y;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge = true;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const a = x + dx;
          const b = y + dy;
          if (a < 0 || b < 0 || a >= w || b >= h) continue;
          const j = b * w + a;
          if (!labels[j] && gray[j]! <= 142) {
            labels[j] = key;
            queue[tail++] = j;
          }
        }
      }
    }
    const r: CompRect = { x: xx, y: yy, w: rr - xx + 1, h: bb - yy + 1, id: key, count: tail };
    if ((edge || Math.max(r.w, r.h) > maxGlyph * 1.45) && tail >= maxGlyph * 1.8) large.add(key);
    if (!edge && tail >= 2 && tail < minPixels && r.w <= maxGlyph * 0.8 && r.h <= maxGlyph * 0.8) tiny.push(r);
    if (
      !edge &&
      tail >= minPixels &&
      r.w <= maxGlyph * 1.35 &&
      r.h <= maxGlyph * 1.5 &&
      Math.max(r.w, r.h) >= 3 &&
      tail / (r.w * r.h) > 0.075 &&
      !blocked.some((b) => inside(xx + r.w / 2, yy + r.h / 2, b, 1))
    ) {
      components.push(r);
    }
  }

  const seeds = components.filter(
    (r) =>
      inside(r.x + r.w / 2, r.y + r.h / 2, core, 1) &&
      r.count >= Math.max(5, maxGlyph * 0.36) &&
      Math.max(r.w, r.h) >= Math.min(5, maxGlyph * 0.25),
  );
  if (!seeds.length) return null;

  const dims = seeds.map((r) => Math.max(r.w, r.h)).sort((a, b) => a - b);
  const pitch = Math.max(6, Math.min(maxGlyph, dims[Math.floor(dims.length * 0.75)]!));
  const selected = new Set<CompRect>(seeds);

  for (let k = 0; k < 24; k++) {
    let added = 0;
    for (const r of components) {
      if (
        selected.has(r) ||
        r.x + r.w < core.x - pitch * 0.65 ||
        r.x > core.x + core.w + pitch * 0.65 ||
        r.y + r.h < source.y - Math.max(pitch * 1.55, source.h * 0.35) ||
        r.y > source.y + source.h + Math.max(pitch * 2.7, source.h * 1.05)
      ) {
        continue;
      }
      if (
        [...selected].some((a) => {
          const dx = Math.abs(r.x + r.w / 2 - (a.x + a.w / 2));
          const gap = Math.max(0, r.y - a.y - a.h, a.y - r.y - r.h);
          return dx <= pitch * 0.8 && gap <= pitch * 1.45;
        })
      ) {
        selected.add(r);
        added++;
      }
    }
    if (!added) break;
  }

  for (const r of tiny) {
    if (blocked.some((q) => inside(r.x + r.w / 2, r.y + r.h / 2, q, 1))) continue;
    if (
      inside(r.x + r.w / 2, r.y + r.h / 2, core, pitch * 0.45) &&
      [...selected].some(
        (a) =>
          Math.abs(a.x + a.w / 2 - r.x - r.w / 2) < pitch * 0.6 &&
          Math.max(0, r.y - a.y - a.h, a.y - r.y - r.h) < pitch * 0.6,
      )
    ) {
      selected.add(r);
    }
  }

  const ids = new Set([...selected].map((r) => r.id));
  const rawMask = new Uint8Array(n);
  const mask = new Uint8Array(n);
  let lx = w;
  let ly = h;
  let rx = 0;
  let by = 0;
  for (let i = 0; i < n; i++) {
    if (ids.has(labels[i]!)) {
      rawMask[i] = 1;
      const x = i % w;
      const y = (i / w) | 0;
      if (x < lx) lx = x;
      if (y < ly) ly = y;
      if (x > rx) rx = x;
      if (y > by) by = y;
    }
  }
  const margin = Math.max(1, Math.min(3, Math.round(pitch * 0.11)));
  for (let y = ly; y <= by; y++) {
    for (let x = lx; x <= rx; x++) {
      if (!rawMask[y * w + x]) continue;
      for (let dy = -margin; dy <= margin; dy++) {
        for (let dx = -margin; dx <= margin; dx++) {
          const a = x + dx;
          const b = y + dy;
          if (a < 0 || b < 0 || a >= w || b >= h || blocked.some((r) => inside(a, b, r))) continue;
          mask[b * w + a] = 1;
        }
      }
    }
  }

  const ink: NormRect = {
    x: Math.max(0, lx - margin),
    y: Math.max(0, ly - margin),
    w: Math.min(w - 1, rx + margin) - Math.max(0, lx - margin) + 1,
    h: Math.min(h - 1, by + margin) - Math.max(0, ly - margin) + 1,
  };
  if (ink.w < 3 || ink.h < 5 || ink.w * ink.h > n * 0.65) return null;

  if (strict) {
    let total = 0;
    let covered = 0;
    let painted = 0;
    let outside = 0;
    const px = Math.max(3, core.w * 0.16);
    const py = Math.max(4, core.h * 0.16);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (inside(x, y, core) && gray[i]! <= 142) {
          total++;
          if (mask[i]) covered++;
        }
        if (mask[i]) {
          painted++;
          if (x < core.x - px || x >= core.x + core.w + px || y < core.y - py || y >= core.y + core.h + py) {
            outside++;
          }
        }
      }
    }
    if (total < 8 || selected.size < 2 || covered / total < 0.92 || outside > Math.max(4, painted * 0.07)) {
      return null;
    }
  }

  const replacement = new Uint8ClampedArray(data.length);
  const dirs: ReadonlyArray<readonly [number, number]> = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ];
  for (let y = ink.y; y < ink.y + ink.h; y++) {
    for (let x = ink.x; x < ink.x + ink.w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      let r = 0;
      let g = 0;
      let b = 0;
      let t = 0;
      for (const [dx, dy] of dirs) {
        for (let step = 1; step <= Math.max(5, Math.ceil(pitch * 1.1)); step++) {
          const a = x + dx * step;
          const z = y + dy * step;
          if (a < 0 || z < 0 || a >= w || z >= h) break;
          const j = z * w + a;
          if (mask[j] || gray[j]! < 158) continue;
          const weight = 1 / Math.sqrt(step);
          const p = j * 4;
          r += (data[p] ?? 0) * weight;
          g += (data[p + 1] ?? 0) * weight;
          b += (data[p + 2] ?? 0) * weight;
          t += weight;
          break;
        }
      }
      const p = i * 4;
      replacement[p] = t ? Math.round(r / t) : 246;
      replacement[p + 1] = t ? Math.round(g / t) : 246;
      replacement[p + 2] = t ? Math.round(b / t) : 246;
      replacement[p + 3] = 255;
    }
  }

  const stride = w + 1;
  const good = new Uint32Array((w + 1) * (h + 1));
  const dark = new Uint32Array((w + 1) * (h + 1));
  const outline = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let a = 0;
    let b = 0;
    let e = 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const v = mask[i] ? replacement[i * 4]! : gray[i]!;
      a += v >= 180 ? 1 : 0;
      b += v < 125 ? 1 : 0;
      e += !mask[i] && large.has(labels[i]!) ? 1 : 0;
      good[(y + 1) * stride + x + 1] = good[y * stride + x + 1]! + a;
      dark[(y + 1) * stride + x + 1] = dark[y * stride + x + 1]! + b;
      outline[(y + 1) * stride + x + 1] = outline[y * stride + x + 1]! + e;
    }
  }
  const sum = (I: Uint32Array, x: number, y: number, r: number, b: number): number =>
    I[b * stride + r]! - I[y * stride + r]! - I[b * stride + x]! + I[y * stride + x]!;

  const candidates: Array<NormRect & { score: number }> = [];
  const cx = ink.x + ink.w / 2;
  const cy = ink.y + ink.h / 2;
  const add = (x: number, y: number, ww: number, hh: number): void => {
    const rw = Math.round(ww);
    const rh = Math.round(hh);
    const xx = Math.round(x - rw / 2);
    const yy = Math.round(y - rh / 2);
    if (rw < 10 || rh < 8 || xx < 1 || yy < 1 || xx + rw >= w || yy + rh >= h) return;
    const rr: NormRect = { x: xx, y: yy, w: rw, h: rh };
    if (blocked.some((q) => overlap(q, rr) > 0)) return;
    const rectArea = rw * rh;
    const ratio = sum(good, xx, yy, xx + rw, yy + rh) / rectArea;
    const heavy = sum(dark, xx, yy, xx + rw, yy + rh) / rectArea;
    if (ratio >= 0.79 && heavy <= 0.055 && sum(outline, xx, yy, xx + rw, yy + rh) <= Math.max(1, rectArea * 0.001)) {
      candidates.push({ ...rr, score: ratio - heavy * 3 });
    }
  };
  const maxW = Math.max(source.w * 0.94, ink.w * 2.3, pitch * 5.9);
  const maxH = Math.max(source.h * 0.78, ink.h * 0.92, pitch * 2.1);
  const offsets: ReadonlyArray<readonly [number, number]> = [
    [0, 0],
    [-pitch * 0.45, 0],
    [pitch * 0.45, 0],
    [-pitch * 0.9, 0],
    [pitch * 0.9, 0],
    [0, -pitch * 0.35],
    [0, pitch * 0.35],
    [0, pitch * 0.7],
  ];
  for (const fw of [1, 0.94, 0.88, 0.82, 0.74, 0.66, 0.58, 0.46]) {
    for (const fh of [1, 0.77, 0.56, 0.42, 0.29]) {
      for (const [dx, dy] of offsets) add(cx + dx, cy + dy, maxW * fw, maxH * fh);
    }
  }
  candidates.sort((a, b) => b.w * b.h - a.w * a.h + (b.score - a.score) * maxW * maxH * 0.3);
  const rects: NormRect[] = [];
  for (const q of candidates) {
    if (rects.some((a) => Math.abs(a.w - q.w) + Math.abs(a.h - q.h) < 2)) continue;
    rects.push({ x: q.x, y: q.y, w: q.w, h: q.h });
    if (rects.length >= 40) break;
  }
  if (!rects.length) return null;
  return { replacement, ink, rects, selected: selected.size, mask };
}

export function hyphenate(s: string): string {
  const vowel = /[аеёиоуыэюя]/i;
  return String(s).replace(/[а-яё]{8,}/gi, (word) => {
    let out = '';
    for (let i = 0; i < word.length; i++) {
      const ch = word[i]!;
      if (
        i >= 2 &&
        i <= word.length - 2 &&
        vowel.test(word.slice(0, i)) &&
        vowel.test(word.slice(i)) &&
        !/[ьъй]/i.test(ch) &&
        vowel.test(word[i - 1]!) &&
        !vowel.test(ch)
      ) {
        out += '\u00ad';
      }
      out += ch;
    }
    return out;
  });
}

// --- Thin DOM / Canvas helpers ---

function expansionCanvas(
  option: ExpansionOption,
  w: number,
  h: number,
  found: MangaAnalysis,
): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const out = ctx.createImageData(w, h);
  const { span, outer, rgb, bounds } = option;
  for (let y = bounds.y; y < bounds.y + bounds.h; y++) {
    for (let x = bounds.x; x < bounds.x + bounds.w; x++) {
      const i = y * w + x;
      if (!outer[i]) continue;
      const q = span[y - found.bounds.y];
      const fill = Boolean(q && x >= q.l && x <= q.r);
      const p = i * 4;
      out.data[p] = fill ? rgb[0] : 22;
      out.data[p + 1] = fill ? rgb[1] : 22;
      out.data[p + 2] = fill ? rgb[2] : 22;
      out.data[p + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
  return c;
}

export interface MangaSampleResult {
  canvas: HTMLCanvasElement;
  box: NormRect;
  bounds: NormRect;
  rects: NormRect[];
  expand: (comfort?: boolean) => Array<{
    bounds: NormRect;
    rects: NormRect[];
    canvas: () => HTMLCanvasElement;
  }>;
}

export function sample(
  im: HTMLImageElement,
  part: MangaSamplePart,
  W: number,
  H: number,
  blockers: NormRect[] = [],
  expansionBlockers: NormRect[] = blockers,
): MangaSampleResult | null {
  if (!im?.naturalWidth || !W || !H || !part?.source) return null;
  const s = part.source;
  const l = part.letters ?? s;
  if (s.w < 6 || s.h < 6 || s.w * s.h > W * H * 0.15) return null;
  const gx = Math.max(s.w * 1.35, W * 0.085);
  const gy = Math.max(s.h * 0.65, H * 0.022);
  const outline = part.hint?.closed && part.hint.outline ? part.hint.outline : null;
  const x = Math.max(0, Math.min(s.x - gx, outline ? outline.x * W - W * 0.008 : Infinity));
  const y = Math.max(0, Math.min(s.y - gy, outline ? outline.y * H - H * 0.008 : Infinity));
  const r = Math.min(W, Math.max(s.x + s.w + gx, outline ? (outline.x + outline.w) * W + W * 0.008 : 0));
  const b = Math.min(H, Math.max(s.y + s.h + gy, outline ? (outline.y + outline.h) * H + H * 0.008 : 0));
  const box: NormRect = { x, y, w: r - x, h: b - y };
  try {
    const c = document.createElement('canvas');
    const sw = (box.w / W) * im.naturalWidth;
    const sh = (box.h / H) * im.naturalHeight;
    const sc = Math.min(1, 700 / Math.max(sw, sh));
    c.width = Math.max(16, Math.round(sw * sc));
    c.height = Math.max(16, Math.round(sh * sc));
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(im, (x / W) * im.naturalWidth, (y / H) * im.naturalHeight, sw, sh, 0, 0, c.width, c.height);
    const sx = c.width / box.w;
    const sy = c.height / box.h;
    const pixels = ctx.getImageData(0, 0, c.width, c.height).data;
    const core: NormRect = { x: (l.x - x) * sx, y: (l.y - y) * sy, w: l.w * sx, h: l.h * sy };
    const result = analyze(pixels, c.width, c.height, core, 220) ?? analyze(pixels, c.width, c.height, core);
    if (!result) return null;
    const toRect = (q: NormRect): NormRect => ({ x: x + q.x / sx, y: y + q.y / sy, w: q.w / sx, h: q.h / sy });
    const bounds = toRect(result.bounds);
    if (bounds.w * bounds.h > W * H * 0.13 || bounds.w < 22 || bounds.h < 14) return null;

    const crossing = blockers.filter((q) => {
      if (!q || overlap(q, bounds) <= 0) return false;
      const a = Math.max(0, Math.floor((q.x - x) * sx));
      const b0 = Math.max(0, Math.floor((q.y - y) * sy));
      const d = Math.min(c.width, Math.ceil((q.x + q.w - x) * sx));
      const e = Math.min(c.height, Math.ceil((q.y + q.h - y) * sy));
      let hit = 0;
      for (let yy = b0; yy < e; yy++) for (let xx = a; xx < d; xx++) hit += result.mask[yy * c.width + xx]!;
      return hit > Math.max(4, q.w * sx * q.h * sy * 0.1);
    });
    const partial = crossing.length > 0;
    if (partial && !part.hint?.closed) return null;
    if (partial) {
      const a = Math.max(0, Math.floor(core.x - 2));
      const b0 = Math.max(0, Math.floor(core.y - 2));
      const d = Math.min(c.width, Math.ceil(core.x + core.w + 2));
      const e = Math.min(c.height, Math.ceil(core.y + core.h + 2));
      if (crossing.some((q) => overlap(q, l) > l.w * l.h * 0.025)) return null;
      for (let yy = 0; yy < c.height; yy++) {
        for (let xx = 0; xx < c.width; xx++) {
          if (xx < a || xx >= d || yy < b0 || yy >= e) result.mask[yy * c.width + xx] = 0;
        }
      }
      result.rects = result.rects.filter((q) => !crossing.some((z) => overlap(z, toRect(q)) > 0.5));
      const B = result.bounds;
      const iw = c.width;
      const ih = c.height;
      const stride = iw + 1;
      const sum = new Uint32Array((iw + 1) * (ih + 1));
      for (let yy = 0; yy < ih; yy++) {
        let run = 0;
        for (let xx = 0; xx < iw; xx++) {
          run += result.safe[yy * iw + xx]!;
          sum[(yy + 1) * stride + xx + 1] = sum[yy * stride + xx + 1]! + run;
        }
      }
      for (const dx of [-0.2, -0.12, 0.12, 0.2]) {
        for (const dy of [-0.1, 0, 0.1]) {
          for (const fw of [0.82, 0.72, 0.62, 0.52]) {
            for (const fh of [0.78, 0.68, 0.58, 0.48]) {
              const rw = Math.floor(B.w * fw);
              const rh = Math.floor(B.h * fh);
              const xx = Math.round(B.x + B.w * (0.5 + dx) - rw / 2);
              const yy = Math.round(B.y + B.h * (0.5 + dy) - rh / 2);
              if (rw < 10 || rh < 8 || xx < 0 || yy < 0 || xx + rw > iw || yy + rh > ih) continue;
              const q: NormRect = { x: xx, y: yy, w: rw, h: rh };
              const total =
                sum[(yy + rh) * stride + xx + rw]! -
                sum[yy * stride + xx + rw]! -
                sum[(yy + rh) * stride + xx]! +
                sum[yy * stride + xx]!;
              if (total === rw * rh && !crossing.some((z) => overlap(z, toRect(q)) > 0.5)) {
                result.rects.push(q);
              }
            }
          }
        }
      }
      if (!result.rects.length) return null;
    }

    const out = ctx.createImageData(c.width, c.height);
    for (let i = 0; i < result.mask.length; i++) {
      if (result.mask[i]) {
        const p = i * 4;
        out.data[p] = result.rgb[0];
        out.data[p + 1] = result.rgb[1];
        out.data[p + 2] = result.rgb[2];
        out.data[p + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
    return {
      canvas: c,
      box,
      bounds: partial ? l : bounds,
      rects: result.rects.map(toRect).filter((q) => q.w >= 19 && q.h >= 11),
      expand(comfort = false) {
        if (partial) return [];
        const protectedPx = expansionBlockers
          .filter((q) => q && overlap(q, box) > 0)
          .map((q) => ({ x: (q.x - x) * sx, y: (q.y - y) * sy, w: q.w * sx, h: q.h * sy }));
        const opts = expansionOptions(pixels, c.width, c.height, result, protectedPx, comfort);
        return opts
          .map((o) => ({
            bounds: toRect(o.bounds),
            rects: o.rects.map(toRect).filter((q) => q.w >= 19 && q.h >= 11),
            canvas: () => expansionCanvas(o, c.width, c.height, result),
          }))
          .filter((o) => o.rects.length && o.bounds.w * o.bounds.h <= W * H * 0.19);
      },
    };
  } catch {
    return null;
  }
}

export interface JoinedSampleResult {
  canvas: HTMLCanvasElement;
  box: NormRect;
  groups: Array<{ rects: NormRect[]; bounds: NormRect; letters: NormRect; ink: number }>;
}

const joinedMemo = new WeakMap<HTMLImageElement, { epoch: string; values: Map<string, JoinedSampleResult | null> }>();

function sampleJoinedUncached(
  im: HTMLImageElement,
  part: MangaSamplePart,
  W: number,
  H: number,
  v: NormRect & { source?: string; cropConfirmed?: boolean },
  barriers: NormRect[] = [],
  placed: NormRect[] = [],
  rtl = true,
): JoinedSampleResult | null {
  if (!im?.naturalWidth || !part?.source || !W || !H) return null;
  const s = part.source;
  const l = part.letters ?? s;
  const m =
    [v.x, v.y, v.w, v.h].every(Number.isFinite) && v.w * v.h < 0.2
      ? { x: v.x * W, y: v.y * H, w: v.w * W, h: v.h * H }
      : l;
  if (s.w < 3 || s.h < 5 || s.w * s.h > W * H * 0.15) return null;
  const gx = Math.max(s.w * 1.4, W * 0.27);
  const gy = Math.max(s.h * 0.95, H * 0.33);
  const x = Math.max(0, s.x - gx);
  const y = Math.max(0, s.y - gy);
  const r = Math.min(W, s.x + s.w + gx);
  const b = Math.min(H, s.y + s.h + gy);
  const box: NormRect = { x, y, w: r - x, h: b - y };
  try {
    const c = document.createElement('canvas');
    const sw = (box.w / W) * im.naturalWidth;
    const sh = (box.h / H) * im.naturalHeight;
    const sc = Math.min(1, 800 / Math.max(sw, sh));
    c.width = Math.max(16, Math.round(sw * sc));
    c.height = Math.max(16, Math.round(sh * sc));
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(im, (x / W) * im.naturalWidth, (y / H) * im.naturalHeight, sw, sh, 0, 0, c.width, c.height);
    const sx = c.width / box.w;
    const sy = c.height / box.h;
    const toPixel = (q: NormRect): NormRect => ({ x: (q.x - x) * sx, y: (q.y - y) * sy, w: q.w * sx, h: q.h * sy });
    const toRect = (q: NormRect): NormRect => ({ x: x + q.x / sx, y: y + q.y / sy, w: q.w / sx, h: q.h / sy });
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    for (const threshold of [220, 168]) {
      const found = analyze(data, c.width, c.height, toPixel(l), threshold, true);
      if (!found) continue;
      const bounds = toRect(found.bounds);
      if (bounds.w * bounds.h > W * H * 0.18) continue;
      const lobes = splitLobes(data, c.width, c.height, found);
      if (!lobes) continue;
      const blocked = barriers.filter((q) => q && overlap(q, box) > 0).map(toPixel);
      const ids = chooseLobes(lobes, toPixel(l), toPixel(m), blocked, v.source ?? '', v.cropConfirmed === true);
      if (!ids.length) continue;
      const selected = ids
        .map((i) => lobes[i]!)
        .sort((a, b) => {
          const dx = Math.abs(a.center[0] - b.center[0]);
          const dy = Math.abs(a.center[1] - b.center[1]);
          return dy > dx * 0.85 ? a.center[1] - b.center[1] : rtl ? b.center[0] - a.center[0] : a.center[0] - b.center[0];
        });
      const groups = selected.map((q) => ({
        rects: q.rects.map(toRect).filter((rr) => rr.w >= 16 && rr.h >= 10 && !placed.some((p) => overlap(p, rr) > 0.5)),
        bounds: toRect(q.bounds),
        letters: toRect(q.letters),
        ink: q.ink,
      }));
      if (groups.some((g) => !g.rects.length)) continue;
      const out = ctx.createImageData(c.width, c.height);
      const rgb = found.rgb;
      for (const q of selected) {
        for (let i = 0; i < q.pixels.length; i++) {
          if (q.pixels[i]) {
            const p = i * 4;
            out.data[p] = rgb[0];
            out.data[p + 1] = rgb[1];
            out.data[p + 2] = rgb[2];
            out.data[p + 3] = 255;
          }
        }
      }
      ctx.putImageData(out, 0, 0);
      return { canvas: c, box, groups };
    }
    return null;
  } catch {
    return null;
  }
}

export function sampleJoined(
  im: HTMLImageElement,
  part: MangaSamplePart,
  W: number,
  H: number,
  v: NormRect & { source?: string; cropConfirmed?: boolean },
  barriers: NormRect[] = [],
  placed: NormRect[] = [],
  rtl = true,
): JoinedSampleResult | null {
  if (!im || typeof im !== 'object') return null;
  const epoch = `${im.currentSrc || im.src}|${W}|${H}|${im.naturalWidth}|${im.naturalHeight}`;
  let memo = joinedMemo.get(im);
  if (!memo || memo.epoch !== epoch) {
    memo = { epoch, values: new Map() };
    joinedMemo.set(im, memo);
  }
  const key = JSON.stringify([part?.source, part?.letters, v.x, v.y, v.w, v.h, v.source, barriers, placed, rtl]);
  if (memo.values.has(key)) return memo.values.get(key) ?? null;
  const value = sampleJoinedUncached(im, part, W, H, v, barriers, placed, rtl);
  if (memo.values.size >= 24) {
    const oldest = memo.values.keys().next().value;
    if (oldest !== undefined) memo.values.delete(oldest);
  }
  if (value && [...memo.values.values()].filter(Boolean).length >= 8) {
    const first = [...memo.values.entries()].find(([, val]) => val);
    if (first) memo.values.delete(first[0]);
  }
  memo.values.set(key, value);
  return value;
}

export function sampleLocal(
  im: HTMLImageElement,
  part: MangaSamplePart,
  W: number,
  H: number,
  blockers: NormRect[] = [],
  strict = false,
): { canvas: HTMLCanvasElement; box: NormRect; bounds: NormRect; rects: NormRect[]; local: true } | null {
  if (!im?.naturalWidth || !W || !H || !part?.source) return null;
  const s = part.source;
  const l = part.letters ?? s;
  if (s.w < 4 || s.h < 5 || s.w * s.h > W * H * 0.15) return null;
  const gx = Math.max(s.w * 0.85, W * 0.07);
  const gy = Math.max(s.h * 0.95, H * 0.023);
  const x = Math.max(0, s.x - gx);
  const y = Math.max(0, s.y - gy);
  const r = Math.min(W, s.x + s.w + gx);
  const b = Math.min(H, s.y + s.h + gy);
  const box: NormRect = { x, y, w: r - x, h: b - y };
  try {
    const c = document.createElement('canvas');
    const sw = (box.w / W) * im.naturalWidth;
    const sh = (box.h / H) * im.naturalHeight;
    const sc = Math.min(1, 660 / Math.max(sw, sh));
    c.width = Math.max(16, Math.round(sw * sc));
    c.height = Math.max(16, Math.round(sh * sc));
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(im, (x / W) * im.naturalWidth, (y / H) * im.naturalHeight, sw, sh, 0, 0, c.width, c.height);
    const sx = c.width / box.w;
    const sy = c.height / box.h;
    const toPixel = (q: NormRect): NormRect => ({ x: (q.x - x) * sx, y: (q.y - y) * sy, w: q.w * sx, h: q.h * sy });
    const toRect = (q: NormRect): NormRect => ({ x: x + q.x / sx, y: y + q.y / sy, w: q.w / sx, h: q.h / sy });
    const found = localPixels(
      ctx.getImageData(0, 0, c.width, c.height).data,
      c.width,
      c.height,
      toPixel(l),
      toPixel(s),
      blockers.filter((q) => q && overlap(q, box) > 0).map(toPixel),
      strict,
    );
    if (!found) return null;
    const out = ctx.createImageData(c.width, c.height);
    out.data.set(found.replacement);
    ctx.putImageData(out, 0, 0);
    return {
      canvas: c,
      box,
      bounds: toRect(found.ink),
      rects: found.rects.map(toRect).filter((q) => q.w >= 16 && q.h >= 10),
      local: true,
    };
  } catch {
    return null;
  }
}
