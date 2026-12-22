// WebGL2 runner for AnimeVideoV3 NCNN weights.
// Loads raw .bin weights from Cache API (user-provided) or relative './weights/animevideov3.bin'.

import { ComicFlipError } from '../../core/errors';
import {
  FS,
  HALO,
  TILE,
  VS,
  WEIGHT_WIDTH,
  parseWeights,
  restore2,
  targetSize,
  type NeuralLayer,
} from './neural-core';

export const DEFAULT_WEIGHTS_URL = './weights/animevideov3.bin';
export const CUSTOM_WEIGHTS_CACHE = 'comicflip-custom-weights-v1';
export const CUSTOM_WEIGHTS_CACHE_KEYS = [
  '/weights/animevideov3.bin',
  '/weights/custom-animevideov3.bin',
] as const;
const RETRY_TILE_EDGE = 48;
const BUDGET_MS = 300_000;
const FENCE_TIMEOUT_MS = 8_000;
const SLOW_CHECK_MS = 6_000;

export type NeuralImageSource = HTMLImageElement | HTMLCanvasElement | ImageBitmap;

export interface NeuralRunOptions {
  /** Raw .bin buffer or URL (defaults to './weights/animevideov3.bin'). */
  weights?: ArrayBuffer | Uint8Array | string;
  preferredTile?: number;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

interface GlEngine {
  tile(
    pixels: Uint8ClampedArray,
    w: number,
    h: number,
    alive: () => boolean,
  ): Promise<Float32Array | null>;
  dispose(): void;
  tileEdge: number;
}

type TrackedResource =
  | { kind: 'shader'; obj: WebGLShader }
  | { kind: 'program'; obj: WebGLProgram }
  | { kind: 'texture'; obj: WebGLTexture }
  | { kind: 'vao'; obj: WebGLVertexArrayObject }
  | { kind: 'fbo'; obj: WebGLFramebuffer };

const pause = (): Promise<void> => new Promise((ok) => setTimeout(ok, 8));

function sourceSize(im: NeuralImageSource): { width: number; height: number } {
  if ('naturalWidth' in im) return { width: im.naturalWidth, height: im.naturalHeight };
  return { width: im.width, height: im.height };
}

async function readCachedWeights(signal?: AbortSignal): Promise<ArrayBuffer | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(CUSTOM_WEIGHTS_CACHE);
    for (const key of CUSTOM_WEIGHTS_CACHE_KEYS) {
      if (signal?.aborted) return null;
      const match = await cache.match(key);
      if (match) return await match.arrayBuffer();
    }
  } catch {
    // Ignore unavailable or blocked Cache API and fall back to network fetch.
  }
  return null;
}

