// Local text-first balloon detection. Pure TypeScript — zero DOM, no OCR/ML/network.
import type { DetectedBubble, NormRect } from '../../core/types';

export const DETECTOR_VERSION = 12;

export interface DetectOptions {
  manga?: boolean;
}

export interface CvBubble extends NormRect {
  manual: boolean;
  source: string;
  split: boolean;
  linkGroup: string | null;
  lineBoxes: NormRect[];
  letters: NormRect | null;
  vertical?: boolean;
  panelPath?: string[];
}

interface Box {
  x: number;
  y: number;
  x2: number;
  y2: number;
  w: number;
  h: number;
  area: number;
}

interface Glyph extends Box {
  weight: number;
}

interface Line extends Box {
  font: number;
  chars: number;
  pieces: number;
}

interface TextGroup extends Line {
  last: Line;
  lines: number;
  lineBoxes: Line[];
}

interface Contour extends Box {
  outline: number;
  radius: number;
  split?: boolean;
  parentContour?: Contour;
}

interface FoundCandidate extends Box {
  letters: Box;
  lineBoxes?: Box[];
  font?: number;
  source: string;
  contour: Contour | null;
  chars: number;
  confidence: number;
  split?: boolean;
  linkGroup?: string;
}

const merge = (a: Box, b: Box): Box => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const x2 = Math.max(a.x2, b.x2);
  const y2 = Math.max(a.y2, b.y2);
  return { x, y, x2, y2, w: x2 - x, h: y2 - y, area: (a.area || 0) + (b.area || 0) };
};

const overlapBox = (a: Box, b: Box): number =>
  Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y, b.y));

const overlapNorm = (a: NormRect, b: NormRect): number =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

