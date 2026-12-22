import 'fake-indexeddb/auto';
import { describe, expect, it, afterEach } from 'vitest';
import {
  eligible,
  half,
  loadNeuralWeights,
  neuralTargetSize,
  parseWeights,
  restore2,
  sharpenRows,
  targetSize,
  planEviction,
  cacheKey,
  clampCacheLimit,
  UpscaleDiskCache,
  DEFAULT_LIMIT_MIB,
  DEFAULT_WEIGHTS_URL,
  MODEL_BYTE_LENGTH,
  NCNN_FP16_MAGIC,
  TOUCH_DEBOUNCE_MS,
  MIB,
} from '../../src/engines/upscale';
import {
  CUSTOM_WEIGHTS_CACHE,
  CUSTOM_WEIGHTS_CACHE_KEYS,
} from '../../src/engines/upscale/neural-webgl';
import { ComicFlipError } from '../../src/core/errors';

function makeValidWeightsBuffer(): Uint8Array<ArrayBuffer> {
  const raw = new ArrayBuffer(MODEL_BYTE_LENGTH);
  const buf = new Uint8Array(raw);
  const view = new DataView(raw);
  let off = 0;
  for (let n = 0; n < 18; n++) {
    const ci = n === 0 ? 3 : 64;
    const co = n === 17 ? 48 : 64;
    view.setUint32(off, NCNN_FP16_MAGIC, true);
    off += 4;
    view.setUint16(off, 0x3c00, true); // first weight = 1.0
    off = (off + ci * co * 9 * 2 + 3) & ~3;
    view.setFloat32(off, 0.25, true); // first bias = 0.25
    off += co * 4;
    if (n < 17) {
      view.setFloat32(off, 0.5, true); // first PReLU = 0.5
      off += co * 4;
    }
  }
  return buf;
}

describe('neural-core', () => {
  it('decodes IEEE-754 FP16 values accurately', () => {
    expect(half(0x0000)).toBe(0);
    expect(Object.is(half(0x8000), -0)).toBe(true);
    expect(half(0x3c00)).toBe(1);
    expect(half(0xc000)).toBe(-2);
    expect(half(0x3555)).toBeCloseTo(1 / 3, 3);
    expect(half(0x0001)).toBeCloseTo(Math.pow(2, -24), 12);
    expect(half(0x7c00)).toBe(Infinity);
    expect(half(0xfc00)).toBe(-Infinity);
    expect(Number.isNaN(half(0x7c01))).toBe(true);
  });

  it('computes eligible and targetSize bounds for neural', () => {
    expect(eligible(1000, 1500)).toBe(true);
    expect(neuralTargetSize(1000, 1500)).toEqual({ w: 2000, h: 3000, scale: 2 });
    // Pixel-cap bound: sqrt(10M / 6M) * 3000 = 3872
    expect(neuralTargetSize(3000, 2000)?.w).toBe(3872);
    // Edge-cap bound: 4096 / 3000 * 3000 = 4096
    expect(neuralTargetSize(3000, 1000)?.w).toBe(4096);
    expect(neuralTargetSize(4096, 2000)?.scale).toBe(1);
    expect(neuralTargetSize(4097, 100)).toBeNull();
    expect(neuralTargetSize(0, 100)).toBeNull();
    expect(neuralTargetSize(100.5, 100)).toBeNull();
    expect(neuralTargetSize(4000, 3000)).toBeNull();
  });

  it('rejects invalid weight buffers with UPSCALE_NO_WEIGHTS', () => {
    expect(() => parseWeights(new Uint8Array(16))).toThrowError(ComicFlipError);
    try {
      parseWeights(new Uint8Array(16));
    } catch (err) {
      expect((err as ComicFlipError).code).toBe('UPSCALE_NO_WEIGHTS');
    }

    const badMagic = new Uint8Array(MODEL_BYTE_LENGTH);
    try {
      parseWeights(badMagic);
      expect.unreachable('should reject bad magic');
    } catch (err) {
      expect(err).toBeInstanceOf(ComicFlipError);
      expect((err as ComicFlipError).code).toBe('UPSCALE_NO_WEIGHTS');
    }
  });

  it('parses a valid 18-layer NCNN FP16 buffer', () => {
    const buf = makeValidWeightsBuffer();
    const layers = parseWeights(buf);
    expect(layers).toHaveLength(18);
    expect(layers[0]?.ig).toBe(1);
    expect(layers[0]?.og).toBe(16);
    expect(layers[0]?.data[0]).toBe(1);
    expect(layers[0]?.data[576 * 4]).toBeCloseTo(0.25, 5);
    expect(layers[0]?.data[577 * 4]).toBeCloseTo(0.5, 5);
    expect(layers[17]?.og).toBe(12);
    expect(layers[17]?.data[577 * 4]).toBe(1);
  });

  it('reconstructs residual pixels in restore2 with zero features', () => {
    const w = 2;
    const h = 2;
    const features = new Float32Array(w * h * 48);
    const pixels = new Uint8ClampedArray([
      100, 150, 200, 255,
      100, 150, 200, 255,
      100, 150, 200, 255,
      100, 150, 200, 255,
    ]);
    const out = restore2(features, pixels, w, h, 0, 0, w, h, false);
    expect(out.length).toBe(4 * 4 * 4);
    expect(out[0]).toBe(100);
    expect(out[1]).toBe(150);
    expect(out[2]).toBe(200);
    expect(out[3]).toBe(255);
  });
});