export async function loadNeuralWeights(
  source: ArrayBuffer | Uint8Array | string = DEFAULT_WEIGHTS_URL,
  signal?: AbortSignal,
): Promise<NeuralLayer[]> {
  if (source instanceof ArrayBuffer) return parseWeights(new Uint8Array(source));
  if (source instanceof Uint8Array) return parseWeights(source);

  if (source === DEFAULT_WEIGHTS_URL) {
    const cached = await readCachedWeights(signal);
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (cached) return parseWeights(new Uint8Array(cached));
  }

  let response: Response;
  try {
    response = await fetch(source, { signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ComicFlipError('UPSCALE_NO_WEIGHTS', 'Failed to fetch neural weights', {
      url: source,
    });
  }
  if (!response.ok) {
    throw new ComicFlipError('UPSCALE_NO_WEIGHTS', 'Neural weights not found', {
      url: source,
      status: response.status,
    });
  }
  const buffer = await response.arrayBuffer();
  return parseWeights(new Uint8Array(buffer));
}

function createEngine(layers: NeuralLayer[], preferred: number): GlEngine {
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
    failIfMajorPerformanceCaveat: true,
  });
  if (!gl) {
    throw new ComicFlipError('UPSCALE_NO_WEBGL2', 'Hardware WebGL2 is unavailable');
  }

  const objects: TrackedResource[] = [];
  const track = <T extends TrackedResource>(entry: T): T['obj'] => {
    objects.push(entry);
    return entry.obj;
  };

  function dispose(): void {
    for (let i = objects.length - 1; i >= 0; i--) {
      const entry = objects[i];
      if (!entry) continue;
      try {
        switch (entry.kind) {
          case 'shader':
            gl?.deleteShader(entry.obj);
            break;
          case 'program':
            gl?.deleteProgram(entry.obj);
            break;
          case 'texture':
            gl?.deleteTexture(entry.obj);
            break;
          case 'vao':
            gl?.deleteVertexArray(entry.obj);
            break;
          case 'fbo':
            gl?.deleteFramebuffer(entry.obj);
            break;
        }
      } catch {
        // Ignore cleanup failures after context loss.
      }
    }
    objects.length = 0;
    try {
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // Ignore if context is already lost.
    }
  }

  function check(): void {
    if (!gl || gl.isContextLost() || gl.getError() !== gl.NO_ERROR) {
      throw new ComicFlipError('UPSCALE_NO_WEBGL2', 'WebGL2 GPU error');
    }
  }

  function compileShader(type: number, src: string): WebGLShader {
    const raw = gl?.createShader(type);
    if (!raw || !gl) throw new ComicFlipError('UPSCALE_NO_WEBGL2', 'Failed to allocate shader');
    const shader = track({ kind: 'shader', obj: raw });
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new ComicFlipError('UPSCALE_NO_WEBGL2', 'Neural shader compilation failed');
    }
    return shader;
  }

  function createFloatTexture(w: number, h: number, data: Float32Array | null = null): WebGLTexture {
    const raw = gl?.createTexture();
    if (!raw || !gl) throw new ComicFlipError('UPSCALE_NO_WEBGL2', 'Failed to allocate texture');
    const tex = track({ kind: 'texture', obj: raw });
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, data);
    check();
    return tex;
  }

  try {
    const maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    const tileEdge = Math.min(preferred, Math.floor(maxTexture / 16) - 2 * HALO);
    if (!gl.getExtension('EXT_color_buffer_float') || tileEdge < 24 || maxTexture < WEIGHT_WIDTH) {
      throw new ComicFlipError('UPSCALE_NO_WEBGL2', 'EXT_color_buffer_float unsupported or texture limit too low');
    }

    const rawProgram = gl.createProgram();
    if (!rawProgram) throw new ComicFlipError('UPSCALE_NO_WEBGL2', 'Failed to allocate program');
    const program = track({ kind: 'program', obj: rawProgram });
    gl.attachShader(program, compileShader(gl.VERTEX_SHADER, VS));
    gl.attachShader(program, compileShader(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new ComicFlipError('UPSCALE_NO_WEBGL2', 'Neural program link failed');
    }
    gl.useProgram(program);

    const rawVao = gl.createVertexArray();
    if (!rawVao) throw new ComicFlipError('UPSCALE_NO_WEBGL2', 'Failed to allocate VAO');
    gl.bindVertexArray(track({ kind: 'vao', obj: rawVao }));

    const locSource = gl.getUniformLocation(program, 'sourceTex');
    const locWeight = gl.getUniformLocation(program, 'weightTex');
    const locWidth = gl.getUniformLocation(program, 'width');
    const locHeight = gl.getUniformLocation(program, 'height');
    const locInputGroups = gl.getUniformLocation(program, 'inputGroups');
    gl.uniform1i(locSource, 0);
    gl.uniform1i(locWeight, 1);

    const weightTextures = layers.map((layer) => createFloatTexture(WEIGHT_WIDTH, layer.og, layer.data));
    const texA = createFloatTexture(tileEdge + 2 * HALO, (tileEdge + 2 * HALO) * 16);
    const texB = createFloatTexture(tileEdge + 2 * HALO, (tileEdge + 2 * HALO) * 16);

    const rawFbo = gl.createFramebuffer();
    if (!rawFbo) throw new ComicFlipError('UPSCALE_NO_WEBGL2', 'Failed to allocate framebuffer');
    gl.bindFramebuffer(gl.FRAMEBUFFER, track({ kind: 'fbo', obj: rawFbo }));
    gl.disable(gl.BLEND);
    gl.disable(gl.DITHER);

    let fboChecked = false;

    async function waitFence(alive: () => boolean): Promise<boolean> {
      const sync = gl?.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!sync || !gl) throw new ComicFlipError('UPSCALE_NO_WEBGL2', 'WebGL2 fenceSync unavailable');
      gl.flush();
      const startedAt = Date.now();
      try {
        for (;;) {
          if (!alive()) return false;
          const status = gl.clientWaitSync(sync, 0, 0);
          if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) return true;
          if (Date.now() - startedAt > FENCE_TIMEOUT_MS) {
            throw new ComicFlipError('UPSCALE_GPU_TIMEOUT', 'GPU fragment timeout');
          }
          if (status === gl.WAIT_FAILED || gl.isContextLost()) {
            throw new ComicFlipError('UPSCALE_NO_WEBGL2', 'GPU sync failure');
          }
          await pause();
        }
      } finally {
        gl.deleteSync(sync);
      }
    }

    async function tile(
      pixels: Uint8ClampedArray,
      w: number,
      h: number,
      alive: () => boolean,
    ): Promise<Float32Array | null> {
      const input = new Float32Array(w * h * 4);
      for (let i = 0; i < pixels.length; i += 4) {
        input[i] = (pixels[i] ?? 0) / 255;
        input[i + 1] = (pixels[i + 1] ?? 0) / 255;
        input[i + 2] = (pixels[i + 2] ?? 0) / 255;
      }
      let src = texA;
      let dst = texB;
      gl?.activeTexture(gl.TEXTURE0);
      gl?.bindTexture(gl.TEXTURE_2D, src);
      gl?.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.FLOAT, input);
      gl?.uniform1i(locWidth, w);
      gl?.uniform1i(locHeight, h);

      for (let i = 0; i < layers.length; i++) {
        if (!alive() || !gl) return null;
        const layer = layers[i];
        const weightTex = weightTextures[i];
        if (!layer || !weightTex) continue;

        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, dst, 0);
        if (!fboChecked) {
          if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
            throw new ComicFlipError('UPSCALE_NO_WEBGL2', 'Float framebuffer incomplete');
          }
          fboChecked = true;
        }
        gl.viewport(0, 0, w, h * layer.og);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, src);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, weightTex);
        gl.uniform1i(locInputGroups, layer.ig);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (!(await waitFence(alive))) return null;
        check();
        const prev = src;
        src = dst;
        dst = prev;
      }

      const result = new Float32Array(w * h * 48);
      gl?.readPixels(0, 0, w, h * 12, gl.RGBA, gl.FLOAT, result);
      check();
      const first = result[0] ?? NaN;
      const last = result[result.length - 1] ?? NaN;
      if (!Number.isFinite(first) || !Number.isFinite(last)) {
        throw new ComicFlipError('UPSCALE_NO_WEBGL2', 'Non-finite GPU output');
      }
      return result;
    }

    return { tile, dispose, tileEdge };
  } catch (err) {
    dispose();
    throw err;
  }
}