function detectPass(
  w: number,
  h: number,
  data: Uint8Array | Uint8ClampedArray,
  inverse = false,
): CvBubble[] {
  const n = w * h;
  const gray = new Uint8Array(n);
  const paper = new Uint8Array(n);
  const dark = new Uint8Array(n);
  const q = new Int32Array(n);
  const stride = w + 1;
  const integral = new Uint32Array((w + 1) * (h + 1));

  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const p = i * 4;
      const r = data[p] ?? 0;
      const g = data[p + 1] ?? 0;
      const b = data[p + 2] ?? 0;
      const l = (r * 77 + g * 150 + b * 29) >> 8;
      const lo = Math.min(r, g, b);
      const hi = Math.max(r, g, b);
      gray[i] = l;
      paper[i] = Number(
        (l >= 174 && lo >= 130 && hi - lo <= 100) ||
          (!inverse && l >= 181 && lo >= 105 && hi >= 195),
      );
      dark[i] = l <= 128 ? 1 : 0;
      row += paper[i]!;
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1]! + row;
    }
  }

  function bright(x: number, y: number, x2: number, y2: number): number {
    const ix = Math.max(0, Math.floor(x));
    const iy = Math.max(0, Math.floor(y));
    const ix2 = Math.min(w, Math.ceil(x2));
    const iy2 = Math.min(h, Math.ceil(y2));
    if (ix2 <= ix || iy2 <= iy) return 0;
    return (
      (integral[iy2 * stride + ix2]! -
        integral[iy * stride + ix2]! -
        integral[iy2 * stride + ix]! +
        integral[iy * stride + ix]!) /
      ((ix2 - ix) * (iy2 - iy))
    );
  }

  function components(mask: Uint8Array, eight: boolean, callback: (b: Box) => void): void {
    for (let i = 0; i < n; i++) {
      if (mask[i] !== 1) continue;
      let head = 0;
      let tail = 1;
      let x1 = i % w;
      let x2 = x1;
      let y1 = Math.floor(i / w);
      let y2 = y1;
      mask[i] = 2;
      q[0] = i;
      while (head < tail) {
        const p = q[head++]!;
        const x = p % w;
        const y = Math.floor(p / w);
        if (x < x1) x1 = x;
        if (x > x2) x2 = x;
        if (y < y1) y1 = y;
        if (y > y2) y2 = y;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if ((!dx && !dy) || (!eight && dx && dy) || x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h) {
              continue;
            }
            const j = p + dy * w + dx;
            if (mask[j] === 1) {
              mask[j] = 2;
              q[tail++] = j;
            }
          }
        }
      }
      callback({ x: x1, y: y1, x2: x2 + 1, y2: y2 + 1, w: x2 - x1 + 1, h: y2 - y1 + 1, area: tail });
    }
  }

  const maxH = Math.max(15, Math.min(54, Math.round(h * 0.033)));
  const minH = Math.max(3, Math.floor(h * 0.0024));
  const glyphs: Glyph[] = [];
  components(dark, true, (b) => {
    if (
      b.h < minH ||
      b.h > maxH ||
      b.w < 2 ||
      b.w > Math.min(w * 0.105, b.h * 6.2) ||
      b.w / b.h < 0.095 ||
      b.area < 4 ||
      b.area / (b.w * b.h) < 0.1 ||
      b.area / (b.w * b.h) > 0.96
    ) {
      return;
    }
    if (bright(b.x - b.h * 0.35, b.y - b.h * 0.25, b.x2 + b.h * 0.35, b.y2 + b.h * 0.25) < 0.5) {
      return;
    }
    glyphs.push({ ...b, weight: Math.max(1, Math.min(7, Math.round(b.w / (b.h * 0.83)))) });
  });

  // Group dark character-sized shapes along text baselines, not by white silhouettes.
  glyphs.sort((a, b) => a.x - b.x || a.y - b.y);
  // ponytail: cap glyph count at 10000 to bound union-find scan on dense ink pages.
  if (glyphs.length > 10000) glyphs.length = 10000;
  const parents = glyphs.map((_, i) => i);
  const find = (idx: number): number => {
    let i = idx;
    while (parents[i] !== i) {
      parents[i] = parents[parents[i]!]!;
      i = parents[i]!;
    }
    return i;
  };
  const union = (i: number, j: number): void => {
    const ri = find(i);
    const rj = find(j);
    if (ri !== rj) parents[rj] = ri;
  };

  for (let i = 0; i < glyphs.length; i++) {
    const a = glyphs[i]!;
    for (let j = i + 1; j < glyphs.length; j++) {
      const b = glyphs[j]!;
      const gap = b.x - a.x2;
      if (gap > maxH * 1.6) break;
      const mh = Math.max(a.h, b.h);
      const sh = Math.min(a.h, b.h);
      const ov = Math.min(a.y2, b.y2) - Math.max(a.y, b.y);
      if (mh > sh * 2.5 || gap > mh * 1.52 || gap < -Math.min(a.w, b.w) * 0.67 || ov < sh * 0.4 || Math.abs(a.y2 - b.y2) > mh * 0.52) {
        continue;
      }
      if (gap > 1 && bright(a.x2, Math.max(a.y, b.y), b.x, Math.min(a.y2, b.y2)) < 0.55) continue;
      union(i, j);
    }
  }

  const sets = new Map<number, Glyph[]>();
  for (let i = 0; i < glyphs.length; i++) {
    const k = find(i);
    const list = sets.get(k);
    if (list) list.push(glyphs[i]!);
    else sets.set(k, [glyphs[i]!]);
  }

  const lines: Line[] = [];
  for (const gs of sets.values()) {
    const chars = gs.reduce((sum, g) => sum + g.weight, 0);
    if (chars < 3) continue;
    const b = gs.reduce<Box>(merge, gs[0]!);
    const heights = gs.map((g) => g.h).sort((a, b) => a - b);
    const font = heights[Math.floor(heights.length / 2)]!;
    if (
      b.w < font * 1.55 ||
      b.w > w * 0.87 ||
      b.h > font * 2.2 ||
      b.area / (b.w * b.h) < 0.035 ||
      b.area / (b.w * b.h) > 0.63 ||
      bright(b.x - font * 0.23, b.y - font * 0.2, b.x2 + font * 0.23, b.y2 + font * 0.2) < 0.55
    ) {
      continue;
    }
    lines.push({ ...b, font, chars, pieces: gs.length });
  }

  // Join fragments of one printed line (word spaces, italics, punctuation).
  for (let i = 0; i < lines.length; i++) {
    let a = lines[i]!;
    for (let j = i + 1; j < lines.length; j++) {
      const b = lines[j]!;
      const fh = Math.max(a.font, b.font);
      const sh = Math.min(a.h, b.h);
      const vy = Math.min(a.y2, b.y2) - Math.max(a.y, b.y);
      const gap = Math.max(a.x, b.x) - Math.min(a.x2, b.x2);
      if (
        vy < sh * 0.56 ||
        Math.abs(a.y2 - b.y2) > fh * 0.58 ||
        gap > fh * 1.65 ||
        Math.max(a.font, b.font) > Math.min(a.font, b.font) * 2.1
      ) {
        continue;
      }
      if (gap > 1 && bright(Math.min(a.x2, b.x2), Math.max(a.y, b.y), Math.max(a.x, b.x), Math.min(a.y2, b.y2)) < 0.65) {
        continue;
      }
      const m = merge(a, b);
      if (m.w > w * 0.87 || m.h > fh * 2.35) continue;
      a = {
        ...m,
        font: (a.font * a.chars + b.font * b.chars) / (a.chars + b.chars),
        chars: a.chars + b.chars,
        pieces: a.pieces + b.pieces,
      };
      lines[i] = a;
      lines.splice(j, 1);
      j--;
    }
  }

  lines.sort((a, b) => a.y - b.y || a.x - b.x);
  const groups: TextGroup[] = [];
  for (const l of lines) {
    let best = -1;
    let score = Infinity;
    for (let k = 0; k < groups.length; k++) {
      const g = groups[k]!;
      const p = g.last;
      const gap = l.y - p.y2;
      const fh = Math.max(l.font, p.font);
      if (
        gap < -Math.min(l.h, p.h) * 0.28 ||
        gap > fh * 1.25 ||
        Math.max(l.font, p.font) > Math.min(l.font, p.font) * 1.8
      ) {
        continue;
      }
      const ox = Math.min(l.x2, p.x2) - Math.max(l.x, p.x);
      const cx = Math.abs((l.x + l.x2 - p.x - p.x2) / 2);
      if (ox < Math.min(l.w, p.w) * 0.35 && cx > fh * 1.9) continue;
      if (gap >= 2 && ox >= 3 && bright(Math.max(l.x, p.x), p.y2, Math.min(l.x2, p.x2), l.y) < 0.69) {
        continue;
      }
      const s = Math.max(0, gap) + cx * 0.22;
      if (s < score) {
        score = s;
        best = k;
      }
    }
    if (best < 0) {
      groups.push({ ...l, last: l, lines: 1, lineBoxes: [l] });
    } else {
      const g = groups[best]!;
      groups[best] = {
        ...merge(g, l),
        font: (g.font * g.lines + l.font) / (g.lines + 1),
        chars: g.chars + l.chars,
        pieces: g.pieces + l.pieces,
        last: l,
        lines: g.lines + 1,
        lineBoxes: [...g.lineBoxes, l],
      };
    }
  }

  // Second pass: bright enclosing component contours eroded to drop narrow tails.
  const original = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const j = i * 4;
    const r = data[j] ?? 0;
    const g = data[j + 1] ?? 0;
    const b = data[j + 2] ?? 0;
    const lo = Math.min(r, g, b);
    const hi = Math.max(r, g, b);
    const l = gray[i]!;
    original[i] =
      (l >= 204 && lo >= 174 && hi - lo < 90) || (!inverse && l >= 188 && lo >= 105 && hi >= 195)
        ? 1
        : 0;
  }

  const ii = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += original[y * w + x]!;
      ii[(y + 1) * stride + x + 1] = ii[y * stride + x + 1]! + row;
    }
  }

  const erode = (radius: number): Uint8Array => {
    if (!radius) return original.slice();
    const out = new Uint8Array(n);
    const side = 2 * radius + 1;
    const goal = side * side;
    for (let y = radius; y < h - radius; y++) {
      const lo = (y - radius) * stride;
      const hi = (y + radius + 1) * stride;
      for (let x = radius; x < w - radius; x++) {
        if (
          ii[hi + x + radius + 1]! -
            ii[lo + x + radius + 1]! -
            ii[hi + x - radius]! +
            ii[lo + x - radius]! ===
          goal
        ) {
          out[y * w + x] = 1;
        }
      }
    }
    return out;
  };

  const contours: Contour[] = [];
  const contourPass = (radius: number): void => {
    const mask = erode(radius);
    components(mask, false, (b) => {
      const ow = b.w + radius * 2;
      const oh = b.h + radius * 2;
      if (
        ow < Math.max(14, w * 0.021) ||
        oh < Math.max(10, h * 0.008) ||
        ow * oh < n * 0.00022 ||
        ow * oh > n * 0.19 ||
        ow / oh > 14 ||
        oh / ow > 3.9 ||
        b.area / (ow * oh) < (radius ? 0.065 : 0.28)
      ) {
        return;
      }
      const x = Math.max(0, b.x - radius);
      const y = Math.max(0, b.y - radius);
      const x2 = Math.min(w, b.x2 + radius);
      const y2 = Math.min(h, b.y2 + radius);
      const lx = new Int32Array(b.h).fill(w);
      const rx = new Int32Array(b.h).fill(-1);
      const ty = new Int32Array(b.w).fill(h);
      const by = new Int32Array(b.w).fill(-1);
      for (let j = 0; j < b.area; j++) {
        const idx = q[j]!;
        const xx = idx % w;
        const yy = Math.floor(idx / w);
        const rIdx = yy - b.y;
        const cIdx = xx - b.x;
        if (xx < lx[rIdx]!) lx[rIdx] = xx;
        if (xx > rx[rIdx]!) rx[rIdx] = xx;
        if (yy < ty[cIdx]!) ty[cIdx] = yy;
        if (yy > by[cIdx]!) by[cIdx] = yy;
      }
      let edges = 0;
      let hits = 0;
      const edge = (xx: number, yy: number, dx: number, dy: number): void => {
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) return;
        edges++;
        for (let k = radius + 1; k <= radius + 5; k++) {
          const a = xx + dx * k;
          const c = yy + dy * k;
          if (a >= 0 && a < w && c >= 0 && c < h && gray[c * w + a]! < 165) {
            hits++;
            break;
          }
        }
      };
      for (let rIdx = 1; rIdx < b.h - 1; rIdx += Math.max(1, Math.floor(b.h / 48))) {
        if (lx[rIdx]! < w) {
          edge(lx[rIdx]!, b.y + rIdx, -1, 0);
          edge(rx[rIdx]!, b.y + rIdx, 1, 0);
        }
      }
      for (let cIdx = 1; cIdx < b.w - 1; cIdx += Math.max(1, Math.floor(b.w / 48))) {
        if (ty[cIdx]! < h) {
          edge(b.x + cIdx, ty[cIdx]!, 0, -1);
          edge(b.x + cIdx, by[cIdx]!, 0, 1);
        }
      }
      contours.push({
        x,
        y,
        x2,
        y2,
        w: x2 - x,
        h: y2 - y,
        area: b.area,
        outline: hits / Math.max(1, edges),
        radius,
      });
    });
  };

  for (const r of [0, 2, 4, 6]) contourPass(r);

  const extra: Contour[] = [];
  for (const c of contours) {
    if (c.outline < 0.5 || c.w / c.h < 1.6) continue;
    const ins = groups
      .filter((g) => overlapBox(g, c) >= g.w * g.h * 0.94 && g.chars >= 4)
      .sort((a, b) => a.x - b.x);
    for (let j = 1; j < ins.length; j++) {
      const a = ins[j - 1]!;
      const b = ins[j]!;
      const gap = b.x - a.x2;
      const hh = Math.max(a.font, b.font);
      if (gap < hh * 0.85 || gap > c.w * 0.61 || Math.abs((a.y + a.y2 - b.y - b.y2) / 2) > Math.max(a.h, b.h) * 0.9) {
        continue;
      }
      const col = (x: number): number => {
        const lo = c.y * stride;
        const hi = c.y2 * stride;
        return ii[hi + x + 1]! - ii[lo + x + 1]! - ii[hi + x]! + ii[lo + x]!;
      };
      let at = -1;
      let low = Infinity;
      for (let x = Math.ceil(a.x2 + 1); x < Math.floor(b.x - 1); x++) {
        const v = col(x);
        if (v < low) {
          at = x;
          low = v;
        }
      }
      let peakA = 0;
      let peakB = 0;
      for (let x = a.x; x < a.x2; x++) peakA = Math.max(peakA, col(x));
      for (let x = b.x; x < b.x2; x++) peakB = Math.max(peakB, col(x));
      if (at < 0 || low > Math.min(peakA, peakB) * 0.68) continue;
      for (const [x, x2] of [
        [c.x, at],
        [at, c.x2],
      ] as const) {
        const width = x2 - x;
        if (width < 20) continue;
        let y1 = c.y;
        let y2 = c.y2;
        for (let yy = c.y; yy < c.y2; yy++) {
          const v =
            ii[(yy + 1) * stride + x2]! -
            ii[yy * stride + x2]! -
            ii[(yy + 1) * stride + x]! +
            ii[yy * stride + x]!;
          if (v >= width * 0.12) {
            y1 = yy;
            break;
          }
        }
        for (let yy = c.y2 - 1; yy >= y1; yy--) {
          const v =
            ii[(yy + 1) * stride + x2]! -
            ii[yy * stride + x2]! -
            ii[(yy + 1) * stride + x]! +
            ii[yy * stride + x]!;
          if (v >= width * 0.12) {
            y2 = yy + 1;
            break;
          }
        }
        if (y2 - y1 >= 10) {
          extra.push({
            ...c,
            x,
            x2,
            y: y1,
            y2,
            w: width,
            h: y2 - y1,
            split: true,
            parentContour: c,
          });
        }
      }
    }
  }
  contours.push(...extra);

  const rect = (b: Box, padX: number, padY: number): Box => {
    const x = Math.max(0, b.x - padX);
    const y = Math.max(0, b.y - padY);
    const x2 = Math.min(w, b.x2 + padX);
    const y2 = Math.min(h, b.y2 + padY);
    return { x, y, x2, y2, w: x2 - x, h: y2 - y, area: b.area };
  };

  const warmFraction = (b: Box): number => {
    let hit = 0;
    let total = 0;
    for (let y = Math.max(0, Math.floor(b.y)); y < Math.min(h, b.y2); y += 3) {
      for (let x = Math.max(0, Math.floor(b.x)); x < Math.min(w, b.x2); x += 3) {
        const i = (y * w + x) * 4;
        const r = data[i] ?? 0;
        const g = data[i + 1] ?? 0;
        const z = data[i + 2] ?? 0;
        if (Math.max(r, g, z) - Math.min(r, g, z) > 70 && Math.max(r, g, z) >= 195) hit++;
        total++;
      }
    }
    return hit / Math.max(1, total);
  };

  const found: FoundCandidate[] = [];
  for (const g of groups) {
    const ga = g.w * g.h;
    let best: Contour | null = null;
    let bestScore = Infinity;
    for (const c of contours) {
      if (overlapBox(g, c) < ga * 0.93) continue;
      const ratio = (c.w * c.h) / ga;
      const strong = c.outline >= 0.4;
      if (g.chars <= 4 && g.lines === 1 && (ratio > 12 || c.h > g.h + g.font * 4)) continue;
      if (
        ratio > (strong ? 26 : 9.2) ||
        ratio < 1.04 ||
        c.w > g.w + g.font * (strong ? 21 : 7) ||
        c.h > g.h + g.font * (strong ? 8 : 6)
      ) {
        continue;
      }
      const left = g.x - c.x;
      const right = c.x2 - g.x2;
      const top = g.y - c.y;
      const bottom = c.y2 - g.y2;
      if (
        Math.min(left, right, top, bottom) < -1 ||
        Math.abs(left - right) > g.font * (strong ? 20 : 4.5) ||
        Math.abs(top - bottom) > g.font * 4.5
      ) {
        continue;
      }
      const s =
        ratio +
        (Math.abs(left - right) / g.font) * 0.13 +
        (Math.abs(top - bottom) / g.font) * 0.13 -
        c.outline * 2;
      if (s < bestScore) {
        bestScore = s;
        best = c;
      }
    }
    if (!best && (g.pieces < 5 || g.chars < 6)) continue;
    if (inverse && (!best || best.outline < 0.47 || g.pieces < 4 || g.chars < 6)) continue;

    let expanded: Box = g;
    if (!best) {
      for (const z of glyphs) {
        const vr = Math.min(g.y2, z.y2) - Math.max(g.y, z.y);
        const gap = Math.max(g.x, z.x) - Math.min(g.x2, z.x2);
        if (vr >= z.h * 0.6 && gap <= g.font * 1.35 && z.h >= g.font * 0.48 && z.h <= g.font * 1.8) {
          expanded = merge(expanded, z);
        }
      }
    }
    const b = best
      ? rect(best, 2, 2)
      : rect(expanded, Math.max(3, g.font * 0.95), Math.max(3, g.font * 0.75));
    if (!inverse && warmFraction(b) > 0.16 && (!best || best.outline < 0.43) && (g.pieces < 8 || g.chars < 10)) {
      continue;
    }
    if (!best && g.lines === 1 && b.y > h * 0.94) continue;
    found.push({
      ...b,
      letters: rect(expanded, Math.max(1, g.font * 0.18), Math.max(1, g.font * 0.18)),
      lineBoxes: g.lineBoxes.map((l) => rect(l, Math.max(1, g.font * 0.28), Math.max(1, g.font * 0.24))),
      font: g.font,
      source: best ? 'contour' : 'text',
      contour: best,
      chars: g.chars,
      confidence: g.chars + g.lines * 3,
    });
  }

  // Recover very short exclamations from compact light shapes with 2 glyphs.
  for (const c of contours) {
    if (inverse || c.outline < 0.6 || warmFraction(c) > 0.12) continue;
    if (found.some((b) => overlapBox(b, c) > Math.min(b.w * b.h, c.w * c.h) * 0.65)) continue;
    const contained = glyphs.filter(
      (g) => g.x >= c.x + 1 && g.y >= c.y + 1 && g.x2 <= c.x2 - 1 && g.y2 <= c.y2 - 1,
    );
    if (contained.length !== 2) continue;
    const a = contained[0]!;
    const b = contained[1]!;
    const bb = merge(a, b);
    const fh = Math.max(a.h, b.h);
    if (
      a.w / a.h < 0.28 ||
      b.w / b.h < 0.28 ||
      a.w / a.h > 1.3 ||
      b.w / b.h > 1.3 ||
      Math.min(a.h, b.h) < fh * 0.55 ||
      Math.abs(a.y2 - b.y2) > fh * 0.35 ||
      bb.w > fh * 3.2 ||
      c.w * c.h > bb.w * bb.h * 8 ||
      c.w > bb.w + fh * 5 ||
      c.h > bb.h + fh * 4
    ) {
      continue;
    }
    found.push({
      ...rect(c, 2, 2),
      letters: rect(bb, 1, 1),
      source: 'contour',
      contour: c,
      chars: 2,
      confidence: 2,
    });
  }

  const distinctLetters = (a: FoundCandidate, b: FoundCandidate): boolean => {
    if (a.chars < 2 || b.chars < 2) return false;
    const A = a.letters;
    const B = b.letters;
    return overlapBox(A, B) / Math.max(1, Math.min(A.w * A.h, B.w * B.h)) < 0.17;
  };
  const contourOf = (b: FoundCandidate): Contour | null =>
    b.contour?.parentContour ?? b.contour;

  const sharedContour = (a: FoundCandidate, b: FoundCandidate): boolean => {
    const ca = contourOf(a);
    const cb = contourOf(b);
    if (!ca || !cb || !distinctLetters(a, b)) return false;
    const A = a.letters;
    const B = b.letters;
    const span = merge(A, B);
    const font = Math.max(a.font ?? A.h * 0.5, b.font ?? B.h * 0.5, 4);
    const gx = Math.max(A.x, B.x) - Math.min(A.x2, B.x2);
    const gy = Math.max(A.y, B.y) - Math.min(A.y2, B.y2);
    if (gx < font * 1.15 && gy < font * 1.55) return false;

    const fits = (c: Contour, strict = false): boolean => {
      if (
        c.outline < (strict ? 0.53 : 0.42) ||
        c.w * c.h > n * 0.1 ||
        c.w > span.w + font * 16 ||
        c.h > span.h + font * 15
      ) {
        return false;
      }
      if (c.x < 2 || c.y < 2 || c.x2 > w - 2 || c.y2 > h - 2) return false;
      if (overlapBox(A, c) < A.w * A.h * 0.91 || overlapBox(B, c) < B.w * B.h * 0.91) return false;
      if (c.w * c.h > (A.w * A.h + B.w * B.h) * 22) return false;
      return true;
    };

    if (ca === cb && fits(ca)) return true;
    const bx = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x2, b.x2));
    const by = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y2, b.y2));
    if (Math.hypot(bx, by) > font * 1.6 || ca.outline < 0.35 || cb.outline < 0.35) return false;
    const box = merge(a, b);
    return contours.some(
      (c) =>
        c.radius === 0 &&
        !c.split &&
        fits(c, true) &&
        c.area / (c.w * c.h) > 0.19 &&
        c.w * c.h <= box.w * box.h * 1.45,
    );
  };

  const distinct = (a: FoundCandidate, b: FoundCandidate, linked: boolean): boolean => {
    if (!distinctLetters(a, b)) return false;
    const A = a.letters;
    const B = b.letters;
    const dx = Math.abs((A.x + A.x2 - B.x - B.x2) / 2);
    const verticalGap = Math.max(A.y, B.y) - Math.min(A.y2, B.y2);
    const font = Math.max(a.font ?? 4, b.font ?? 4);
    return (
      overlapBox(a, b) / Math.min(a.w * a.h, b.w * b.h) > 0.56 &&
      a.chars >= 6 &&
      b.chars >= 6 &&
      (dx > Math.max(A.w, B.w) * 0.32 || (linked && verticalGap > font * 1.65))
    );
  };

  const parent = found.map((_, i) => i);
  const findGroup = (idx: number): number => {
    let i = idx;
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  const link = (i: number, j: number): void => {
    const ri = findGroup(i);
    const rj = findGroup(j);
    if (ri !== rj) parent[rj] = ri;
  };

  const separate = new Set<number>();
  const linkedMembers = new Set<number>();
  for (let i = 0; i < found.length; i++) {
    for (let j = i + 1; j < found.length; j++) {
      const a = found[i]!;
      const b = found[j]!;
      const linked = sharedContour(a, b);
      if (linked) {
        link(i, j);
        linkedMembers.add(i);
        linkedMembers.add(j);
      }
      if (distinct(a, b, linked)) {
        separate.add(i);
        separate.add(j);
      }
    }
  }
  for (const i of linkedMembers) {
    found[i]!.linkGroup = `${inverse ? 'i' : 'n'}:${findGroup(i)}`;
  }
  for (const i of separate) {
    const b = found[i]!;
    const f = Math.max(4, b.font ?? b.letters.h * 0.26);
    const r = rect(b.letters, f * 0.82, f * 0.65);
    found[i] = { ...b, ...r, source: 'split', split: true };
  }

  found.sort((a, b) => b.confidence - a.confidence);
  const kept: FoundCandidate[] = [];
  for (const b of found) {
    const occluded = kept.some(
      (a) =>
        overlapBox(a, b) > Math.min(a.w * a.h, b.w * b.h) * 0.78 &&
        !(
          a.split &&
          b.split &&
          overlapBox(a.letters, b.letters) <
            Math.min(a.letters.w * a.letters.h, b.letters.w * b.letters.h) * 0.17
        ),
    );
    if (occluded) continue;
    kept.push(b);
    if (kept.length >= 80) break;
  }

  return kept.map((b) => ({
    x: b.x / w,
    y: b.y / h,
    w: b.w / w,
    h: b.h / h,
    manual: false,
    source: inverse ? 'inverse' : b.source,
    split: Boolean(b.split),
    linkGroup: b.linkGroup ?? null,
    lineBoxes: (b.lineBoxes ?? []).map((l) => ({
      x: l.x / w,
      y: l.y / h,
      w: l.w / w,
      h: l.h / h,
    })),
    letters: {
      x: b.letters.x / w,
      y: b.letters.y / h,
      w: b.letters.w / w,
      h: b.letters.h / h,
    },
  }));
}

