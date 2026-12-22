// Gutter-aware reading order. Pure TypeScript — pixel geometry only, zero DOM.
import type { DetectedPanel, NormRect } from '../../core/types';

export const PANEL_VERSION = 4;

export interface PanelBoundary {
  axis: 'H' | 'V';
  x: number;
  y: number;
  slope: number;
  side: 0 | 1;
}

export interface PanelDiagonal {
  x: number;
  y: number;
  slope: number;
  side: 0 | 1;
}

export interface CvPanel extends NormRect {
  panelPath: string[];
  boundaries: PanelBoundary[];
  diagonal?: PanelDiagonal;
  framed?: boolean;
  inset?: boolean;
}

export interface PanelAssignable extends NormRect {
  letters?: NormRect | null;
}

export interface OrderableBubble extends NormRect {
  panelPath?: string[];
  linkGroup?: string | number | null;
  manual?: boolean;
}

interface GutterRun {
  start: number;
  end: number;
  size: number;
  score: number;
}

interface DiagonalCut {
  c: number;
  slope: number;
  score: number;
}

interface EdgeCut {
  c: number;
  slope: number;
  score: number;
  ratio: number;
  contrast: number;
}

interface ComponentBox {
  x: number;
  y: number;
  bw: number;
  bh: number;
  fill: number;
}

