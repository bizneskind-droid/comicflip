import { describe, expect, it } from 'vitest';
import {
  findMarker,
  fitCandidates,
  isEffect,
  layout,
  matches,
  readableRects,
} from '../../src/core/page-layout';
import {
  DETECTOR_VERSION,
  PANEL_VERSION,
  assignPanels,
  createCvWorkerClient,
  detectBubbles,
  detectPanelsPixels,
  detectPixels,
  hyphenate,
  isJapanese,
  orderBubbles,
  splitText,
} from '../../src/engines/cv';

function fillRect(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
  rw: number,
  rh: number,
  r: number,
  g: number,
  b: number,
): void {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(w, Math.ceil(x + rw));
  const y1 = Math.min(h, Math.ceil(y + rh));
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) {
      const i = (yy * w + xx) * 4;
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = 255;
    }
  }
}

function drawGlyphRow(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
  count: number,
  gw: number,
  gh: number,
  gap: number,
  r: number,
  g: number,
  b: number,
): void {
  for (let i = 0; i < count; i++) {
    const gx = x + i * (gw + gap);
    // Hollow glyph-like rectangle so fill ratio stays realistic (0.1..0.96).
    fillRect(rgba, w, h, gx, y, gw, 2, r, g, b);
    fillRect(rgba, w, h, gx, y + gh - 2, gw, 2, r, g, b);
    fillRect(rgba, w, h, gx, y, 2, gh, r, g, b);
    fillRect(rgba, w, h, gx + gw - 2, y, 2, gh, r, g, b);
  }
}

function makeSyntheticComicPage(): { w: number; h: number; rgba: Uint8ClampedArray } {
  const w = 400;
  const h = 600;
  const rgba = new Uint8ClampedArray(w * h * 4);
  // White page background (gutters)
  fillRect(rgba, w, h, 0, 0, w, h, 250, 250, 250);

  // Two side-by-side panels on top row, one wide panel on bottom row
  fillRect(rgba, w, h, 16, 16, 176, 268, 70, 80, 95);
  fillRect(rgba, w, h, 208, 16, 176, 268, 65, 75, 90);
  fillRect(rgba, w, h, 16, 304, 368, 280, 60, 70, 85);

  // White speech bubble with black border and dark text glyphs in top-left panel
  fillRect(rgba, w, h, 36, 40, 136, 72, 20, 20, 20);
  fillRect(rgba, w, h, 39, 43, 130, 66, 252, 252, 252);
  drawGlyphRow(rgba, w, h, 50, 56, 7, 9, 14, 5, 15, 15, 15);
  drawGlyphRow(rgba, w, h, 50, 76, 6, 9, 14, 5, 15, 15, 15);

  // Inverted dark bubble with white text in bottom panel
  fillRect(rgba, w, h, 110, 360, 180, 80, 235, 235, 235);
  fillRect(rgba, w, h, 114, 364, 172, 72, 18, 18, 18);
  drawGlyphRow(rgba, w, h, 128, 380, 8, 10, 14, 5, 248, 248, 248);
  drawGlyphRow(rgba, w, h, 128, 402, 7, 10, 14, 5, 248, 248, 248);

  return { w, h, rgba };
}

describe('CV bubble detector', () => {
  it('exports expected detector version and detects normal + inverted bubbles', () => {
    expect(DETECTOR_VERSION).toBe(12);
    const { w, h, rgba } = makeSyntheticComicPage();

    const raw = detectBubbles(w, h, rgba);
    expect(raw.length).toBeGreaterThanOrEqual(2);
    expect(raw.some((b) => b.source === 'contour' || b.source === 'text')).toBe(true);
    expect(raw.some((b) => b.source === 'inverse')).toBe(true);

    const typed = detectPixels(w, h, rgba);
    expect(typed.length).toBe(raw.length);
    for (const b of typed) {
      expect(b.id).toBeGreaterThan(0);
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(1.001);
      expect(b.y + b.h).toBeLessThanOrEqual(1.001);
      expect(typeof b.letters).toBe('number');
    }
  });
});

