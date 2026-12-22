// Local comic lettering: pure pixel math core + thin DOM/Canvas helpers.
import type { BubbleKind, NormRect } from '../../core/types';

export interface LetteringTypography {
  font: 'hand' | 'condensed' | 'caption';
  weight: number;
  transform: 'uppercase' | 'none';
  lineHeight: number;
  spacing: string;
}

export interface LetteringProfile {
  background: string;
  color: string;
  dense: boolean;
  guarded: boolean;
  masks: NormRect[];
  safe: (rect: NormRect, strict?: number) => boolean;
}

export interface LetteringPart {
  matched?: boolean;
  source?: NormRect | null;
  rect?: NormRect | null;
  letters?: NormRect | null;
}

const valid = (r: NormRect | null | undefined): r is NormRect =>
  Boolean(r && Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h) && r.w > 0 && r.h > 0);

const area = (r: NormRect): number => r.w * r.h;

const overlap = (a: NormRect, b: NormRect): number =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

const contains = (a: NormRect | null | undefined, b: NormRect | null | undefined, eps = 0.01): boolean =>
  valid(a) &&
  valid(b) &&
  b.x >= a.x - eps &&
  b.y >= a.y - eps &&
  b.x + b.w <= a.x + a.w + eps &&
  b.y + b.h <= a.y + a.h + eps;

const expand = (r: NormRect, p: number): NormRect => ({
  x: r.x - p,
  y: r.y - p,
  w: r.w + p * 2,
  h: r.h + p * 2,
});

const clip = (r: NormRect, b: NormRect): NormRect => {
  const x = Math.max(r.x, b.x);
  const y = Math.max(r.y, b.y);
  return { x, y, w: Math.min(r.x + r.w, b.x + b.w) - x, h: Math.min(r.y + r.h, b.y + b.h) - y };
};

const lum = (r: number, g: number, b: number): number => (r * 77 + g * 150 + b * 29) / 256;

export function typography(
  item: { source?: string; kind?: BubbleKind } | null | undefined,
  _hint: unknown,
  profile: Pick<LetteringProfile, 'dense'> | null | undefined,
  choice: 'auto' | 'hand' = 'auto',
): LetteringTypography {
  const s = String(item?.source ?? '');
  const letters = s.match(/[A-Za-zА-Яа-яЁё]/g) ?? [];
  const upper = letters.filter((c) => c === c.toUpperCase()).length;
  const caps = letters.length >= 4 && upper / letters.length >= 0.88;
  const emphatic = /[!?]{2,}|!\s*$/.test(s) && letters.length <= 22;

  let font: LetteringTypography['font'] = 'hand';
  let weight = 700;
  const transform: LetteringTypography['transform'] = caps ? 'uppercase' : 'none';
  let lineHeight = 1.02;
  let spacing = '0em';

  if (choice === 'hand') return { font, weight, transform, lineHeight, spacing };
  if (item?.kind === 'sign' || (emphatic && profile?.dense)) {
    font = 'condensed';
    weight = emphatic ? 700 : 400;
    lineHeight = 1.06;
    spacing = '.01em';
  } else if (item?.kind === 'caption') {
    font = caps ? 'condensed' : 'caption';
    weight = 400;
    lineHeight = 1.1;
  } else if (!caps && profile?.dense === false && letters.length < 28 && /…$|\.{3}$/.test(s)) {
    font = 'hand';
    weight = 400;
  }
  return { font, weight, transform, lineHeight, spacing };
}