export function detectPanelsPixels(
  w: number,
  h: number,
  rgba: Uint8Array | Uint8ClampedArray,
): CvPanel[] {
  const scale = Math.min(1, 1080 / Math.max(w, h));
  const W = Math.max(1, Math.round(w * scale));
  const H = Math.max(1, Math.round(h * scale));
  const light = new Uint8Array(W * H);
  const dark = new Uint8Array(W * H);
  const lum = new Uint8Array(W * H);
  const rgb = new Uint32Array(W * H);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i =
        (Math.min(h - 1, Math.floor(((y + 0.5) * h) / H)) * w +
          Math.min(w - 1, Math.floor(((x + 0.5) * w) / W))) *
        4;
      const r = rgba[i] ?? 0;
      const g = rgba[i + 1] ?? 0;
      const b = rgba[i + 2] ?? 0;
      const lo = Math.min(r, g, b);
      const hi = Math.max(r, g, b);
      const idx = y * W + x;
      light[idx] = +(lo >= 177 && hi - lo < 76 && hi >= 220);
      dark[idx] = +(hi <= 43);
      lum[idx] = (r * 77 + g * 150 + b * 29) >> 8;
      rgb[idx] = (r << 16) | (g << 8) | b;
    }
  }

  const edgeH = new Uint8Array(W * H);
  const edgeV = new Uint8Array(W * H);
  const strokeH = new Uint8Array(W * H);
  const strokeV = new Uint8Array(W * H);

  const difference = (a: number, b: number): number =>
    Math.max(
      Math.abs((a >> 16) - (b >> 16)),
      Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)),
      Math.abs((a & 255) - (b & 255)),
    );

  const classify = (
    i: number,
    mid: number,
    neutral: boolean,
    d: number,
    edge: Uint8Array,
    stroke: Uint8Array,
  ): void => {
    const a = rgb[i - 2 * d]!;
    const b = rgb[i + 2 * d]!;
    const ac = difference(a, mid);
    const bc = difference(b, mid);
    const ab = difference(a, b);
    edge[i] = +(ab >= 47 || (neutral && ac >= 36 && bc >= 36));
    stroke[i] = +(edge[i] && neutral && Math.max(ac, bc) >= 36);
  };

  for (let y = 3; y < H - 3; y++) {
    for (let x = 3; x < W - 3; x++) {
      const i = y * W + x;
      const mid = rgb[i]!;
      const neutral = lum[i]! < 78 || light[i]! === 1;
      classify(i, mid, neutral, W, edgeH, strokeH);
      classify(i, mid, neutral, 1, edgeV, strokeV);
    }
  }

  const out: CvPanel[] = [];

  const gutter = (
    x: number,
    y: number,
    bw: number,
    bh: number,
    horiz: boolean,
  ): GutterRun | null => {
    const len = horiz ? bh : bw;
    const span = horiz ? bw : bh;
    const skip = Math.max(12, Math.round(len * 0.13), Math.round((horiz ? H : W) * 0.095));
    const margin = Math.max(3, Math.round(span * 0.065));
    let best: GutterRun | null = null;
    if (len <= skip * 2 || span <= margin * 2 + 10) return null;

    const scan = (mask: Uint8Array, threshold: number, kind: 'light' | 'dark'): void => {
      const ratio = (p: number): number => {
        let n = 0;
        let total = 0;
        for (let q = margin; q < span - margin; q += 2) {
          n += mask[horiz ? (y + p) * W + x + q : (y + q) * W + x + p]!;
          total++;
        }
        return n / Math.max(1, total);
      };
      let start = -1;
      let sum = 0;
      const finish = (end: number): void => {
        if (start < 0) return;
        const size = end - start;
        const mean = sum / size;
        const probe = Math.max(4, Math.min(14, Math.round(len * 0.025)));
        if (
          (size >= Math.max(kind === 'dark' ? 3 : 2, Math.round(len * 0.003)) ||
            (kind === 'light' && size === 1 && mean >= 0.91)) &&
          size <= len * 0.115
        ) {
          let a = 0;
          let b = 0;
          let c = 0;
          for (let d = 2; d <= probe; d += 2) {
            a += ratio(Math.max(0, start - d));
            b += ratio(Math.min(len - 1, end + d - 1));
            c++;
          }
          a /= c;
          b /= c;
          const contrast = mean - Math.max(a, b);
          if (contrast >= (size === 1 ? 0.4 : kind === 'dark' ? 0.24 : mean < 0.92 ? 0.3 : 0.19)) {
            const score = mean * 1.6 + contrast + Math.min(size / len, 0.035) * 12 + (kind === 'light' ? 0.1 : 0);
            if (!best || score > best.score) best = { start, end, size, score };
          }
        }
        start = -1;
        sum = 0;
      };
      for (let p = skip; p < len - skip; p++) {
        const r = ratio(p);
        if (r >= threshold) {
          if (start < 0) start = p;
          sum += r;
        } else {
          finish(p);
        }
      }
      finish(len - skip);
    };

    scan(light, 0.88, 'light');
    scan(dark, 0.965, 'dark');

    if (!best) {
      const ratio = (mask: Uint8Array, p: number): number => {
        let n = 0;
        let total = 0;
        for (let q = margin; q < span - margin; q += 2) {
          n += mask[horiz ? (y + p) * W + x + q : (y + q) * W + x + p]!;
          total++;
        }
        return n / Math.max(1, total);
      };
      let start = -1;
      let sum = 0;
      const finish = (end: number): void => {
        if (start < 0) return;
        const size = end - start;
        const mean = sum / size;
        if (size >= 2 && size <= len * 0.075) {
          const reach = Math.max(3, Math.round(len * 0.013));
          let a = 0;
          let b = 0;
          for (let q = 1; q <= reach; q++) {
            if (start - q >= 0) a = Math.max(a, ratio(dark, start - q));
            if (end + q - 1 < len) b = Math.max(b, ratio(dark, end + q - 1));
          }
          if (a >= 0.72 && b >= 0.72) {
            const score = mean + a + b;
            if (!best || score > best.score) best = { start, end, size, score };
          }
        }
        start = -1;
        sum = 0;
      };
      for (let p = skip; p < len - skip; p++) {
        const r = ratio(light, p);
        if (r >= 0.72) {
          if (start < 0) start = p;
          sum += r;
        } else {
          finish(p);
        }
      }
      finish(len - skip);
    }
    return best;
  };

  const diagonal = (x: number, y: number, bw: number, bh: number): DiagonalCut | null => {
    if (bw < W * 0.4 || bh < H * 0.16 || bh > H * 0.68) return null;
    const margin = Math.max(4, Math.round(bh * 0.065));
    const start = Math.round(bw * 0.15);
    const end = Math.round(bw * 0.85);
    let best: DiagonalCut | null = null;
    const ratio = (c: number, s: number, offset: number): number => {
      let n = 0;
      let total = 0;
      for (let q = margin; q < bh - margin; q += 3) {
        const px = Math.round(c + (q - bh / 2) * s + offset);
        if (px < 2 || px >= bw - 2) return 0;
        total++;
        n += light[(y + q) * W + x + px]!;
      }
      return n / Math.max(1, total);
    };
    for (let k = -13; k <= 13; k++) {
      if (Math.abs(k) < 3) continue;
      const slope = k * 0.035;
      for (let c = start; c < end; c += 2) {
        if (c - (bh / 2) * Math.abs(slope) < bw * 0.1 || c + (bh / 2) * Math.abs(slope) > bw * 0.9) {
          continue;
        }
        const r = ratio(c, slope, 0);
        if (r < 0.91) continue;
        let a = 0;
        let b = 0;
        for (const d of [4, 7, 10]) {
          a += ratio(c, slope, -d);
          b += ratio(c, slope, d);
        }
        a /= 3;
        b /= 3;
        const contrast = r - Math.max(a, b);
        if (contrast < 0.27 || Math.max(ratio(c, slope, -1), ratio(c, slope, 1)) < 0.87) continue;
        const score = r + contrast;
        if (!best || score > best.score) best = { c, slope, score };
      }
    }
    return best;
  };

  const edgeCut = (
    x: number,
    y: number,
    bw: number,
    bh: number,
    horiz: boolean,
  ): EdgeCut | null => {
    const len = horiz ? bh : bw;
    const span = horiz ? bw : bh;
    const whole = horiz ? H : W;
    const skip = Math.max(
      15,
      Math.round(len * (horiz ? 0.095 : 0.15)),
      Math.round(whole * (horiz ? 0.075 : 0.14)),
    );
    if (len <= 2 * skip + 5 || span < (horiz ? W : H) * 0.25) return null;
    const margin = Math.max(5, Math.round(span * 0.07));
    const mask = horiz ? edgeH : edgeV;
    const stroke = horiz ? strokeH : strokeV;

    interface Evidence {
      ratio: number;
      ink: number;
      distributed: number;
      run: number;
      ends: number;
    }

    const evidence = (
      c: number,
      slope: number,
      offset = 0,
      step = 3,
      pad = 1,
    ): Evidence | null => {
      let total = 0;
      let hits = 0;
      let ink = 0;
      let run = 0;
      let longest = 0;
      let miss = 0;
      const segments: [number, number, number] = [0, 0, 0];
      const counts: [number, number, number] = [0, 0, 0];
      const ends: [number, number] = [0, 0];
      const endsN: [number, number] = [0, 0];
      for (let q = margin; q < span - margin; q += step) {
        const p = Math.round(c + (q - span / 2) * slope + offset);
        if (p < 3 || p >= len - 3) return null;
        const i = horiz ? (y + p) * W + x + q : (y + q) * W + x + p;
        const delta = horiz ? W : 1;
        let a = 0;
        let b = 0;
        for (let t = -pad; t <= pad; t++) {
          a = Math.max(a, mask[i + t * delta]!);
          b = Math.max(b, stroke[i + t * delta]!);
        }
        const k = Math.min(2, Math.floor(((q - margin) * 3) / (span - margin * 2))) as 0 | 1 | 2;
        counts[k]++;
        segments[k] += a;
        total++;
        hits += a;
        ink += b;
        if (q < margin + (span - margin * 2) * 0.15) {
          ends[0] += a;
          endsN[0]++;
        }
        if (q > span - margin - (span - margin * 2) * 0.15) {
          ends[1] += a;
          endsN[1]++;
        }
        if (a) {
          run += miss + 1;
          miss = 0;
          if (run > longest) longest = run;
        } else if (++miss > 3) {
          run = 0;
          miss = 0;
        }
      }
      return {
        ratio: hits / Math.max(1, total),
        ink: ink / Math.max(1, total),
        distributed: Math.min(...segments.map((a, i) => a / Math.max(1, counts[i]!))),
        run: longest / Math.max(1, total),
        ends: Math.min(...ends.map((a, i) => a / Math.max(1, endsN[i]!))),
      };
    };

    let best: EdgeCut | null = null;
    const shortlist: Array<{ c: number; slope: number; score: number }> = [];
    const consider = (c: number, slope: number): void => {
      const shift = (Math.abs(slope) * span) / 2;
      if (c - shift < skip * 0.7 || c + shift > len - skip * 0.7) return;
      const r = evidence(c, slope, 0, 5, 1);
      if (!r || r.ratio < 0.7 || r.distributed < 0.48 || r.ink < 0.43) return;
      const score = r.ratio + r.ink * 0.45 + r.distributed * 0.2 + r.run * 0.12;
      if (shortlist.some((z) => Math.abs(z.c - c) < 4 && Math.abs(z.slope - slope) < 0.009 && z.score >= score)) {
        return;
      }
      shortlist.push({ c, slope, score });
      shortlist.sort((a, b) => b.score - a.score);
      if (shortlist.length > 12) shortlist.pop();
    };

    for (const slope of [0, -0.015, 0.015, -0.03, 0.03, -0.05, 0.05, -0.075, 0.075, -0.1, 0.1, -0.14, 0.14, -0.18, 0.18]) {
      for (let c = skip; c < len - skip; c += 3) consider(c, slope);
    }

    for (const z of shortlist) {
      for (const ds of [-0.0075, 0, 0.0075]) {
        for (let dc = -2; dc <= 2; dc++) {
          const c = z.c + dc;
          const slope = z.slope + ds;
          const r = evidence(c, slope, 0, 2, 1);
          if (
            !r ||
            r.ratio < (horiz ? 0.75 : 0.83) ||
            r.distributed < 0.54 ||
            r.ink < (horiz ? 0.5 : 0.65) ||
            r.run < 0.35 ||
            r.ends < (horiz ? 0.45 : 0.68)
          ) {
            continue;
          }
          const a = evidence(c, slope, -8, 3, 1);
          const b = evidence(c, slope, 8, 3, 1);
          if (!a || !b) continue;
          const contrast = r.ratio - (a.ratio + b.ratio) / 2;
          const nearby = [-24, -15, 15, 24]
            .map((offset) => evidence(c, slope, offset, 5, 1))
            .filter((ev): ev is Evidence => ev !== null);
          if (nearby.filter((ev) => ev.ratio >= r.ratio - 0.12 && ev.ink >= r.ink - 0.12).length >= 2) {
            continue;
          }
          if (contrast < 0.29 || r.ratio - Math.min(a.ratio, b.ratio) < 0.35 || (r.ratio < 0.84 && contrast < 0.4)) {
            continue;
          }
          const score =
            r.ratio + r.ink * 0.4 + r.distributed * 0.2 + contrast * 0.75 + r.run * 0.1 - Math.abs(slope) * 0.3;
          if (!best || score > best.score) best = { c, slope, score, ratio: r.ratio, contrast };
        }
      }
    }
    return best;
  };

  const components = (): ComponentBox[] => {
    let border = 0;
    let total = 0;
    for (let x = 0; x < W; x++) {
      border += light[x]! + light[(H - 1) * W + x]!;
      total += 2;
    }
    for (let y = 0; y < H; y++) {
      border += light[y * W]! + light[y * W + W - 1]!;
      total += 2;
    }
    if (border / Math.max(1, total) < 0.7) return [];
    const n = W * H;
    const seen = new Uint8Array(n);
    const queue = new Int32Array(n);
    let head = 0;
    let tail = 0;
    const add = (i: number): void => {
      if (light[i] && !seen[i]) {
        seen[i] = 1;
        queue[tail++] = i;
      }
    };
    for (let x = 0; x < W; x++) {
      add(x);
      add((H - 1) * W + x);
    }
    for (let y = 0; y < H; y++) {
      add(y * W);
      add(y * W + W - 1);
    }
    while (head < tail) {
      const i = queue[head++]!;
      const x = i % W;
      const y = (i / W) | 0;
      if (x) add(i - 1);
      if (x < W - 1) add(i + 1);
      if (y) add(i - W);
      if (y < H - 1) add(i + W);
    }
    const dist = new Uint16Array(n);
    for (let i = 0; i < n; i++) dist[i] = seen[i] ? 0 : 32760;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (dist[i]) dist[i] = Math.min(dist[i]!, x ? dist[i - 1]! + 1 : 1, y ? dist[i - W]! + 1 : 1);
      }
    }
    for (let y = H - 1; y >= 0; y--) {
      for (let x = W - 1; x >= 0; x--) {
        const i = y * W + x;
        if (dist[i]) {
          dist[i] = Math.min(dist[i]!, x < W - 1 ? dist[i + 1]! + 1 : 1, y < H - 1 ? dist[i + W]! + 1 : 1);
        }
      }
    }
    const variants: ComponentBox[][] = [];
    for (const rad of [Math.max(2, Math.round(H * 0.005)), Math.max(3, Math.round(H * 0.009))]) {
      const used = new Uint8Array(n);
      const result: ComponentBox[] = [];
      for (let i = 0; i < n; i++) {
        if (used[i] || dist[i]! <= rad) continue;
        let x0 = W;
        let y0 = H;
        let x1 = 0;
        let y1 = 0;
        head = 0;
        tail = 0;
        used[i] = 1;
        queue[tail++] = i;
        const push = (j: number): void => {
          if (!used[j] && dist[j]! > rad) {
            used[j] = 1;
            queue[tail++] = j;
          }
        };
        while (head < tail) {
          const j = queue[head++]!;
          const x = j % W;
          const y = (j / W) | 0;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
          if (x) push(j - 1);
          if (x < W - 1) push(j + 1);
          if (y) push(j - W);
          if (y < H - 1) push(j + W);
        }
        const bw = x1 - x0 + 1;
        const bh = y1 - y0 + 1;
        const fill = tail / (bw * bh);
        if (bw < W * 0.14 || bh < H * 0.08 || tail < n * 0.017 || fill < 0.46) continue;
        x0 = Math.max(0, x0 - rad);
        y0 = Math.max(0, y0 - rad);
        x1 = Math.min(W - 1, x1 + rad);
        y1 = Math.min(H - 1, y1 + rad);
        result.push({ x: x0, y: y0, bw: x1 - x0 + 1, bh: y1 - y0 + 1, fill });
      }
      variants.push(result);
    }
    const v0 = variants[0]!;
    const v1 = variants[1]!;
    return v1.length > v0.length && v1.length <= 20 ? v1 : v0;
  };

  const overlapArea = (a: ComponentBox, b: ComponentBox): number =>
    Math.max(0, Math.min(a.x + a.bw, b.x + b.bw) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.bh, b.y + b.bh) - Math.max(a.y, b.y));

  const paths = (
    items: ComponentBox[],
    path: string[] = [],
  ): Array<ComponentBox & { path: string[] }> => {
    if (items.length === 1) return [{ ...items[0]!, path }];
    for (const axis of ['H', 'V'] as const) {
      const p: 'y' | 'x' = axis === 'H' ? 'y' : 'x';
      const q: 'bh' | 'bw' = axis === 'H' ? 'bh' : 'bw';
      const sc = axis === 'H' ? H : W;
      const ordered = items.slice().sort((a, b) => a[p] - b[p]);
      let cut = 0;
      let score = -Infinity;
      let right = 0;
      for (let i = 1; i < ordered.length; i++) {
        right = Math.max(right, ordered[i - 1]![p] + ordered[i - 1]![q]);
        const sep = ordered[i]![p] - right;
        if (sep >= -sc * 0.025 && sep > score) {
          cut = i;
          score = sep;
        }
      }
      if (cut) {
        return paths(ordered.slice(0, cut), path.concat(`${axis}0`)).concat(
          paths(ordered.slice(cut), path.concat(`${axis}1`)),
        );
      }
    }
    const remain = items.slice().sort((a, b) => a.y - b.y);
    const result: Array<ComponentBox & { path: string[] }> = [];
    let row = 0;
    while (remain.length) {
      const a = remain.shift()!;
      const r: ComponentBox[] = [a];
      for (let i = remain.length - 1; i >= 0; i--) {
        const b = remain[i]!;
        if (
          Math.abs(a.y - b.y) <= H * 0.08 &&
          Math.min(a.x + a.bw, b.x + b.bw) - Math.max(a.x, b.x) < Math.min(a.bw, b.bw) * 0.2
        ) {
          r.push(...remain.splice(i, 1));
        }
      }
      r.sort((a, b) => a.x - b.x);
      r.forEach((b, i) => result.push({ ...b, path: path.concat(`H${row}`, `V${i}`) }));
      row++;
    }
    return result;
  };

  const boxes = components();

  const split = (
    x: number,
    y: number,
    bw: number,
    bh: number,
    path: string[],
    depth: number,
    boundaries: PanelBoundary[] = [],
    allowEdges = true,
  ): void => {
    const leaf = (): void => {
      out.push({ x: x / W, y: y / H, w: bw / W, h: bh / H, panelPath: path, boundaries });
    };
    if (depth >= 6 || out.length >= 35 || bw < W * 0.16 || bh < H * 0.11) {
      leaf();
      return;
    }
    const gh = gutter(x, y, bw, bh, true);
    const gv = gutter(x, y, bw, bh, false);
    const spread = depth === 0 && W / H > 1.3 && gv && Math.abs((gv.start + gv.end) / 2 - bw / 2) < bw * 0.075;
    if (gh && !spread) {
      split(x, y, bw, gh.start, path.concat('H0'), depth + 1, boundaries, allowEdges);
      split(x, y + gh.end, bw, bh - gh.end, path.concat('H1'), depth + 1, boundaries, allowEdges);
    } else if (gv) {
      split(x, y, gv.start, bh, path.concat('V0'), depth + 1, boundaries, allowEdges);
      split(x + gv.end, y, bw - gv.end, bh, path.concat('V1'), depth + 1, boundaries, allowEdges);
    } else {
      const ownFrame = boxes.some(
        (b) =>
          b.fill > 0.965 &&
          b.bw * b.bh < W * H * 0.53 &&
          Math.abs(b.x - x) < W * 0.07 &&
          Math.abs(b.y - y) < H * 0.06 &&
          Math.abs(b.bw - bw) < W * 0.12 &&
          Math.abs(b.bh - bh) < H * 0.1,
      );
      const large = allowEdges && !ownFrame && bw * bh >= W * H * 0.18;
      const eh = large ? edgeCut(x, y, bw, bh, true) : null;
      const ev = large ? edgeCut(x, y, bw, bh, false) : null;
      const useH = Boolean(eh && (!ev || eh.score >= ev.score - 0.18));
      const e = useH ? eh : ev;
      if (e) {
        const span = useH ? bw : bh;
        const lo = Math.max(1, Math.floor(e.c - (Math.abs(e.slope) * span) / 2 - 2));
        const hi = Math.min((useH ? bh : bw) - 1, Math.ceil(e.c + (Math.abs(e.slope) * span) / 2 + 2));
        const axis: 'H' | 'V' = useH ? 'H' : 'V';
        const line = useH
          ? { axis, x: (x + bw / 2) / W, y: (y + e.c) / H, slope: (e.slope * W) / H }
          : { axis, x: (x + e.c) / W, y: (y + bh / 2) / H, slope: (e.slope * H) / W };
        if (useH) {
          split(x, y, bw, hi, path.concat('H0'), depth + 1, boundaries.concat({ ...line, side: 0 }), allowEdges);
          split(x, y + lo, bw, bh - lo, path.concat('H1'), depth + 1, boundaries.concat({ ...line, side: 1 }), allowEdges);
        } else {
          split(x, y, hi, bh, path.concat('V0'), depth + 1, boundaries.concat({ ...line, side: 0 }), allowEdges);
          split(x + lo, y, bw - lo, bh, path.concat('V1'), depth + 1, boundaries.concat({ ...line, side: 1 }), allowEdges);
        }
        return;
      }
      const d = diagonal(x, y, bw, bh);
      if (d) {
        const c = x + d.c;
        const t = c - (d.slope * bh) / 2;
        const b = c + (d.slope * bh) / 2;
        const divider = { x: c / W, y: (y + bh / 2) / H, slope: (d.slope * H) / W };
        const rightEdge = Math.min(x + bw, Math.max(t, b));
        const leftEdge = Math.max(x, Math.min(t, b));
        out.push({
          x: x / W,
          y: y / H,
          w: (rightEdge - x) / W,
          h: bh / H,
          panelPath: path.concat('V0'),
          boundaries,
          diagonal: { ...divider, side: 0 },
        });
        out.push({
          x: leftEdge / W,
          y: y / H,
          w: (x + bw - leftEdge) / W,
          h: bh / H,
          panelPath: path.concat('V1'),
          boundaries,
          diagonal: { ...divider, side: 1 },
        });
      } else {
        leaf();
      }
    }
  };

  const coverage = boxes.reduce((s, b) => s + b.bw * b.bh, 0) / (W * H);
  const nested = boxes.some(
    (a) => a.bw * a.bh > W * H * 0.6 && boxes.some((b) => a !== b && overlapArea(a, b) > b.bw * b.bh * 0.88),
  );
  const mostlySeparate = boxes.every((a) =>
    boxes.every((b) => a === b || overlapArea(a, b) < Math.min(a.bw * a.bh, b.bw * b.bh) * 0.2),
  );

  if (boxes.length >= 2 && boxes.length <= 20 && coverage >= 0.55 && mostlySeparate) {
    for (const b of paths(boxes)) {
      if (b.bw * b.bh > W * H * 0.25 && b.fill < 0.965) {
        split(b.x, b.y, b.bw, b.bh, b.path, 0, [], true);
      } else {
        out.push({ x: b.x / W, y: b.y / H, w: b.bw / W, h: b.bh / H, panelPath: b.path, boundaries: [] });
      }
    }
  } else if (nested) {
    const ordered = boxes.slice().sort((a, b) => b.bw * b.bh - a.bw * a.bh);
    ordered.forEach((b, i) =>
      out.push({
        x: b.x / W,
        y: b.y / H,
        w: b.bw / W,
        h: b.bh / H,
        panelPath: [`H${i}`],
        inset: i > 0,
        boundaries: [],
      }),
    );
  } else if (boxes.length === 1 && coverage > 0.6) {
    const b = boxes[0]!;
    split(b.x, b.y, b.bw, b.bh, [], 0);
  } else {
    split(0, 0, W, H, [], 0);
  }

  // Recover a row of adjacent framed panels even if merged with artwork below.
  if (W / H <= 1.3 && !nested && W >= 160 && H >= 220 && out.some((p) => p.w >= 0.8 && p.h >= 0.19)) {
    const sh = new Uint8Array(W * H);
    const sv = new Uint16Array((H + 1) * W);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        let a = 0;
        let b = 0;
        for (let d = -2; d <= 2; d++) {
          if (y + d >= 0 && y + d < H) a |= strokeH[i + d * W]!;
          if (x + d >= 0 && x + d < W) b |= strokeV[i + d]!;
        }
        sh[i] = a;
        sv[(y + 1) * W + x] = sv[y * W + x]! + b;
      }
    }
    const hRatio = (y: number, l = Math.round(W * 0.07), r = Math.round(W * 0.93)): number => {
      let n = 0;
      for (let x = l; x < r; x++) n += sh[y * W + x]!;
      return n / Math.max(1, r - l);
    };
    const peaks = (
      values: number[],
      threshold: number,
      radius: number,
    ): Array<{ p: number; v: number }> => {
      const chosen: Array<{ p: number; v: number }> = [];
      const sorted = values
        .map((v, p) => ({ p, v }))
        .filter((z) => z.v >= threshold)
        .sort((a, b) => b.v - a.v);
      for (const z of sorted) {
        if (!chosen.some((q) => Math.abs(q.p - z.p) < radius)) chosen.push(z);
      }
      return chosen.sort((a, b) => a.p - b.p);
    };
    const hs = Array.from({ length: H }, (_, y) => (y < 4 || y >= H - 4 ? 0 : hRatio(y)));
    const rows = peaks(hs, 0.57, Math.max(8, Math.round(H * 0.018))).filter((z) => {
      const d = Math.round(H * 0.012);
      return z.v - Math.max(hs[Math.max(0, z.p - d)]!, hs[Math.min(H - 1, z.p + d)]!) >= 0.12;
    });
    interface RowCandidate {
      top: number;
      bot: number;
      cuts: Array<{ p: number; v: number }>;
      score: number;
    }
    const candidates: RowCandidate[] = [];
    const singleRows: RowCandidate[] = [];
    const owner = (x: number, y: number): CvPanel | undefined =>
      out
        .filter((p) => x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h)
        .sort((a, b) => a.w * a.h - b.w * b.h)[0];

    for (let i = 0; i < rows.length; i++) {
      for (let j = i + 1; j < rows.length; j++) {
        const a = rows[i]!;
        const b = rows[j]!;
        const top = a.p;
        const bot = b.p;
        const len = bot - top;
        if (len < H * 0.12 || len > H * 0.59) continue;
        if (Math.min(a.v, b.v) < 0.57 || Math.max(a.v, b.v) < 0.74) continue;
        const middle = owner(0.5, (top + bot) / (2 * H));
        if (!middle || middle.w < 0.8 || middle.h <= len / H + 0.07) continue;
        const inset = Math.max(2, Math.round(len * 0.018));
        const ratio = (x: number, t = top + inset, u = bot - inset): number =>
          (sv[u * W + x]! - sv[t * W + x]!) / Math.max(1, u - t);
        const v = Array.from({ length: W }, (_, x) => (x < 3 || x >= W - 3 ? 0 : ratio(x)));
        const vs = peaks(v, 0.73, Math.max(7, Math.round(W * 0.025))).filter((z) => {
          const d = Math.max(9, Math.round(W * 0.019));
          const l = v[Math.max(0, z.p - d)]!;
          const r = v[Math.min(W - 1, z.p + d)]!;
          if (z.v - (l + r) / 2 < 0.24) return false;
          const t = top + inset;
          const u = bot - inset;
          const k = Math.round((u - t) * 0.24);
          return ratio(z.p, t, t + k) >= 0.58 && ratio(z.p, u - k, u) >= 0.58;
        });
        const left = vs.filter((z) => z.p < W * 0.115).sort((a, b) => b.v - a.v)[0];
        const right = vs.filter((z) => z.p > W * 0.885).sort((a, b) => b.v - a.v)[0];
        if (!left || !right) continue;
        const interior = vs.filter((z) => z.p > left.p + W * 0.13 && z.p < right.p - W * 0.13);
        if (interior.length > 5) continue;
        const cuts = [left, ...interior, right].sort((a, b) => a.p - b.p);
        if (cuts.some((z, k) => k > 0 && z.p - cuts[k - 1]!.p < W * 0.13)) continue;
        if (
          cuts.slice(1).some((z, k) => {
            const l = cuts[k]!.p + 5;
            const r = z.p - 5;
            return hRatio(top, l, r) < 0.4 || hRatio(bot, l, r) < 0.36;
          })
        ) {
          continue;
        }
        if (interior.length === 1 && (a.v < 0.79 || b.v < 0.79 || interior[0]!.v < 0.87)) continue;
        const score = a.v + b.v + cuts.reduce((s, z) => s + z.v, 0) / cuts.length + interior.length * 0.08;
        const centers = cuts
          .slice(1)
          .map((z, k) => owner((z.p + cuts[k]!.p) / (2 * W), (top + bot) / (2 * H)));
        if (
          interior.length &&
          centers.every((p) => p && p === centers[0]) &&
          centers[0] &&
          centers[0].w >= 0.8 &&
          centers[0].h > len / H + 0.07
        ) {
          candidates.push({ top, bot, cuts, score });
        } else if (!interior.length && a.v >= 0.6 && b.v >= 0.75 && left.v >= 0.86 && right.v >= 0.86) {
          singleRows.push({ top, bot, cuts, score });
        }
      }
    }

    if (candidates.length) {
      const accepted: RowCandidate[] = [];
      const accept = (z: RowCandidate): void => {
        if (!accepted.some((q) => Math.min(q.bot, z.bot) - Math.max(q.top, z.top) > 0)) {
          accepted.push(z);
        }
      };
      candidates.sort((a, b) => b.score - a.score).forEach(accept);
      singleRows.sort((a, b) => b.score - a.score).forEach(accept);
      accepted.sort((a, b) => a.top - b.top);
      const old = out.slice();
      out.length = 0;
      let cursor = 0;
      let row = 0;
      const rest = (top: number, bot: number): void => {
        if (bot - top < H * 0.065) return;
        const y0 = top / H;
        const y1 = bot / H;
        const ps = old.filter((p) => Math.min(p.y + p.h, y1) - Math.max(p.y, y0) > 0.05);
        const clipped = ps.map((p) => ({
          ...p,
          y: Math.max(p.y, y0),
          h: Math.min(p.y + p.h, y1) - Math.max(p.y, y0),
          panelPath: [`H${row}`, ...p.panelPath],
        }));
        if (clipped.length) out.push(...clipped);
        else out.push({ x: 0, y: y0, w: 1, h: y1 - y0, panelPath: [`H${row}`], boundaries: [] });
        row++;
      };
      for (const z of accepted) {
        rest(cursor, z.top);
        const top = z.top / H;
        const bot = z.bot / H;
        for (let k = 1; k < z.cuts.length; k++) {
          const left = z.cuts[k - 1]!.p / W;
          const right = z.cuts[k]!.p / W;
          out.push({
            x: left,
            y: top,
            w: right - left,
            h: bot - top,
            panelPath: [`H${row}`, `V${k - 1}`],
            boundaries: [],
            framed: true,
          });
        }
        row++;
        cursor = Math.max(cursor, z.bot);
      }
      rest(cursor, H);
    }
  }

  return out;
}