describe('sharpen', () => {
  it('computes classical targetSize for off/quick/hd', () => {
    expect(targetSize(800, 1200, 'off')).toBeNull();
    expect(targetSize(800, 1200, 'quick')).toEqual({ w: 800, h: 1200, scale: 1 });
    expect(targetSize(800, 1200, 'hd')).toEqual({ w: 1600, h: 2400, scale: 2 });
    expect(targetSize(4096, 1000, 'hd')).toEqual({ w: 4096, h: 1000, scale: 1 });
    expect(targetSize(5000, 1000, 'quick')).toBeNull();
  });

  it('leaves flat regions unchanged and enhances high-contrast edges without overshoot', () => {
    const w = 3;
    const h = 3;
    const flat = new Uint8ClampedArray(w * h * 4).fill(128);
    for (let i = 3; i < flat.length; i += 4) flat[i] = 255;
    const flatDst = new Uint8ClampedArray(flat);
    sharpenRows(flat, flatDst, w, h, 0, h, 'hd');
    expect(Array.from(flatDst)).toEqual(Array.from(flat));

    // Bright center surrounded by dark pixels
    const edge = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const v = i === 4 ? 180 : 100;
      edge[i * 4] = v;
      edge[i * 4 + 1] = v;
      edge[i * 4 + 2] = v;
      edge[i * 4 + 3] = 255;
    }
    const edgeDst = new Uint8ClampedArray(edge);
    sharpenRows(edge, edgeDst, w, h, 0, h, 'hd');
    // Bounded by neighbor max (180), so no bright halo above 180
    expect(edgeDst[4 * 4]).toBe(180);

    // Mid-bright pixel next to a bright neighbor gets boosted up to max neighbor tone
    const mid = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const v = i === 4 ? 150 : i === 5 ? 190 : 100;
      mid[i * 4] = v;
      mid[i * 4 + 1] = v;
      mid[i * 4 + 2] = v;
      mid[i * 4 + 3] = 255;
    }
    const midDst = new Uint8ClampedArray(mid);
    sharpenRows(mid, midDst, w, h, 0, h, 'hd');
    expect(midDst[4 * 4]!).toBeGreaterThan(150);
    expect(midDst[4 * 4]!).toBeLessThanOrEqual(190);
  });

  it('skips pixels touching transparent neighbors', () => {
    const w = 3;
    const h = 3;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const v = i === 4 ? 150 : i === 5 ? 200 : 100;
      src[i * 4] = v;
      src[i * 4 + 1] = v;
      src[i * 4 + 2] = v;
      src[i * 4 + 3] = i === 5 ? 128 : 255;
    }
    const dst = new Uint8ClampedArray(src);
    sharpenRows(src, dst, w, h, 1, 2, 'hd');
    expect(dst[4 * 4]).toBe(150);
  });
});

