// Pure TypeScript classical luminance unsharp mask ('quick' / 'hd').
// Zero DOM or React dependencies.

import type { UpscaleQuality } from '../../core/types';
import {
  MAX_EDGE,
  MAX_SOURCE_PIXELS as MAX_PIXELS,
  targetSize as neuralTargetSize,
  type UpscaleSize,
} from './neural-core';

export { MAX_EDGE, MAX_PIXELS };

export function targetSize(w: number, h: number, quality: UpscaleQuality): UpscaleSize | null {
  if (quality === 'off' || !Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1) {
    return null;
  }
  if (quality === 'neural') return neuralTargetSize(w, h);
  const scale = Math.min(
    quality === 'hd' ? 2 : 1,
    MAX_EDGE / Math.max(w, h),
    Math.sqrt(MAX_PIXELS / (w * h)),
  );
  // Never trade native resolution for a smaller enhanced image.
  if (scale < 0.999999) return null;
  return {
    w: Math.max(1, Math.floor(w * scale)),
    h: Math.max(1, Math.floor(h * scale)),
    scale,
  };
}

function lum(p: Uint8Array | Uint8ClampedArray, i: number): number {
  return ((p[i] ?? 0) * 77 + (p[i + 1] ?? 0) * 150 + (p[i + 2] ?? 0) * 29) / 256;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/**
 * Luminance-only unsharp mask bounded by neighboring tones.
 * Leaves flat fills alone and prevents bright/dark halos on ink strokes.
 */
export function sharpenRows(
  src: Uint8Array | Uint8ClampedArray,
  dst: Uint8ClampedArray,
  w: number,
  h: number,
  y0: number,
  y1: number,
  quality: 'quick' | 'hd',
): Uint8ClampedArray {
  const gain = quality === 'hd' ? 0.55 : 0.35;
  const cap = quality === 'hd' ? 18 : 12;
  const startY = Math.max(0, y0);
  const endY = Math.min(h, y1);

  for (let y = startY; y < endY; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const l = (y * w + Math.max(0, x - 1)) * 4;
      const r = (y * w + Math.min(w - 1, x + 1)) * 4;
      const u = (Math.max(0, y - 1) * w + x) * 4;
      const d = (Math.min(h - 1, y + 1) * w + x) * 4;
      if (
        src[i + 3] !== 255 ||
        src[l + 3] !== 255 ||
        src[r + 3] !== 255 ||
        src[u + 3] !== 255 ||
        src[d + 3] !== 255
      ) {
        continue;
      }
      const a = lum(src, i);
      const b = lum(src, l);
      const c = lum(src, r);
      const e = lum(src, u);
      const f = lum(src, d);
      const lo = Math.min(a, b, c, e, f);
      const hi = Math.max(a, b, c, e, f);
      const detail = a - (b + c + e + f) / 4;
      if (Math.abs(detail) < 2.5 || hi - lo < 7) continue;
      const delta = clamp(clamp(detail * gain, -cap, cap), lo - a, hi - a);
      for (let k = 0; k < 3; k++) {
        dst[i + k] = clamp((src[i + k] ?? 0) + delta, 0, 255);
      }
    }
  }
  return dst;
}
