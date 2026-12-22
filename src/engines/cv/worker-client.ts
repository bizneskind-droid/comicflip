// Client for the CV Web Worker with graceful direct-call fallback when Worker is unavailable.
import { ComicFlipError } from '../../core/errors';
import type { PageCvAnalysis } from '../../core/types';
import {
  type AnalyzePageOptions,
  type CvWorkerRequest,
  type CvWorkerResponse,
  runAnalyzePage,
} from './cv.worker';

export interface CvWorkerClient {
  analyzePage(
    w: number,
    h: number,
    rgba: Uint8Array | Uint8ClampedArray,
    options?: AnalyzePageOptions,
  ): Promise<PageCvAnalysis>;
  dispose(): void;
}

interface PendingTask {
  resolve: (value: PageCvAnalysis) => void;
  reject: (reason: Error) => void;
}

export function createCvWorkerClient(): CvWorkerClient {
  let worker: Worker | null = null;
  let workerDisabled = typeof Worker === 'undefined';
  let nextId = 1;
  const pending = new Map<number, PendingTask>();

  const rejectAll = (error: Error): void => {
    for (const task of pending.values()) task.reject(error);
    pending.clear();
  };

  const ensureWorker = (): Worker | null => {
    if (workerDisabled) return null;
    if (worker) return worker;
    try {
      const instance = new Worker(new URL('./cv.worker.ts', import.meta.url), {
        type: 'module',
      });
      instance.onmessage = (event: MessageEvent<CvWorkerResponse>): void => {
        const msg = event.data;
        const task = pending.get(msg.id);
        if (!task) return;
        pending.delete(msg.id);
        if (msg.ok) task.resolve(msg.result);
        else task.reject(new ComicFlipError('CV_WORKER_FAILED', msg.error));
      };
      instance.onerror = (event): void => {
        const message = event.message || 'CV worker crashed';
        rejectAll(new ComicFlipError('CV_WORKER_FAILED', message));
        instance.terminate();
        worker = null;
        workerDisabled = true;
      };
      worker = instance;
      return instance;
    } catch {
      workerDisabled = true;
      return null;
    }
  };

  return {
    analyzePage(w, h, rgba, options = {}) {
      const active = ensureWorker();
      if (!active) {
        return Promise.resolve(runAnalyzePage(w, h, rgba, options));
      }
      const id = nextId++;
      // Copy into a dedicated buffer so transferring never detaches caller-owned memory.
      const copy = new Uint8Array(rgba.byteLength);
      copy.set(rgba);
      const payload: CvWorkerRequest = {
        id,
        type: 'analyzePage',
        w,
        h,
        rgba: copy.buffer,
        options,
      };
      return new Promise<PageCvAnalysis>((resolve, reject) => {
        pending.set(id, { resolve, reject });
        active.postMessage(payload, [copy.buffer]);
      });
    },

    dispose() {
      if (worker) {
        worker.terminate();
        worker = null;
      }
      rejectAll(new ComicFlipError('CV_WORKER_FAILED', 'CV worker disposed'));
    },
  };
}
