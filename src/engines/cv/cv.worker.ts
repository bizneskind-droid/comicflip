// Dedicated Web Worker for on-device CV analysis (zero DOM / React).
import type { PageCvAnalysis } from '../../core/types';
import { DETECTOR_VERSION, detectBubbles, toDetectedBubbles } from './bubble-detector';
import {
  PANEL_VERSION,
  assignPanels,
  detectPanelsPixels,
  orderBubbles,
  toDetectedPanels,
} from './reading-order';

export interface AnalyzePageOptions {
  manga?: boolean;
  rtl?: boolean;
}

export interface CvWorkerRequest {
  id: number;
  type: 'analyzePage';
  w: number;
  h: number;
  rgba: ArrayBuffer;
  options: AnalyzePageOptions;
}

export type CvWorkerResponse =
  | { id: number; ok: true; result: PageCvAnalysis }
  | { id: number; ok: false; error: string };

export function runAnalyzePage(
  w: number,
  h: number,
  rgba: Uint8Array | Uint8ClampedArray,
  options: AnalyzePageOptions = {},
): PageCvAnalysis {
  const rawBubbles = detectBubbles(w, h, rgba, { manga: options.manga });
  const rawPanels = detectPanelsPixels(w, h, rgba);
  const assigned = assignPanels(rawBubbles, rawPanels);
  const ordered = orderBubbles(assigned, Boolean(options.rtl));
  return {
    detectorVersion: DETECTOR_VERSION,
    panelVersion: PANEL_VERSION,
    bubbles: toDetectedBubbles(ordered),
    panels: toDetectedPanels(rawPanels),
  };
}

if (typeof self !== 'undefined' && typeof postMessage === 'function') {
  self.onmessage = (event: MessageEvent<CvWorkerRequest>): void => {
    const req = event.data;
    if (!req || req.type !== 'analyzePage') return;
    try {
      const result = runAnalyzePage(req.w, req.h, new Uint8Array(req.rgba), req.options);
      const response: CvWorkerResponse = { id: req.id, ok: true, result };
      self.postMessage(response);
    } catch (err) {
      const response: CvWorkerResponse = {
        id: req.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
      self.postMessage(response);
    }
  };
}
