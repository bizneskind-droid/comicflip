// Match AI approximate positions to locally detected speech regions.
// Pure TypeScript — zero DOM or React imports.
import type { BubbleKind, NormRect } from './types';

export interface LayoutItem extends NormRect {
  id?: number;
  kind?: BubbleKind;
  source?: string;
  uncertain?: boolean;
  position_uncertain?: boolean;
}

export interface LayoutHint extends NormRect {
  lineBoxes?: NormRect[];
  letters?: NormRect | null;
  closed?: boolean;
  outline?: NormRect;
}

export interface LayoutPlacement {
  source: NormRect | null;
  rect: NormRect | null;
  matched?: boolean;
  hint?: LayoutHint | null;
  lines?: NormRect[];
  letters?: NormRect | null;
}

const clamp = (n: number, a: number, b: number): number => Math.max(a, Math.min(b, n));

const valid = (r: NormRect | null | undefined): r is NormRect =>
  Boolean(
    r &&
      Number.isFinite(r.x) &&
      Number.isFinite(r.y) &&
      Number.isFinite(r.w) &&
      Number.isFinite(r.h) &&
      r.x >= 0 &&
      r.y >= 0 &&
      r.w > 0 &&
      r.h > 0 &&
      r.x + r.w <= 1.001 &&
      r.y + r.h <= 1.001,
  );

const area = (r: NormRect): number => r.w * r.h;

export const overlap = (a: NormRect, b: NormRect): number =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

const expand = (r: NormRect, g: number): NormRect => ({
  x: r.x - g,
  y: r.y - g,
  w: r.w + g * 2,
  h: r.h + g * 2,
});

export function toPx(
  r: NormRect | null | undefined,
  W: number,
  H: number,
): NormRect | null {
  if (!valid(r) || r.w * r.h >= 0.2) return null;
  const x = clamp(r.x * W, 0, W);
  const y = clamp(r.y * H, 0, H);
  return { x, y, w: clamp(r.w * W, 0, W - x), h: clamp(r.h * H, 0, H - y) };
}

const inside = (r: NormRect, W: number, H: number): boolean =>
  r.x >= -1e-6 && r.y >= -1e-6 && r.x + r.w <= W + 1e-6 && r.y + r.h <= H + 1e-6;

const sameRect = (a: NormRect, b: NormRect): boolean =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h) < 0.001;

// Older cached translations lack type metadata. Conservative fallback only
// for unmistakable onomatopoeias (not "NO!", "YES!", or spoken interjections).
export function isEffect(v: Pick<LayoutItem, 'kind' | 'source'> | null | undefined): boolean {
  if (v?.kind === 'sfx') return true;
  if (v?.kind === 'dialogue' || v?.kind === 'caption' || v?.kind === 'sign') return false;
  const raw = String(v?.source ?? '').trim();
  const s = raw.toLowerCase().replace(/[^a-z]/g, '');
  const words = raw.split(/\s+/);
  return (
    words.length <= 2 &&
    s.length >= 4 &&
    /^(?:v?w+h?o{2,}s+h+|v?o{2,}s+h+|b+o{2,}m+|k+r+a{2,}k+|k+r+a{2,}s+h+|s+w+o{2,}s+h+|k+a+b+o{2,}m+|z{3,}|r{3,}[a-z]{0,20})$/.test(
      s,
    )
  );
}

interface MatchCandidate {
  i: number;
  j: number;
  score: number;
  iou: number;
  idAgrees: boolean;
}