let queue: Promise<unknown> = Promise.resolve();

async function runImpl(
  im: NeuralImageSource,
  layers: NeuralLayer[],
  options: NeuralRunOptions,
  preferred: number,
): Promise<HTMLCanvasElement | null> {
  const { width: w, height: h } = sourceSize(im);
  const size = targetSize(w, h);
  if (!size) {
    throw new ComicFlipError('UPSCALE_OUT_OF_BOUNDS', 'Source image dimensions exceed limits', {
      w,
      h,
    });
  }
  const { signal, onProgress } = options;
  if (signal?.aborted) return null;

  const startedAt = Date.now();
  const alive = (): boolean => !signal?.aborted && Date.now() - startedAt < BUDGET_MS;

  const original = document.createElement('canvas');
  const tileCanvas = document.createElement('canvas');
  const result = document.createElement('canvas');
  result.width = size.w;
  result.height = size.h;
  const ctx = result.getContext('2d');
  if (!ctx) throw new ComicFlipError('UPSCALE_NO_WEBGL2', '2D result canvas unavailable');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  let engine: GlEngine | undefined;
  let completed = false;
  try {
    engine = createEngine(layers, preferred);
    const edge = engine.tileEdge;
    const total = Math.ceil(w / edge) * Math.ceil(h / edge);
    let done = 0;

    for (let y = 0; y < h; y += edge) {
      for (let x = 0; x < w; x += edge) {
        if (!alive()) {
          if (signal?.aborted) return null;
          throw new ComicFlipError('UPSCALE_GPU_TIMEOUT', 'Upscale time budget exceeded');
        }
        const x2 = Math.min(w, x + edge);
        const y2 = Math.min(h, y + edge);
        const ex = Math.max(0, x - HALO);
        const ey = Math.max(0, y - HALO);
        const ex2 = Math.min(w, x2 + HALO);
        const ey2 = Math.min(h, y2 + HALO);
        const tw = ex2 - ex;
        const th = ey2 - ey;

        original.width = tw;
        original.height = th;
        const srcCtx = original.getContext('2d', { willReadFrequently: true });
        if (!srcCtx) throw new ComicFlipError('UPSCALE_NO_WEBGL2', '2D tile canvas unavailable');
        srcCtx.drawImage(im, ex, ey, tw, th, 0, 0, tw, th);
        const pixels = srcCtx.getImageData(0, 0, tw, th).data;

        let hasAlpha = false;
        for (let i = 3; i < pixels.length; i += 4) {
          if (pixels[i] !== 255) {
            hasAlpha = true;
            break;
          }
        }

        const features = await engine.tile(pixels, tw, th, alive);
        if (!features) {
          if (signal?.aborted) return null;
          throw new ComicFlipError('UPSCALE_GPU_TIMEOUT', 'Upscale time budget exceeded');
        }

        const bytes = restore2(features, pixels, tw, th, x - ex, y - ey, x2 - ex, y2 - ey, hasAlpha);
        const iw = (x2 - x) * 2;
        const ih = (y2 - y) * 2;
        const img = ctx.createImageData(iw, ih);
        img.data.set(bytes);

        if (size.w === w * 2 && size.h === h * 2) {
          ctx.putImageData(img, x * 2, y * 2);
        } else {
          tileCanvas.width = iw;
          tileCanvas.height = ih;
          tileCanvas.getContext('2d')?.putImageData(img, 0, 0);
          const dx = Math.round((x * size.w) / w);
          const dy = Math.round((y * size.h) / h);
          const dx2 = Math.round((x2 * size.w) / w);
          const dy2 = Math.round((y2 * size.h) / h);
          ctx.drawImage(tileCanvas, 0, 0, iw, ih, dx, dy, dx2 - dx, dy2 - dy);
        }

        onProgress?.(++done / total);
        const elapsed = Date.now() - startedAt;
        if (done >= 3 && elapsed > SLOW_CHECK_MS && (elapsed * total) / done > BUDGET_MS) {
          throw new ComicFlipError('UPSCALE_GPU_TIMEOUT', 'GPU too slow for this page');
        }
        await pause();
      }
    }

    completed = !signal?.aborted;
    return completed ? result : null;
  } finally {
    engine?.dispose();
    original.width = 1;
    original.height = 1;
    tileCanvas.width = 1;
    tileCanvas.height = 1;
    if (!completed) {
      result.width = 1;
      result.height = 1;
    }
  }
}