describe('CV reading order & panels', () => {
  it('detects panel layout and orders bubbles in LTR and RTL', () => {
    expect(PANEL_VERSION).toBe(4);
    const { w, h, rgba } = makeSyntheticComicPage();
    const panels = detectPanelsPixels(w, h, rgba);
    expect(panels.length).toBe(3);

    const bubbles = [
      { x: 0.1, y: 0.1, w: 0.15, h: 0.08, id: 'top-left' },
      { x: 0.65, y: 0.1, w: 0.15, h: 0.08, id: 'top-right' },
      { x: 0.4, y: 0.65, w: 0.2, h: 0.08, id: 'bottom' },
    ];
    const assigned = assignPanels(bubbles, panels);
    expect(orderBubbles(assigned, false).map((b) => b.id)).toEqual([
      'top-left',
      'top-right',
      'bottom',
    ]);
    expect(orderBubbles(assigned, true).map((b) => b.id)).toEqual([
      'top-right',
      'top-left',
      'bottom',
    ]);
  });
});

describe('CV lettering helpers', () => {
  it('hyphenates long Russian words and splits text at punctuation/word breaks', () => {
    const hyp = hyphenate('перераспределение');
    expect(hyp).toContain('\u00ad');
    expect(hyp.replaceAll('\u00ad', '')).toBe('перераспределение');

    expect(isJapanese({ source: 'こんにちは', kind: 'dialogue' })).toBe(true);
    expect(isJapanese({ source: 'Hello', kind: 'dialogue' })).toBe(false);
    expect(isJapanese({ source: 'ドン！', kind: 'sfx' })).toBe(false);

    const splits = splitText('Подожди немного! Я сейчас приду к тебе.');
    expect(splits.length).toBeGreaterThan(0);
    expect(splits[0]!.texts[0]).toBe('Подожди немного!');
    expect(splits[0]!.texts[1]).toBe('Я сейчас приду к тебе.');
  });
});

describe('CV page-layout matching', () => {
  it('matches translated items to detected regions, ignores SFX, trims blockers, and places markers', () => {
    expect(isEffect({ kind: 'sfx', source: 'BAM' })).toBe(true);
    expect(isEffect({ source: 'KABOOM!' })).toBe(true);
    expect(isEffect({ source: 'NO!' })).toBe(false);

    const hints = [
      {
        x: 0.1,
        y: 0.1,
        w: 0.2,
        h: 0.1,
        letters: { x: 0.12, y: 0.12, w: 0.16, h: 0.06 },
        lineBoxes: [{ x: 0.12, y: 0.12, w: 0.16, h: 0.03 }],
      },
      {
        x: 0.28,
        y: 0.1,
        w: 0.2,
        h: 0.1,
        letters: { x: 0.31, y: 0.12, w: 0.14, h: 0.06 },
        lineBoxes: [],
      },
    ];
    const items = [
      { id: 1, x: 0.105, y: 0.105, w: 0.19, h: 0.095, source: 'Hello' },
      { id: 2, x: 0.285, y: 0.105, w: 0.19, h: 0.095, source: 'World' },
      { id: 3, x: 0.6, y: 0.6, w: 0.1, h: 0.08, kind: 'sfx' as const, source: 'BOOM' },
    ];

    const matched = matches(items, hints);
    expect(matched[0]).toBe(hints[0]);
    expect(matched[1]).toBe(hints[1]);
    expect(matched[2]).toBeNull();

    const placements = layout(items, hints, 800, 1200);
    expect(placements[0]?.matched).toBe(true);
    expect(placements[0]?.rect).not.toBeNull();
    expect(placements[1]?.rect).not.toBeNull();
    expect(placements[2]?.rect).toBeNull();

    const fits = fitCandidates(placements[0]!, 800, 1200, [], []);
    expect(fits.length).toBeGreaterThan(0);

    const fallback = readableRects(placements[0], 800, 1200);
    expect(fallback.length).toBeGreaterThan(0);

    const marker = findMarker(placements[0]!.source, '1', 800, 1200, [], []);
    expect(marker).not.toBeNull();
  });
});

describe('CV worker client fallback', () => {
  it('runs analyzePage directly when Worker is unavailable in Node', async () => {
    const client = createCvWorkerClient();
    const { w, h, rgba } = makeSyntheticComicPage();
    const analysis = await client.analyzePage(w, h, rgba, { manga: false, rtl: false });
    expect(analysis.detectorVersion).toBe(DETECTOR_VERSION);
    expect(analysis.panelVersion).toBe(PANEL_VERSION);
    expect(analysis.panels.length).toBe(3);
    expect(analysis.bubbles.length).toBeGreaterThanOrEqual(2);
    client.dispose();
  });
});