export function matches<H extends LayoutHint>(
  items: LayoutItem[],
  hints: H[] | null | undefined,
  local?: H[] | null,
): Array<H | null> {
  const pool = (local?.length ? local : hints ?? []).filter(valid);
  const candidates: MatchCandidate[] = [];
  const byItem: MatchCandidate[][] = items.map(() => []);

  for (let i = 0; i < items.length; i++) {
    const v = items[i];
    if (!v || isEffect(v) || !valid(v)) continue;
    const identified =
      v.id !== undefined && Number.isInteger(v.id) && v.id > 0
        ? hints?.[v.id - 1] ?? null
        : null;
    const itemCandidates = byItem[i]!;

    for (let j = 0; j < pool.length; j++) {
      const h = pool[j]!;
      const o = overlap(v, h);
      const iou = o / Math.max(1e-9, area(v) + area(h) - o);
      const contain = o / Math.min(area(v), area(h));
      const dx = Math.abs(v.x + v.w / 2 - h.x - h.w / 2) / Math.max(v.w, h.w);
      const dy = Math.abs(v.y + v.h / 2 - h.y - h.h / 2) / Math.max(v.h, h.h);
      const ratio = area(v) / area(h);
      const idAgrees = Boolean(
        identified &&
          valid(identified) &&
          overlap(identified, h) / Math.max(area(identified), area(h)) > 0.68,
      );
      if (ratio < 0.22 || ratio > 3.1 || dx > 0.44 || dy > 0.44 || contain < 0.55 || iou < 0.28) {
        continue;
      }
      const score =
        iou * 0.65 + contain * 0.21 + (1 - Math.min(1, dx + dy)) * 0.14 + (idAgrees ? 0.1 : 0);
      itemCandidates.push({ i, j, score, iou, idAgrees });
    }

    itemCandidates.sort((a, b) => b.score - a.score);
    const a = itemCandidates[0];
    const b = itemCandidates[1];
    // A good geometric match is required; ID alone is not proof.
    if (a && a.score >= 0.56 && (!b || a.score - b.score >= 0.065 || (a.idAgrees && a.iou >= 0.52))) {
      candidates.push(a);
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const used = new Set<number>();
  const mapped: Array<H | null> = items.map(() => null);
  for (const a of candidates) {
    if (used.has(a.j)) continue;
    const competing = candidates.find((b) => b.j === a.j && b.i !== a.i);
    if (competing && a.score - competing.score < 0.075) continue;
    used.add(a.j);
    mapped[a.i] = pool[a.j] ?? null;
  }
  return mapped;
}

function trim(
  r: NormRect,
  blockers: NormRect[],
  letters: NormRect | null = null,
): NormRect | null {
  const minArea = area(r) * (letters ? 0.6 : 0.87);
  const minW = r.w * (letters ? 0.65 : 0.87);
  const minH = r.h * (letters ? 0.65 : 0.87);
  let candidates: NormRect[] = [r];

  for (const other of blockers) {
    const b = expand(other, 1.25);
    const next: NormRect[] = [];
    for (const a of candidates) {
      if (overlap(a, b) <= 1e-6) {
        next.push(a);
        continue;
      }
      const cut: NormRect[] = [
        { x: a.x, y: a.y, w: Math.min(a.x + a.w, b.x) - a.x, h: a.h },
        { x: Math.max(a.x, b.x + b.w), y: a.y, w: a.x + a.w - Math.max(a.x, b.x + b.w), h: a.h },
        { x: a.x, y: a.y, w: a.w, h: Math.min(a.y + a.h, b.y) - a.y },
        { x: a.x, y: Math.max(a.y, b.y + b.h), w: a.w, h: a.y + a.h - Math.max(a.y, b.y + b.h) },
      ];
      for (const c of cut) {
        if (
          c.w >= minW &&
          c.h >= minH &&
          area(c) >= minArea &&
          (!letters || overlap(c, letters) >= area(letters) * 0.995) &&
          !next.some((z) => sameRect(z, c))
        ) {
          next.push(c);
        }
      }
    }
    candidates = next.sort((a, b) => area(b) - area(a)).slice(0, 24);
    if (!candidates.length) return null;
  }
  return candidates[0] ?? null;
}

export function layout(
  items: LayoutItem[],
  hints: LayoutHint[] | null | undefined,
  W: number,
  H: number,
  local?: LayoutHint[] | null,
): LayoutPlacement[] {
  if (!(W > 0 && H > 0)) return items.map(() => ({ source: null, rect: null }));
  const matched = matches(items, hints, local);
  const sources = items.map((v, i) => (isEffect(v) ? null : toPx(matched[i] ?? v, W, H)));
  const letters = matched.map((h) => toPx(h?.letters, W, H));

  // Local letter bounds are the protected minimum, instead of the full
  // rectangle containing the curved outline and the speech tail.
  const provisional: LayoutPlacement[] = items.map((v, i) => {
    const source = sources[i] ?? null;
    const hint = matched[i] ?? null;
    const lines = (hint?.lineBoxes ?? []).flatMap((l) => {
      const box = toPx(l, W, H);
      return box ? [box] : [];
    });
    const details = { matched: Boolean(hint), hint, lines, letters: letters[i] ?? null };
    if (!source) return { source: null, rect: null, ...details };
    if (
      (!hint && (v.position_uncertain === true || (v.position_uncertain === undefined && v.uncertain))) ||
      source.w < 19 ||
      source.h < 11
    ) {
      return { source, rect: null, ...details };
    }
    const blockers = sources.flatMap((s, j) => (s && j !== i ? [letters[j] ?? s] : []));
    const rect = trim(source, blockers, letters[i] ?? null);
    return { source, rect: rect && rect.w >= 19 && rect.h >= 11 ? rect : null, ...details };
  });

  // When two balloon outlines overlap at an empty corner, reserve actual
  // labels in reading order and cut only empty margin.
  const order = items
    .map((_, i) => i)
    .sort((a, b) => Number(Boolean(matched[b])) - Number(Boolean(matched[a])) || a - b);
  const placed: NormRect[] = [];
  for (const i of order) {
    const p = provisional[i];
    if (!p?.rect) continue;
    p.rect = trim(p.rect, placed, letters[i] ?? null);
    if (p.rect && p.rect.w >= 19 && p.rect.h >= 11) placed.push(p.rect);
    else p.rect = null;
  }
  return provisional;
}

const FIT_SCALES: ReadonlyArray<readonly [number, number]> = [
  [0.84, 0.85],
  [0.88, 1.08],
  [1, 1],
  [1.16, 1.08],
  [1.08, 1.22],
  [1.3, 1],
  [1.08, 1.4],
  [1.3, 1.25],
  [1.45, 1.15],
  [1.25, 1.55],
  [1.45, 1.42],
];

export function fitCandidates(
  p: LayoutPlacement,
  W: number,
  H: number,
  occupied: Array<NormRect | null | undefined>,
  otherLetters: Array<NormRect | null | undefined>,
): NormRect[] {
  const source = p.source;
  if (!source || W < 20 || H < 12) return [];
  const protect = [...occupied, ...otherLetters]
    .filter((r): r is NormRect => Boolean(r))
    .map((r) => expand(r, 0.8));
  const result: NormRect[] = [];
  const maxArea = Math.min(W * H * 0.075, Math.max(area(source) * 2.65, area(source) + 380));

  const add = (r: NormRect | null | undefined): void => {
    if (
      !r ||
      r.w < 19 ||
      r.h < 11 ||
      !inside(r, W, H) ||
      area(r) > maxArea ||
      protect.some((b) => overlap(r, b) > 1e-6) ||
      result.some((a) => sameRect(a, r))
    ) {
      return;
    }
    result.push(r);
  };

  add(p.rect);
  if (!p.matched) return result;

  const core = p.letters ?? source;
  const cx = source.x + source.w / 2;
  const cy = source.y + source.h / 2;

  for (const [sx, sy] of FIT_SCALES) {
    const w = Math.min(W, Math.max(20, source.w * sx));
    const h = Math.min(H, Math.max(12, source.h * sy));
    const origins: ReadonlyArray<readonly [number, number]> = [
      [cx - w / 2, cy - h / 2],
      [source.x, source.y],
      [source.x + source.w - w, source.y + source.h - h],
      [cx - w / 2, source.y + source.h - h],
      [cx - w / 2, source.y],
      [source.x, cy - h / 2],
      [source.x + source.w - w, cy - h / 2],
      [core.x - w * 0.24, core.y - h * 0.2],
      [core.x + core.w - w * 0.76, core.y + core.h - h * 0.8],
      [cx - w / 2, source.y - h * 0.3],
      [cx - w / 2, source.y + h * 0.24],
      [source.x - w * 0.24, cy - h / 2],
      [source.x + w * 0.24, cy - h / 2],
      [source.x - w * 0.22, source.y - h * 0.22],
      [source.x + w * 0.18, source.y - h * 0.22],
      [source.x - w * 0.22, source.y + h * 0.22],
      [source.x + w * 0.18, source.y + h * 0.22],
    ];
    for (const [x, y] of origins) {
      const r: NormRect = { x: clamp(x, 0, W - w), y: clamp(y, 0, H - h), w, h };
      if (overlap(r, source) / Math.max(1, area(source)) < 0.25) continue;
      add(r);
    }
  }

  const scoreRect = (r: NormRect): number =>
    area(r) / Math.max(1, area(source)) +
    (1 - overlap(r, source) / Math.max(1, area(source))) * 2 +
    Math.hypot(
      (r.x + r.w / 2 - cx) / Math.max(1, source.w),
      (r.y + r.h / 2 - cy) / Math.max(1, source.h),
    ) *
      0.5;

  const sorted = result.sort((a, b) => {
    if (p.rect && sameRect(a, p.rect)) return -1;
    if (p.rect && sameRect(b, p.rect)) return 1;
    return scoreRect(a) - scoreRect(b);
  });

  const diverse: NormRect[] = [];
  for (const r of sorted) {
    if (diverse.some((a) => Math.abs(a.w - r.w) < 1 && Math.abs(a.h - r.h) < 1)) continue;
    diverse.push(r);
    if (diverse.length === 12) break;
  }
  return diverse;
}

export function readableRects(
  part: Pick<LayoutPlacement, 'letters' | 'source'> | null | undefined,
  W: number,
  H: number,
  occupied: Array<NormRect | null | undefined> = [],
  otherLetters: Array<NormRect | null | undefined> = [],
): NormRect[] {
  const c = part?.letters ?? part?.source;
  if (!c || !inside(c, W, H) || area(c) > W * H * 0.2) return [];
  const pad = Math.max(2, Math.min(7, W * 0.009));
  const protect = [...occupied, ...otherLetters]
    .filter((r): r is NormRect => Boolean(r))
    .map((r) => expand(r, 0.8));
  const out: NormRect[] = [];
  const maxArea = W * H * 0.18;

  for (const ww of [W * 0.14, W * 0.18, W * 0.22, W * 0.27, W * 0.33, W * 0.41, W * 0.5]) {
    const w = Math.min(W, Math.max(c.w + pad * 2, ww));
    for (const hh of [W * 0.055, W * 0.085, W * 0.12, W * 0.16, W * 0.21, W * 0.28, W * 0.36]) {
      const h = Math.min(H, Math.max(c.h + pad * 2, hh));
      if (w * h > maxArea) continue;
      const minX = Math.max(0, c.x + c.w - w);
      const maxX = Math.min(c.x, W - w);
      const minY = Math.max(0, c.y + c.h - h);
      const maxY = Math.min(c.y, H - h);
      if (minX > maxX || minY > maxY) continue;
      for (const xx of [clamp(c.x + (c.w - w) / 2, minX, maxX), minX, maxX]) {
        for (const yy of [clamp(c.y + (c.h - h) / 2, minY, maxY), minY, maxY]) {
          const r: NormRect = { x: xx, y: yy, w, h };
          if (!protect.some((q) => overlap(q, r) > 0.5) && !out.some((q) => sameRect(q, r))) {
            out.push(r);
          }
        }
      }
    }
  }

  out.sort(
    (a, b) =>
      area(a) - area(b) ||
      Math.abs(a.x + a.w / 2 - c.x - c.w / 2) - Math.abs(b.x + b.w / 2 - c.x - c.w / 2),
  );
  const diverse: NormRect[] = [];
  for (const r of out) {
    if (diverse.some((q) => Math.abs(q.w - r.w) < 1 && Math.abs(q.h - r.h) < 1)) continue;
    diverse.push(r);
    if (diverse.length >= 42) break;
  }
  return diverse;
}

export function findMarker(
  source: NormRect | null | undefined,
  label: string | number,
  W: number,
  H: number,
  occupied: NormRect[],
  otherSources: NormRect[],
): NormRect | null {
  if (!source || W < 24 || H < 20) return null;
  const w = String(label).length > 2 ? 30 : 24;
  const h = 21;
  const g = 2.5;
  if (W < w || H < h) return null;
  const x = source.x;
  const y = source.y;
  const r = x + source.w;
  const b = y + source.h;
  const cx = (x + r - w) / 2;
  const cy = (y + b - h) / 2;
  const spots: ReadonlyArray<readonly [number, number]> = [
    [x, y - h - g],
    [r - w, y - h - g],
    [cx, y - h - g],
    [x, b + g],
    [r - w, b + g],
    [cx, b + g],
    [x - w - g, y],
    [r + g, y],
    [x - w - g, cy],
    [r + g, cy],
    [x - w - g, b - h],
    [r + g, b - h],
    [x, y],
    [r - w, y],
    [x, b - h],
    [r - w, b - h],
  ];
  const blockers = [...occupied, ...otherSources].map((s) => expand(s, 1.25));
  for (const [a, d] of spots) {
    const rect: NormRect = { x: clamp(a, 0, W - w), y: clamp(d, 0, H - h), w, h };
    if (inside(rect, W, H) && !blockers.some((s) => overlap(s, rect) > 1e-6)) return rect;
  }
  return null;
}