function shouldRetrySmallerTile(err: unknown): boolean {
  if (!(err instanceof ComicFlipError)) return false;
  if (err.code === 'UPSCALE_GPU_TIMEOUT') return true;
  if (err.code === 'UPSCALE_NO_WEBGL2' && /GPU error|allocate/i.test(err.message)) return true;
  return false;
}

export function runNeuralUpscale(
  im: NeuralImageSource,
  options: NeuralRunOptions = {},
): Promise<HTMLCanvasElement | null> {
  // ponytail: single global FIFO queue avoids concurrent WebGL2 contexts on mobile GPUs.
  const task = queue
    .catch(() => undefined)
    .then(async (): Promise<HTMLCanvasElement | null> => {
      if (options.signal?.aborted) return null;
      const layers = await loadNeuralWeights(options.weights, options.signal);
      if (options.signal?.aborted) return null;
      const preferred = options.preferredTile ?? TILE;
      try {
        return await runImpl(im, layers, options, preferred);
      } catch (err) {
        if (options.signal?.aborted) return null;
        if (preferred <= RETRY_TILE_EDGE || !shouldRetrySmallerTile(err)) throw err;
        options.onProgress?.(0);
        return runImpl(im, layers, options, RETRY_TILE_EDGE);
      }
    });
  queue = task.catch(() => undefined);
  return task;
}
