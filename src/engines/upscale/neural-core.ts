// Pure TypeScript port of Real-ESRGAN AnimeVideoV3 NCNN core (18-layer conv + PReLU,
// 4x PixelShuffle + residual, bicubic 2x downsample). Zero DOM or WebGL dependencies.

import { ComicFlipError } from '../../core/errors';

export const TILE = 96;
export const HALO = 20;
export const MAX_SOURCE_PIXELS = 10_000_000;
export const MAX_OUTPUT_PIXELS = 10_000_000;
export const MAX_EDGE = 4096;
export const WEIGHT_WIDTH = 578;
export const MODEL_BYTE_LENGTH = 1_247_368;
export const NCNN_FP16_MAGIC = 0x01306b47;
export const LAYER_COUNT = 18;

export interface UpscaleSize {
  w: number;
  h: number;
  scale: number;
}

export interface NeuralLayer {
  data: Float32Array;
  ig: number;
  og: number;
}

export function targetSize(w: number, h: number): UpscaleSize | null {
  if (
    !Number.isInteger(w) ||
    !Number.isInteger(h) ||
    w < 1 ||
    h < 1 ||
    w * h > MAX_SOURCE_PIXELS ||
    Math.max(w, h) > MAX_EDGE
  ) {
    return null;
  }
  const scale = Math.min(2, MAX_EDGE / Math.max(w, h), Math.sqrt(MAX_OUTPUT_PIXELS / (w * h)));
  if (scale < 0.999999) return null;
  return {
    w: Math.max(w, Math.floor(w * scale)),
    h: Math.max(h, Math.floor(h * scale)),
    scale,
  };
}

export function eligible(w: number, h: number): boolean {
  return targetSize(w, h) !== null;
}

/** Decode IEEE-754 binary16 (FP16) bit pattern to JS number (FP64). */
export function half(n: number): number {
  const s = n & 32768 ? -1 : 1;
  const e = (n >> 10) & 31;
  const m = n & 1023;
  if (e === 0) return s * m * Math.pow(2, -24);
  if (e === 31) return m ? NaN : s * Infinity;
  return s * (1 + m / 1024) * Math.pow(2, e - 15);
}

/**
 * Parse 18-layer NCNN FP16 AnimeVideoV3 weights (magic 0x01306b47).
 * Each weight texel stores a vec4 of output weights for one input channel & kernel
 * position; bias sits at x=576 and PReLU slope sits at x=577.
 */
export function parseWeights(bytes: Uint8Array): NeuralLayer[] {
  if (bytes.byteLength !== MODEL_BYTE_LENGTH) {
    throw new ComicFlipError('UPSCALE_NO_WEIGHTS', 'Invalid model byte length', {
      actual: bytes.byteLength,
      expected: MODEL_BYTE_LENGTH,
    });
  }
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const layers: NeuralLayer[] = [];
  let off = 0;

  for (let n = 0; n < LAYER_COUNT; n++) {
    const ci = n === 0 ? 3 : 64;
    const co = n === LAYER_COUNT - 1 ? 48 : 64;
    const count = ci * co * 9;
    const og = co / 4;
    const ig = Math.ceil(ci / 4);

    const magic = v.getUint32(off, true);
    if (magic !== NCNN_FP16_MAGIC) {
      throw new ComicFlipError('UPSCALE_NO_WEIGHTS', 'Unsupported weight format', {
        layer: n,
        magic,
      });
    }
    off += 4;

    const data = new Float32Array(WEIGHT_WIDTH * og * 4);
    for (let o = 0; o < co; o++) {
      const rowBase = (o >> 2) * WEIGHT_WIDTH;
      const ch = o & 3;
      for (let i = 0; i < ci * 9; i++) {
        data[(rowBase + i) * 4 + ch] = half(v.getUint16(off + 2 * (o * ci * 9 + i), true));
      }
    }
    off = (off + count * 2 + 3) & ~3;

    for (let o = 0; o < co; o++) {
      data[((o >> 2) * WEIGHT_WIDTH + 576) * 4 + (o & 3)] = v.getFloat32(off + o * 4, true);
    }
    off += co * 4;

    if (n < LAYER_COUNT - 1) {
      for (let o = 0; o < co; o++) {
        data[((o >> 2) * WEIGHT_WIDTH + 577) * 4 + (o & 3)] = v.getFloat32(off + o * 4, true);
      }
      off += co * 4;
    } else {
      for (let o = 0; o < co; o++) {
        data[((o >> 2) * WEIGHT_WIDTH + 577) * 4 + (o & 3)] = 1;
      }
    }

    layers.push({ data, ig, og });
  }

  if (off !== bytes.byteLength) {
    throw new ComicFlipError('UPSCALE_NO_WEIGHTS', 'Incomplete model weights', {
      offset: off,
      length: bytes.byteLength,
    });
  }
  return layers;
}

