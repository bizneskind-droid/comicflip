import type * as PdfjsModule from 'pdfjs-dist';
import { ComicFlipError } from '../../core/errors';
import {
  ARCHIVE_LIMITS,
  type ComicMetadata,
  type ImportedPageSource,
} from '../../core/types';

const MAX_EDGE_PX = 2400;

let workerConfigured = false;

async function loadPdfjs(): Promise<typeof PdfjsModule> {
  const pdfjsLib = await import('pdfjs-dist');
  if (!workerConfigured && typeof window !== 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url,
    ).toString();
    workerConfigured = true;
  }
  return pdfjsLib;
}

function readPdfInfoString(info: Record<string, unknown>, key: string): string | undefined {
  const val = info[key];
  return typeof val === 'string' && val.trim() ? val.trim() : undefined;
}

function parsePdfMetadata(info: unknown): Partial<ComicMetadata> | undefined {
  if (!info || typeof info !== 'object') return undefined;
  const record = info as Record<string, unknown>;
  const meta: Partial<ComicMetadata> = {};
  const title = readPdfInfoString(record, 'Title');
  const author = readPdfInfoString(record, 'Author');
  const subject = readPdfInfoString(record, 'Subject');
  if (title) meta.title = title;
  if (author) meta.writer = author;
  if (subject) meta.summary = subject;
  return Object.keys(meta).length > 0 ? meta : undefined;
}

function canvasToBlob(canvas: OffscreenCanvas | HTMLCanvasElement): Promise<Blob> {
  if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
    return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
  }
  return new Promise<Blob>((resolve, reject) => {
    (canvas as HTMLCanvasElement).toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new ComicFlipError('PDF_RENDER_FAILED', 'Failed to encode PDF page canvas'));
      },
      'image/jpeg',
      0.92,
    );
  });
}

export async function openPdfArchive(file: Blob): Promise<ImportedPageSource> {
  if (file.size > ARCHIVE_LIMITS.MAX_BYTES) {
    throw new ComicFlipError('ARCHIVE_TOO_LARGE', 'PDF exceeds 220 MiB limit', {
      size: file.size,
      limit: ARCHIVE_LIMITS.MAX_BYTES,
    });
  }

  const pdfjsLib = await loadPdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data });

  let pdf: PdfjsModule.PDFDocumentProxy;
  try {
    pdf = await loadingTask.promise;
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'PasswordException') {
      throw new ComicFlipError('PDF_ENCRYPTED', 'PDF is password-protected');
    }
    throw new ComicFlipError('ARCHIVE_CORRUPT', 'Failed to open PDF document', {
      cause: err instanceof Error ? err.message : String(err),
    });
  }

  if (pdf.numPages <= 0) {
    await pdf.destroy();
    throw new ComicFlipError('ARCHIVE_NO_IMAGES', 'PDF contains no pages');
  }
  if (pdf.numPages > ARCHIVE_LIMITS.MAX_PAGES) {
    await pdf.destroy();
    throw new ComicFlipError('ARCHIVE_TOO_MANY_PAGES', 'PDF exceeds 600-page limit', {
      pages: pdf.numPages,
      limit: ARCHIVE_LIMITS.MAX_PAGES,
    });
  }

  let metadata: Partial<ComicMetadata> | undefined;
  try {
    const metaObj = await pdf.getMetadata();
    metadata = parsePdfMetadata(metaObj.info);
  } catch {
    // Metadata is optional; ignore extraction errors.
  }

  let disposed = false;

  return {
    format: 'pdf',
    count: pdf.numPages,
    metadata,
    async getPageSize(index: number): Promise<{ width: number; height: number }> {
      const page = await pdf.getPage(index + 1);
      const viewport = page.getViewport({ scale: 1 });
      const scale = Math.min(1, MAX_EDGE_PX / Math.max(viewport.width, viewport.height, 1));
      const result = {
        width: Math.max(1, Math.round(viewport.width * scale)),
        height: Math.max(1, Math.round(viewport.height * scale)),
      };
      page.cleanup();
      return result;
    },
    async getPageBlob(index: number, signal?: AbortSignal): Promise<Blob> {
      if (disposed) {
        throw new ComicFlipError('PDF_RENDER_FAILED', 'PDF source has been disposed');
      }
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (index < 0 || index >= pdf.numPages) {
        throw new RangeError(`Page index out of bounds: ${index}`);
      }

      const page = await pdf.getPage(index + 1);
      try {
        const baseViewport = page.getViewport({ scale: 1 });
        const maxSide = Math.max(baseViewport.width, baseViewport.height, 1);
        const scale = Math.min(2, MAX_EDGE_PX / maxSide);
        const viewport = page.getViewport({ scale });
        const width = Math.max(1, Math.round(viewport.width));
        const height = Math.max(1, Math.round(viewport.height));

        let canvas: OffscreenCanvas | HTMLCanvasElement;
        if (typeof OffscreenCanvas !== 'undefined') {
          canvas = new OffscreenCanvas(width, height);
        } else if (typeof document !== 'undefined') {
          const el = document.createElement('canvas');
          el.width = width;
          el.height = height;
          canvas = el;
        } else {
          throw new ComicFlipError(
            'PDF_RENDER_FAILED',
            'No canvas API available to rasterize PDF page',
          );
        }

        const context = canvas.getContext('2d') as CanvasRenderingContext2D | null;
        if (!context) {
          throw new ComicFlipError('PDF_RENDER_FAILED', 'Failed to acquire 2D canvas context');
        }

        const renderTask = page.render({
          canvasContext: context,
          canvas:
            typeof HTMLCanvasElement !== 'undefined' && canvas instanceof HTMLCanvasElement
              ? canvas
              : null,
          viewport,
        });

        const onAbort = () => renderTask.cancel();
        signal?.addEventListener('abort', onAbort, { once: true });
        try {
          await renderTask.promise;
        } finally {
          signal?.removeEventListener('abort', onAbort);
        }

        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        return await canvasToBlob(canvas);
      } catch (err) {
        if (err instanceof ComicFlipError || (err instanceof DOMException && err.name === 'AbortError')) {
          throw err;
        }
        throw new ComicFlipError('PDF_RENDER_FAILED', 'Failed to render PDF page', {
          page: index,
          cause: err instanceof Error ? err.message : String(err),
        });
      } finally {
        page.cleanup();
      }
    },
    dispose(): void {
      if (!disposed) {
        disposed = true;
        void pdf.destroy();
      }
    },
  };
}