export function profilePixels(
  pixels: Uint8Array | Uint8ClampedArray,
  W: number,
  H: number,
  source: NormRect,
  lines: NormRect[],
): LetteringProfile | null {
  if (!valid(source) || !Number.isInteger(W) || !Number.isInteger(H) || W < 8 || H < 8 || pixels.length !== W * H * 4 || !lines.length) {
    return null;
  }
  const masks = lines.filter((r) => valid(r) && contains(source, r, 0.25)).map((r) => clip(expand(r, 0.65), source));
  if (masks.length !== lines.length || !masks.length) return null;

  const px = (x: number, y: number): [number, number, number] => {
    const i = (y * W + x) * 4;
    return [pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0];
  };
  const coord = (x: number, y: number): { x: number; y: number } => ({
    x: source.x + ((x + 0.5) * source.w) / W,
    y: source.y + ((y + 0.5) * source.h) / H,
  });
  const pointIn = (p: { x: number; y: number }, r: NormRect): boolean =>
    p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
  const inMask = (p: { x: number; y: number }): boolean => masks.some((r) => pointIn(p, r));

  const bins = new Map<string, [number, number, number, number]>();
  let total = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (inMask(coord(x, y))) continue;
      const [r, g, b] = px(x, y);
      const key = `${Math.round(r / 16)},${Math.round(g / 16)},${Math.round(b / 16)}`;
      const v = bins.get(key) ?? [0, 0, 0, 0];
      v[0]++;
      v[1] += r;
      v[2] += g;
      v[3] += b;
      bins.set(key, v);
      total++;
    }
  }
  const best = [...bins.values()].sort((a, b) => b[0] - a[0])[0];
  if (!best || total < W * H * 0.15) return null;

  const rgb: [number, number, number] = [
    Math.round(best[1] / best[0]),
    Math.round(best[2] / best[0]),
    Math.round(best[3] / best[0]),
  ];
  const light = lum(rgb[0], rgb[1], rgb[2]);
  const similar = (r: number, g: number, b: number): boolean =>
    Math.max(Math.abs(r - rgb[0]), Math.abs(g - rgb[1]), Math.abs(b - rgb[2])) <= 27;

  const stride = W + 1;
  const validSum = new Uint32Array((W + 1) * (H + 1));
  const goodSum = new Uint32Array((W + 1) * (H + 1));
  let clean = 0;
  let ink = 0;
  let inkTotal = 0;

  for (let y = 0; y < H; y++) {
    let vn = 0;
    let gn = 0;
    for (let x = 0; x < W; x++) {
      const p = coord(x, y);
      const c = px(x, y);
      const outside = !inMask(p);
      const good = outside && similar(c[0], c[1], c[2]);
      if (outside) {
        vn++;
        if (good) {
          gn++;
          clean++;
        }
      } else {
        inkTotal++;
        if (Math.abs(lum(c[0], c[1], c[2]) - light) > 65) ink++;
      }
      const i = (y + 1) * stride + x + 1;
      validSum[i] = validSum[i - stride]! + vn;
      goodSum[i] = goodSum[i - stride]! + gn;
    }
  }
  if (clean / total < 0.49 || !inkTotal || ink / inkTotal < 0.025 || ink / inkTotal > 0.65) {
    return null;
  }

  const sum = (I: Uint32Array, x0: number, y0: number, x1: number, y1: number): number =>
    I[(y1 + 1) * stride + x1 + 1]! - I[y0 * stride + x1 + 1]! - I[(y1 + 1) * stride + x0]! + I[y0 * stride + x0]!;

  const safe = (rect: NormRect, strict = 0.977): boolean => {
    if (!contains(source, rect, 0.001)) return false;
    const x0 = Math.max(0, Math.floor(((rect.x - source.x) / source.w) * W));
    const x1 = Math.min(W - 1, Math.ceil(((rect.x + rect.w - source.x) / source.w) * W) - 1);
    const y0 = Math.max(0, Math.floor(((rect.y - source.y) / source.h) * H));
    const y1 = Math.min(H - 1, Math.ceil(((rect.y + rect.h - source.y) / source.h) * H) - 1);
    if (x1 - x0 < 3 || y1 - y0 < 3) return false;
    const n = sum(validSum, x0, y0, x1, y1);
    const good = sum(goodSum, x0, y0, x1, y1);
    if (n < Math.max(10, (x1 - x0 + 1) * (y1 - y0 + 1) * 0.12) || good / n < strict) return false;
    const edges: ReadonlyArray<readonly [number, number, number, number]> = [
      [x0, y0, x1, y0],
      [x0, y1, x1, y1],
      [x0, y0, x0, y1],
      [x1, y0, x1, y1],
    ];
    return edges.every(([ex0, ey0, ex1, ey1]) => {
      const e = sum(validSum, ex0, ey0, ex1, ey1);
      return e < 2 || sum(goodSum, ex0, ey0, ex1, ey1) / e >= 0.89;
    });
  };

  const guarded = masks.every((r) => {
    const pad = Math.max(1, (source.w / W) * 2, (source.h / H) * 2);
    if (!contains(source, expand(r, 0.2), 0.001)) return false;
    const ring = clip(expand(r, pad), source);
    const x0 = Math.max(0, Math.floor(((ring.x - source.x) / source.w) * W));
    const x1 = Math.min(W - 1, Math.ceil(((ring.x + ring.w - source.x) / source.w) * W) - 1);
    const y0 = Math.max(0, Math.floor(((ring.y - source.y) / source.h) * H));
    const y1 = Math.min(H - 1, Math.ceil(((ring.y + ring.h - source.y) / source.h) * H) - 1);
    const n = sum(validSum, x0, y0, x1, y1);
    const g = sum(goodSum, x0, y0, x1, y1);
    return n >= 6 && g / n >= 0.94;
  });

  return {
    background: `rgb(${rgb.join(',')})`,
    color: light > 145 ? '#171717' : '#fffdf7',
    dense: ink / inkTotal > 0.24,
    guarded,
    masks,
    safe,
  };
}