describe('upscale-cache', () => {
  const caches: UpscaleDiskCache[] = [];

  afterEach(async () => {
    while (caches.length) {
      const c = caches.pop();
      if (c) {
        await c.clear();
        c.close();
      }
    }
  });

  it('clamps cache limits to allowed MiB values', () => {
    expect(clampCacheLimit(512)).toBe(512);
    expect(clampCacheLimit(2048)).toBe(2048);
    expect(clampCacheLimit(999)).toBe(DEFAULT_LIMIT_MIB);
    expect(clampCacheLimit(NaN)).toBe(DEFAULT_LIMIT_MIB);
  });

  it('plans deterministic LRU eviction by used timestamp and id tie-break', () => {
    const rows = [
      { id: 'b', bytes: 100, used: 10 },
      { id: 'a', bytes: 100, used: 10 },
      { id: 'c', bytes: 100, used: 20 },
    ];
    expect(planEviction(rows, 200, 10)).toEqual({ drop: ['a'], bytes: 200, count: 2 });
    expect(planEviction(rows, 1000, 1)).toEqual({ drop: ['a', 'b'], bytes: 100, count: 1 });
  });

  it('stores, retrieves, deletes by bookId index, and respects clear epoch in IndexedDB', async () => {
    const cache = new UpscaleDiskCache({ dbName: `cf-test-${Date.now()}-${Math.random()}`, limitMib: 256 });
    caches.push(cache);

    const pngA = new Blob([new Uint8Array(64)], { type: 'image/png' });
    const pngB = new Blob([new Uint8Array(96)], { type: 'image/png' });

    const s1 = await cache.saveBlob('book-1', 0, 'hd', 400, 600, 800, 1200, pngA);
    expect(s1).toEqual({ entries: 1, bytes: 64, limitBytes: 256 * MIB });

    const s2 = await cache.saveBlob('book-2', 0, 'quick', 400, 600, 400, 600, pngB);
    expect(s2).toEqual({ entries: 2, bytes: 160, limitBytes: 256 * MIB });

    const hit = await cache.get('book-1', 0, 'hd', 400, 600);
    expect(hit).not.toBeNull();
    expect(hit?.id).toBe(cacheKey('book-1', 0, 'hd', 400, 600));
    expect(hit?.width).toBe(800);
    expect(hit?.height).toBe(1200);
    expect(hit?.blob.size).toBe(64);

    // Mismatched source dims return null
    expect(await cache.get('book-1', 0, 'hd', 401, 600)).toBeNull();

    // Remove by bookId index leaves book-2 intact
    await cache.removeBook('book-1');
    expect(await cache.get('book-1', 0, 'hd', 400, 600)).toBeNull();
    expect(await cache.stats()).toEqual({ entries: 1, bytes: 96, limitBytes: 256 * MIB });

    // Writing to a deleted book is ignored
    expect(await cache.saveBlob('book-1', 1, 'hd', 400, 600, 800, 1200, pngA)).toBeNull();

    // Clear resets epoch and allows storing book-1 again
    await cache.clear();
    expect(await cache.stats()).toEqual({ entries: 0, bytes: 0, limitBytes: 256 * MIB });
    expect(await cache.saveBlob('book-1', 1, 'hd', 400, 600, 800, 1200, pngA)).not.toBeNull();

    // Touch debounce constant check
    expect(TOUCH_DEBOUNCE_MS).toBe(60_000);
  });
});

describe('neural weights loading', () => {
  const originalCaches = globalThis.caches;
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    Object.defineProperty(globalThis, 'caches', {
      value: originalCaches,
      configurable: true,
      writable: true,
    });
    globalThis.fetch = originalFetch;
  });

  it('uses a relative default weights URL for subpath and Capacitor builds', () => {
    expect(DEFAULT_WEIGHTS_URL).toBe('./weights/animevideov3.bin');
    expect(DEFAULT_WEIGHTS_URL.startsWith('./')).toBe(true);
    expect(CUSTOM_WEIGHTS_CACHE).toBe('comicflip-custom-weights-v1');
    expect(CUSTOM_WEIGHTS_CACHE_KEYS).toContain('/weights/animevideov3.bin');
  });

  it('prefers custom weights stored in Cache API before calling fetch', async () => {
    const valid = makeValidWeightsBuffer();
    const matchedKeys: string[] = [];
    let fetchCalls = 0;

    Object.defineProperty(globalThis, 'caches', {
      value: {
        open: async (name: string) => {
          expect(name).toBe(CUSTOM_WEIGHTS_CACHE);
          return {
            match: async (key: string) => {
              matchedKeys.push(key);
              if (key === '/weights/animevideov3.bin') {
                return new Response(new Uint8Array(valid));
              }
              return undefined;
            },
          };
        },
      },
      configurable: true,
      writable: true,
    });

    globalThis.fetch = (async () => {
      fetchCalls++;
      return new Response(null, { status: 404 });
    }) as typeof fetch;

    const layers = await loadNeuralWeights();
    expect(layers).toHaveLength(18);
    expect(matchedKeys).toEqual(['/weights/animevideov3.bin']);
    expect(fetchCalls).toBe(0);
  });

  it('falls back to relative fetch when custom Cache API has no weights', async () => {
    const valid = makeValidWeightsBuffer();
    const fetchedUrls: string[] = [];
    const matchedKeys: string[] = [];

    Object.defineProperty(globalThis, 'caches', {
      value: {
        open: async () => ({
          match: async (key: string) => {
            matchedKeys.push(key);
            return undefined;
          },
        }),
      },
      configurable: true,
      writable: true,
    });

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      fetchedUrls.push(String(input));
      return new Response(new Uint8Array(valid), { status: 200 });
    }) as typeof fetch;

    const layers = await loadNeuralWeights();
    expect(layers).toHaveLength(18);
    expect(matchedKeys).toEqual([...CUSTOM_WEIGHTS_CACHE_KEYS]);
    expect(fetchedUrls).toEqual(['./weights/animevideov3.bin']);
  });
});
