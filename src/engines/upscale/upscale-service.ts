// Unified UpscaleService: memory LRU (max 3 canvases / 16 MP), IndexedDB disk cache,
// neural WebGL2 runner with automatic fallback to classical 'hd' (cached under 'hd' key).

import { ComicFlipError } from '../../core/errors';
import type { UpscaleCacheStats, UpscaleQuality } from '../../core/types';
import {
  CUSTOM_WEIGHTS_CACHE,
  CUSTOM_WEIGHTS_CACHE_KEYS,
  runNeuralUpscale,
  type NeuralImageSource,
} from './neural-webgl';
import { sharpenRows, targetSize } from './sharpen';
import { UpscaleDiskCache, type UpscaleCacheQuality } from './upscale-cache';

const MAX_MEMORY_ENTRIES = 3;
const MAX_MEMORY_PIXELS = 16_000_000;
const STRIP_ROWS = 48;

export interface UpscaleServiceOptions {
  disk?: UpscaleDiskCache;
  weights?: ArrayBuffer | Uint8Array | string;
}

export interface UpscaleRequest {
  bookId: string;
  pageIndex: number;
  image: NeuralImageSource;
  quality: UpscaleQuality;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  /** Skip disk read/write (e.g. for ephemeral demo pages). */
  skipDisk?: boolean;
}

export interface UpscaleResult {
  canvas: HTMLCanvasElement | null;
  cacheHit: boolean;
  fallbackReason?: string;
}

interface MemoryEntry {
  canvas: HTMLCanvasElement;
  pixels: number;
  fallbackReason?: string;
}

const yieldFrame = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function sourceSize(im: NeuralImageSource): { width: number; height: number } {
  if ('naturalWidth' in im) return { width: im.naturalWidth, height: im.naturalHeight };
  return { width: im.width, height: im.height };
}

function memKey(bookId: string, pageIndex: number, quality: UpscaleCacheQuality): string {
  return JSON.stringify([bookId, pageIndex, quality]);
}

function isStickyNeuralError(err: unknown): boolean {
  if (!(err instanceof ComicFlipError)) return false;
  return err.code === 'UPSCALE_NO_WEBGL2' || err.code === 'UPSCALE_NO_WEIGHTS' || err.code === 'UPSCALE_GPU_TIMEOUT';
}

function loadDecodedImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode cached PNG'));
    img.src = url;
  });
}