function comparePaths(a: { panelPath?: string[] }, b: { panelPath?: string[] }, rtl: boolean): number {
  const p = a.panelPath ?? [];
  const q = b.panelPath ?? [];
  for (let k = 0; k < Math.min(p.length, q.length); k++) {
    const pk = p[k]!;
    const qk = q[k]!;
    if (pk !== qk) {
      if (pk[0] !== qk[0]) return 0;
      return (Number(pk.slice(1)) - Number(qk.slice(1))) * (pk[0] === 'V' && rtl ? -1 : 1);
    }
  }
  return p.length - q.length;
}

export function assignPanels<T extends PanelAssignable>(
  bubbles: T[],
  panels: CvPanel[],
): Array<T & { panelPath: string[] }> {
  return bubbles.map((b) => {
    let best: CvPanel | null = null;
    let score = -Infinity;
    const r: NormRect = b.letters && b.letters.w > 0 && b.letters.h > 0 ? b.letters : b;
    for (const p of panels) {
      const ox = Math.max(0, Math.min(r.x + r.w, p.x + p.w) - Math.max(r.x, p.x));
      const oy = Math.max(0, Math.min(r.y + r.h, p.y + p.h) - Math.max(r.y, p.y));
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      const inside = cx >= p.x && cx <= p.x + p.w && cy >= p.y && cy <= p.y + p.h;
      const dist = Math.hypot(cx - (p.x + p.w / 2), cy - (p.y + p.h / 2));
      const d = p.diagonal;
      const wrong =
        Boolean(d && (cx > d.x + (cy - d.y) * d.slope ? 1 : 0) !== d.side) ||
        p.boundaries.some(
          (v) =>
            ((v.axis === 'H' ? cy > v.y + (cx - v.x) * v.slope : cx > v.x + (cy - v.y) * v.slope)
              ? 1
              : 0) !== v.side,
        );
      const s =
        (ox * oy) / Math.max(1e-7, r.w * r.h) +
        (inside ? 0.12 : 0) -
        dist * 0.001 -
        (wrong ? 1.5 : 0) +
        (p.inset && inside ? 0.25 : 0);
      if (s > score) {
        best = p;
        score = s;
      }
    }
    return { ...b, panelPath: best ? best.panelPath : [] };
  });
}