const CANDIDATE_SCALES: ReadonlyArray<readonly [number, number]> = [
  [0.96, 0.94],
  [0.88, 0.94],
  [0.96, 0.79],
  [0.8, 0.92],
  [0.88, 0.78],
  [0.76, 0.86],
  [0.92, 0.68],
  [0.72, 0.8],
  [0.78, 0.66],
  [0.68, 0.74],
  [0.72, 0.6],
  [0.65, 0.54],
  [0.6, 0.5],
  [0.7, 0.5],
  [0.58, 0.62],
  [0.5, 0.65],
];

export function candidates(
  part: LetteringPart | null | undefined,
  profile: LetteringProfile | null | undefined,
  occupied: NormRect[],
  protectedLetters: NormRect[],
): NormRect[] {
  if (!part?.matched || !valid(part.source) || !valid(part.rect) || !profile?.guarded) return [];
  const s = part.source;
  const partRect = part.rect;
  const l = part.letters ?? partRect;
  const blockers = [...occupied, ...protectedLetters];
  if (profile.masks.some((r) => blockers.some((b) => overlap(r, b) > 0.05))) return [];

  const cx = l.x + l.w / 2;
  const cy = l.y + l.h / 2;
  const sourceCX = s.x + s.w / 2;
  const sourceCY = s.y + s.h / 2;
  const out: NormRect[] = [];

  const add = (r: NormRect): void => {
    if (
      !valid(r) ||
      r.w < 19 ||
      r.h < 11 ||
      !contains(partRect, r, 0.01) ||
      !contains(s, r, 0.01) ||
      blockers.some((b) => overlap(expand(r, 0.4), b) > 0.01) ||
      out.some((a) => Math.abs(a.x - r.x) + Math.abs(a.y - r.y) + Math.abs(a.w - r.w) + Math.abs(a.h - r.h) < 1)
    ) {
      return;
    }
    if (profile.safe(r)) out.push(r);
  };

  for (const [sx, sy] of CANDIDATE_SCALES) {
    const w = s.w * sx;
    const h = s.h * sy;
    const centers: ReadonlyArray<readonly [number, number]> = [
      [sourceCX, sourceCY],
      [cx, cy],
      [sourceCX, cy],
      [cx, sourceCY],
    ];
    for (const [x, y] of centers) add({ x: x - w / 2, y: y - h / 2, w, h });
  }
  for (const pad of [3, 2, 1.5, 1]) add(clip(expand(l, pad), partRect));
  return out.sort((a, b) => area(b) - area(a)).slice(0, 14);
}

// --- Thin DOM / Canvas helpers ---

export function applyStyle(el: HTMLElement, style: LetteringTypography): void {
  el.style.fontFamily =
    style.font === 'condensed'
      ? '"CFCondensed",Arial,sans-serif'
      : style.font === 'caption'
        ? '"CFCaption",Georgia,serif'
        : '"CFHand",Arial,sans-serif';
  el.style.fontWeight = String(style.weight);
  el.style.textTransform = style.transform;
  el.style.lineHeight = String(style.lineHeight);
  el.style.letterSpacing = style.spacing;
}

export function sample(
  im: HTMLImageElement,
  source: NormRect,
  lines: NormRect[],
  W: number,
  H: number,
): LetteringProfile | null {
  if (!im?.naturalWidth || !im?.naturalHeight || !valid(source) || !lines.length || !(W > 0 && H > 0)) {
    return null;
  }
  try {
    const c = document.createElement('canvas');
    const sw = (source.w / W) * im.naturalWidth;
    const sh = (source.h / H) * im.naturalHeight;
    const sc = Math.min(1, 300 / Math.max(sw, sh));
    c.width = Math.max(8, Math.round(sw * sc));
    c.height = Math.max(8, Math.round(sh * sc));
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(
      im,
      (source.x / W) * im.naturalWidth,
      (source.y / H) * im.naturalHeight,
      sw,
      sh,
      0,
      0,
      c.width,
      c.height,
    );
    return profilePixels(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height, source, lines);
  } catch {
    return null;
  }
}