export async function hasCustomNeuralWeights(): Promise<boolean> {
  if (typeof caches === 'undefined') return false;
  try {
    const cache = await caches.open(CUSTOM_WEIGHTS_CACHE);
    for (const key of CUSTOM_WEIGHTS_CACHE_KEYS) {
      if (await cache.match(key)) return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function resolveEffectiveUpscaleQuality(
  bookQuality: UpscaleQuality | undefined,
  defaultQuality: UpscaleQuality,
): UpscaleQuality {
  return bookQuality ?? defaultQuality;
}

async function processClassical(
  im: NeuralImageSource,
  quality: 'quick' | 'hd',
  signal?: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<HTMLCanvasElement | null> {
  const { width, height } = sourceSize(im);
  const size = targetSize(width, height, quality);
  if (!size || signal?.aborted) return null;

  const canvas = document.createElement('canvas');
  canvas.width = size.w;
  canvas.height = size.h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D canvas context unavailable');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(im, 0, 0, canvas.width, canvas.height);

  let previous: Uint8ClampedArray | null = null;
  const stride = canvas.width * 4;

  for (let y = 0; y < canvas.height; y += STRIP_ROWS) {
    if (signal?.aborted) return null;
    const end = Math.min(canvas.height, y + STRIP_ROWS);
    const top = Math.max(0, y - 1);
    const bottom = Math.min(canvas.height, end + 1);
    const imgData = ctx.getImageData(0, top, canvas.width, bottom - top);
    if (previous && y > 0) imgData.data.set(previous, 0);
    previous = imgData.data.slice((end - 1 - top) * stride, (end - top) * stride);
    const out = ctx.createImageData(canvas.width, bottom - top);
    out.data.set(imgData.data);
    sharpenRows(imgData.data, out.data, canvas.width, bottom - top, y - top, end - top, quality);
    ctx.putImageData(out, 0, top, 0, y - top, canvas.width, end - y);
    onProgress?.(end / canvas.height);
    await yieldFrame();
  }
  return signal?.aborted ? null : canvas;
}

export class UpscaleService {
  readonly disk: UpscaleDiskCache;
  private readonly weights?: ArrayBuffer | Uint8Array | string;
  private readonly memory = new Map<string, MemoryEntry>();
  private neuralFailed = '';
  private currentBookId = '';

  constructor(options: UpscaleServiceOptions = {}) {
    this.disk = options.disk ?? new UpscaleDiskCache();
    this.weights = options.weights;
  }

  resetNeuralFailure(): void {
    this.neuralFailed = '';
  }

  clearMemory(): void {
    this.memory.clear();
  }

  getCached(bookId: string, pageIndex: number, quality: UpscaleQuality): HTMLCanvasElement | null {
    if (quality === 'off') return null;
    const k = memKey(bookId, pageIndex, quality);
    const entry = this.memory.get(k);
    if (!entry) return null;
    this.memory.delete(k);
    this.memory.set(k, entry);
    return entry.canvas;
  }

  private putMemory(key: string, canvas: HTMLCanvasElement, fallbackReason?: string): void {
    const pixels = canvas.width * canvas.height;
    this.memory.delete(key);
    this.memory.set(key, { canvas, pixels, fallbackReason });

    let totalPixels = 0;
    for (const entry of this.memory.values()) totalPixels += entry.pixels;

    while (
      this.memory.size > MAX_MEMORY_ENTRIES ||
      (this.memory.size > 2 && totalPixels > MAX_MEMORY_PIXELS)
    ) {
      const oldestKey = this.memory.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.memory.get(oldestKey);
      if (oldest) totalPixels -= oldest.pixels;
      this.memory.delete(oldestKey);
    }
  }

  private async readDisk(
    bookId: string,
    pageIndex: number,
    quality: UpscaleCacheQuality,
    sourceW: number,
    sourceH: number,
    signal?: AbortSignal,
  ): Promise<HTMLCanvasElement | null> {
    let entryId = '';
    let url = '';
    try {
      const entry = await this.disk.get(bookId, pageIndex, quality, sourceW, sourceH);
      if (!entry || signal?.aborted) return null;
      entryId = entry.id;
      const expected = targetSize(sourceW, sourceH, quality);
      if (!expected || entry.width !== expected.w || entry.height !== expected.h) {
        this.disk.removeId(entryId).catch(() => undefined);
        return null;
      }
      url = URL.createObjectURL(entry.blob);
      const decoded = await loadDecodedImage(url);
      if (signal?.aborted) return null;
      if (decoded.naturalWidth !== entry.width || decoded.naturalHeight !== entry.height) {
        this.disk.removeId(entryId).catch(() => undefined);
        return null;
      }
      const canvas = document.createElement('canvas');
      canvas.width = entry.width;
      canvas.height = entry.height;
      canvas.getContext('2d')?.drawImage(decoded, 0, 0);
      return canvas;
    } catch {
      if (entryId && !signal?.aborted) {
        this.disk.removeId(entryId).catch(() => undefined);
      }
      return null;
    } finally {
      if (url) URL.revokeObjectURL(url);
    }
  }

  private persistDisk(
    bookId: string,
    pageIndex: number,
    quality: UpscaleCacheQuality,
    sourceW: number,
    sourceH: number,
    canvas: HTMLCanvasElement,
  ): void {
    this.disk
      .save(bookId, pageIndex, quality, sourceW, sourceH, canvas)
      .catch(() => undefined);
  }

  async enhancePage(req: UpscaleRequest): Promise<UpscaleResult> {
    const { bookId, pageIndex, image, quality, signal, onProgress, skipDisk } = req;
    if (quality === 'off' || signal?.aborted) return { canvas: null, cacheHit: false };

    if (this.currentBookId !== bookId) {
      this.clearMemory();
      this.currentBookId = bookId;
    }

    const k = memKey(bookId, pageIndex, quality);
    const existing = this.memory.get(k);
    if (existing) {
      this.memory.delete(k);
      this.memory.set(k, existing);
      return {
        canvas: existing.canvas,
        cacheHit: true,
        fallbackReason: existing.fallbackReason,
      };
    }

    const { width: srcW, height: srcH } = sourceSize(image);

    if (!skipDisk) {
      const fromDisk = await this.readDisk(bookId, pageIndex, quality, srcW, srcH, signal);
      if (signal?.aborted) return { canvas: null, cacheHit: false };
      if (fromDisk) {
        this.putMemory(k, fromDisk);
        return { canvas: fromDisk, cacheHit: true };
      }
    }

    let canvas: HTMLCanvasElement | null = null;
    let fallbackReason = quality === 'neural' ? this.neuralFailed : '';

    if (quality === 'neural' && !fallbackReason) {
      try {
        canvas = await runNeuralUpscale(image, {
          weights: this.weights,
          signal,
          onProgress,
        });
      } catch (err) {
        if (signal?.aborted) return { canvas: null, cacheHit: false };
        fallbackReason = err instanceof ComicFlipError ? err.code : String(err);
        if (isStickyNeuralError(err)) this.neuralFailed = fallbackReason;
      }
      if (!canvas && !fallbackReason && !signal?.aborted) {
        fallbackReason = 'UPSCALE_OUT_OF_BOUNDS';
      }
    } else if (quality !== 'neural') {
      canvas = await processClassical(image, quality, signal, onProgress);
    }

    if (signal?.aborted) return { canvas: null, cacheHit: false };

    // On neural failure, fall back to classical 'hd' and cache on disk under the 'hd' key.
    if (quality === 'neural' && fallbackReason) {
      let hdHit = false;
      if (!skipDisk) {
        canvas = await this.readDisk(bookId, pageIndex, 'hd', srcW, srcH, signal);
        hdHit = canvas !== null;
      }
      if (signal?.aborted) return { canvas: null, cacheHit: false };
      if (!canvas) canvas = await processClassical(image, 'hd', signal, onProgress);
      if (signal?.aborted) return { canvas: null, cacheHit: false };
      if (canvas) {
        this.putMemory(k, canvas, fallbackReason);
        if (!skipDisk && !hdHit) {
          this.persistDisk(bookId, pageIndex, 'hd', srcW, srcH, canvas);
        }
      }
      return { canvas, cacheHit: hdHit, fallbackReason };
    }

    if (canvas) {
      this.putMemory(k, canvas);
      if (!skipDisk) this.persistDisk(bookId, pageIndex, quality, srcW, srcH, canvas);
    }
    return { canvas, cacheHit: false };
  }

  stats(): Promise<UpscaleCacheStats> {
    return this.disk.stats();
  }

  trim(limitMib: number): Promise<UpscaleCacheStats> {
    return this.disk.trim(limitMib);
  }

  async clearAll(): Promise<void> {
    this.clearMemory();
    await this.disk.clear();
  }

  async removeBook(bookId: string): Promise<void> {
    if (this.currentBookId === bookId) this.clearMemory();
    await this.disk.removeBook(bookId);
  }
}