function orderRows<T extends NormRect>(items: T[], rtl: boolean): T[] {
  const pending = items.slice().sort((a, b) => a.y - b.y || (a.x - b.x) * (rtl ? -1 : 1));
  const out: T[] = [];
  while (pending.length) {
    const a = pending.shift()!;
    const row: T[] = [a];
    for (let i = pending.length - 1; i >= 0; i--) {
      const b = pending[i]!;
      const ov = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      const xov = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      if (
        xov <= Math.min(a.w, b.w) * 0.12 &&
        ov >= Math.min(a.h, b.h) * 0.32 &&
        Math.abs(a.y - b.y) <= Math.max(0.018, Math.min(a.h, b.h) * 0.9)
      ) {
        row.push(...pending.splice(i, 1));
      }
    }
    row.sort((a, b) => (a.x - b.x) * (rtl ? -1 : 1) || a.y - b.y);
    out.push(...row);
  }
  return out;
}

export function orderBubbles<T extends OrderableBubble>(bubbles: T[], rtl = false): T[] {
  const linked = new Map<string, T[]>();
  const blocks: Array<{ anchor: T; members: T[] }> = [];

  for (const b of bubbles) {
    if (b.linkGroup !== null && b.linkGroup !== undefined && b.linkGroup !== '' && !b.manual) {
      const key = JSON.stringify([b.panelPath ?? [], b.linkGroup]);
      const list = linked.get(key);
      if (list) list.push(b);
      else linked.set(key, [b]);
    } else {
      blocks.push({ anchor: b, members: [b] });
    }
  }

  for (const group of linked.values()) {
    const members = orderRows(group, rtl);
    blocks.push({ anchor: members[0]!, members });
  }

  type GroupBlock = T & { members: T[] };
  const groups = new Map<string, GroupBlock[]>();
  for (const block of blocks) {
    const k = (block.anchor.panelPath ?? []).join('/');
    const item: GroupBlock = { ...block.anchor, members: block.members };
    const list = groups.get(k);
    if (list) list.push(item);
    else groups.set(k, [item]);
  }

  const ordered = [...groups.values()].sort((a, b) => comparePaths(a[0]!, b[0]!, rtl));
  const out: T[] = [];
  for (const items of ordered) {
    for (const block of orderRows(items, rtl)) out.push(...block.members);
  }
  return out;
}

/** Map full-fidelity `CvPanel[]` to the frozen `DetectedPanel[]` contract in `src/core/types.ts`. */
export function toDetectedPanels(panels: CvPanel[]): DetectedPanel[] {
  return panels.map((p) => {
    const out: DetectedPanel = { x: p.x, y: p.y, w: p.w, h: p.h };
    if (p.diagonal) out.diagonal = true;
    if (p.framed) out.framed = true;
    if (p.inset) out.inset = true;
    return out;
  });
}