/**
 * Full-fidelity v1 bubble detection returning exact `letters` rects and string `linkGroup` IDs.
 * Use this inside CV pipelines (reading-order, page-layout, lettering).
 */
export function detectBubbles(
  w: number,
  h: number,
  rgba: Uint8Array | Uint8ClampedArray,
  options: DetectOptions = {},
): CvBubble[] {
  const normal = detectPass(w, h, rgba);
  const flip = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    flip[i] = 255 - (rgba[i] ?? 0);
    flip[i + 1] = 255 - (rgba[i + 1] ?? 0);
    flip[i + 2] = 255 - (rgba[i + 2] ?? 0);
    flip[i + 3] = 255;
  }
  const inverted = detectPass(w, h, flip, true);
  const all = normal.slice();
  for (const b of inverted) {
    if (!all.some((a) => overlapNorm(a, b) > Math.min(a.w * a.h, b.w * b.h) * 0.5)) {
      all.push(b);
    }
  }

  if (options.manga) {
    const rotate = (src: Uint8Array | Uint8ClampedArray): Uint8Array => {
      const out = new Uint8Array(src.length);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const a = (y * w + x) * 4;
          const b = (x * h + h - 1 - y) * 4;
          out[b] = src[a] ?? 0;
          out[b + 1] = src[a + 1] ?? 0;
          out[b + 2] = src[a + 2] ?? 0;
          out[b + 3] = 255;
        }
      }
      return out;
    };
    const back = (r: NormRect): NormRect => ({
      x: r.y,
      y: Math.max(0, 1 - r.x - r.w),
      w: r.h,
      h: r.w,
    });
    const areaNorm = (r: NormRect): number => r.w * r.h;

    const vertical: CvBubble[] = detectPass(h, w, rotate(rgba))
      .concat(detectPass(h, w, rotate(flip), true))
      .filter((b) => b.letters && b.lineBoxes.some((l) => l.w >= l.h * 1.7))
      .map((b) => ({
        ...b,
        ...back(b),
        letters: b.letters ? back(b.letters) : null,
        lineBoxes: b.lineBoxes.map(back),
        linkGroup: b.linkGroup ? `v:${b.linkGroup}` : null,
        vertical: true,
      }));

    for (const b of vertical) {
      const hits = all
        .map((a, i) => ({ a, i }))
        .filter(
          ({ a }) =>
            overlapNorm(a, b) > Math.min(areaNorm(a), areaNorm(b)) * 0.62 &&
            (!a.letters ||
              !b.letters ||
              overlapNorm(a.letters, b.letters) > Math.min(areaNorm(a.letters), areaNorm(b.letters)) * 0.43),
        );
      if (!hits.length) {
        all.push(b);
        continue;
      }
      if (
        b.letters &&
        hits.every(
          ({ a }) =>
            !a.vertical &&
            a.letters &&
            areaNorm(b.letters!) > areaNorm(a.letters) * 1.3 &&
            overlapNorm(a.letters, b.letters!) > areaNorm(a.letters) * 0.6,
        )
      ) {
        for (const { i } of hits.reverse()) all.splice(i, 1);
        all.push(b);
      }
    }
  }
  return all.slice(0, 80);
}

/** Map full-fidelity `CvBubble[]` to the frozen `DetectedBubble[]` contract in `src/core/types.ts`. */
export function toDetectedBubbles(bubbles: CvBubble[]): DetectedBubble[] {
  const linkIds = new Map<string, number>();
  return bubbles.map((b, index) => {
    let numericLink: number | undefined;
    if (b.linkGroup) {
      let existing = linkIds.get(b.linkGroup);
      if (existing === undefined) {
        existing = linkIds.size + 1;
        linkIds.set(b.linkGroup, existing);
      }
      numericLink = existing;
    }
    const out: DetectedBubble = {
      id: index + 1,
      x: b.x,
      y: b.y,
      w: b.w,
      h: b.h,
      manual: b.manual,
      source: b.source,
      lineBoxes: b.lineBoxes,
      letters: b.lineBoxes.length || (b.letters ? 1 : 0),
    };
    if (b.split) out.split = true;
    if (numericLink !== undefined) out.linkGroup = numericLink;
    return out;
  });
}

export function detectPixels(
  w: number,
  h: number,
  rgba: Uint8Array | Uint8ClampedArray,
  options: DetectOptions = {},
): DetectedBubble[] {
  return toDetectedBubbles(detectBubbles(w, h, rgba, options));
}