const BICUBIC_K = [-0.09375, 0.59375, 0.59375, -0.09375] as const;

function clip(v: number, max: number): number {
  return Math.max(0, Math.min(max, v));
}

/**
 * Reconstruct a 2x RGBA crop from the final 48-channel feature atlas
 * (12 stacked RGBA planes in PyTorch PixelShuffle order c*16 + ySub*4 + xSub),
 * adding the nearest-neighbor input residual and bicubic 2x downsampling.
 */
export function restore2(
  features: Float32Array,
  pixels: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
  l: number,
  t: number,
  r: number,
  b: number,
  hasAlpha = false,
): Uint8ClampedArray {
  const outW = (r - l) * 2;
  const outH = (b - t) * 2;
  const out = new Uint8ClampedArray(outW * outH * 4);
  const stride = 4 * h * w * 4;

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const baseX = l * 4 + x * 2;
      const baseY = t * 4 + y * 2;
      const o = (y * outW + x) * 4;
      let ch0 = 0;
      let ch1 = 0;
      let ch2 = 0;

      for (let dy = 0; dy < 4; dy++) {
        const ky = BICUBIC_K[dy] ?? 0;
        const sy = clip(baseY + dy - 1, h * 4 - 1);
        const iy = sy >> 2;
        const ySub = (sy & 3) * 4;
        for (let dx = 0; dx < 4; dx++) {
          const sx = clip(baseX + dx - 1, w * 4 - 1);
          const ix = sx >> 2;
          const sub = ySub + (sx & 3);
          const weight = (BICUBIC_K[dx] ?? 0) * ky;
          const p = (iy * w + ix) * 4;
          const idx = (((sub >> 2) * h + iy) * w + ix) * 4 + (sub & 3);
          ch0 += ((features[idx] ?? 0) + (pixels[p] ?? 0) / 255) * weight;
          ch1 += ((features[idx + stride] ?? 0) + (pixels[p + 1] ?? 0) / 255) * weight;
          ch2 += ((features[idx + stride * 2] ?? 0) + (pixels[p + 2] ?? 0) / 255) * weight;
        }
      }

      out[o] = Math.round(ch0 * 255);
      out[o + 1] = Math.round(ch1 * 255);
      out[o + 2] = Math.round(ch2 * 255);

      if (hasAlpha) {
        const xx = l + (x + 0.5) / 2 - 0.5;
        const yy = t + (y + 0.5) / 2 - 0.5;
        const ix = Math.floor(xx);
        const iy = Math.floor(yy);
        const fx = xx - ix;
        const fy = yy - iy;
        const alpha = (px: number, py: number): number =>
          pixels[(clip(py, h - 1) * w + clip(px, w - 1)) * 4 + 3] ?? 255;
        out[o + 3] = Math.round(
          (alpha(ix, iy) * (1 - fx) + alpha(ix + 1, iy) * fx) * (1 - fy) +
            (alpha(ix, iy + 1) * (1 - fx) + alpha(ix + 1, iy + 1) * fx) * fy,
        );
      } else {
        out[o + 3] = 255;
      }
    }
  }
  return out;
}

export const VS = `#version 300 es
void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.0-1.0,0.0,1.0);}`;

export const FS = `#version 300 es
precision highp float;precision highp int;precision highp sampler2D;
uniform sampler2D sourceTex,weightTex;
uniform int width,height,inputGroups;
out vec4 result;
void main(){
 ivec2 p=ivec2(gl_FragCoord.xy);int og=p.y/height;int y=p.y-og*height;
 vec4 v=texelFetch(weightTex,ivec2(576,og),0);
 for(int c=0;c<16;c++){
  if(c>=inputGroups)break;
  for(int ky=0;ky<3;ky++)for(int kx=0;kx<3;kx++){
   int px=p.x+kx-1,py=y+ky-1;if(px<0||px>=width||py<0||py>=height)continue;
   int k=ky*3+kx,wi=c*36+k;vec4 q=texelFetch(sourceTex,ivec2(px,py+c*height),0);
   v+=q.r*texelFetch(weightTex,ivec2(wi,og),0)+q.g*texelFetch(weightTex,ivec2(wi+9,og),0)+q.b*texelFetch(weightTex,ivec2(wi+18,og),0)+q.a*texelFetch(weightTex,ivec2(wi+27,og),0);
  }
 }
 result=mix(v*texelFetch(weightTex,ivec2(577,og),0),v,greaterThanEqual(v,vec4(0.0)));
}`;
