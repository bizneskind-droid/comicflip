import { createExtractorFromData, type FileHeader } from 'node-unrar-js';
import { ComicFlipError } from '../../core/errors';
import {
  ARCHIVE_LIMITS,
  type ComicMetadata,
  type ImportedPageSource,
} from '../../core/types';
import { parseComicInfoXml } from './comic-info';
import {
  compareArchiveNames,
  imageMimeType,
  isComicInfoEntry,
  isIgnoredEntry,
  isImageEntry,
  normalizeEntryPath,
} from './sniff';

let cachedWasmPromise: Promise<ArrayBuffer> | null = null;

function loadUnrarWasm(): Promise<ArrayBuffer> {
  if (!cachedWasmPromise) {
    cachedWasmPromise = fetch('/wasm/unrar.wasm')
      .then((res) => {
        if (!res.ok) {
          throw new ComicFlipError('ARCHIVE_CORRUPT', `Failed to load unrar.wasm (HTTP ${res.status})`);
        }
        return res.arrayBuffer();
      })
      .catch((err) => {
        cachedWasmPromise = null;
        throw err;
      });
  }
  return cachedWasmPromise;
}

export async function openRarArchive(
  file: Blob,
  wasmBinary?: ArrayBuffer,
): Promise<ImportedPageSource> {
  if (file.size > ARCHIVE_LIMITS.MAX_BYTES) {
    throw new ComicFlipError('ARCHIVE_TOO_LARGE', 'Archive exceeds 220 MiB limit', {
      size: file.size,
      limit: ARCHIVE_LIMITS.MAX_BYTES,
    });
  }

  const data = await file.arrayBuffer();
  const wasm = wasmBinary ?? (await loadUnrarWasm());

  let extractor;
  try {
    extractor = await createExtractorFromData({ wasmBinary: wasm, data });
  } catch (err) {
    throw new ComicFlipError('ARCHIVE_CORRUPT', 'Failed to initialize RAR extractor', {
      cause: err instanceof Error ? err.message : String(err),
    });
  }

  let list;
  try {
    list = extractor.getFileList();
  } catch (err) {
    throw new ComicFlipError('ARCHIVE_CORRUPT', 'Failed to read RAR file list', {
      cause: err instanceof Error ? err.message : String(err),
    });
  }

  if (list.arcHeader.flags.volume) {
    throw new ComicFlipError('ARCHIVE_MULTIVOLUME', 'Multi-volume RAR archives are not supported');
  }
  if (list.arcHeader.flags.headerEncrypted) {
    throw new ComicFlipError('ARCHIVE_ENCRYPTED', 'RAR archive headers are encrypted');
  }

  const pages: FileHeader[] = [];
  const seen = new Set<string>();
  let infoHeader: FileHeader | undefined;
  let declaredBytes = 0;
  let entryCount = 0;

  for (const header of list.fileHeaders) {
    if (++entryCount > ARCHIVE_LIMITS.MAX_ENTRIES) {
      throw new ComicFlipError('ARCHIVE_TOO_MANY_ENTRIES', 'RAR contains too many entries', {
        entries: entryCount,
        limit: ARCHIVE_LIMITS.MAX_ENTRIES,
      });
    }
    if (header.flags.directory) continue;
    const norm = normalizeEntryPath(header.name);
    if (isIgnoredEntry(norm)) continue;

    const isPage = isImageEntry(norm);
    const isInfo = !isPage && isComicInfoEntry(norm);
    if (!isPage && !isInfo) continue;

    if (header.flags.encrypted) {
      throw new ComicFlipError('ARCHIVE_ENCRYPTED', 'RAR contains password-protected files', {
        file: header.name,
      });
    }
    if (!Number.isSafeInteger(header.unpSize) || header.unpSize < 0) {
      throw new ComicFlipError('ARCHIVE_CORRUPT', 'Invalid uncompressed size in RAR header', {
        file: header.name,
      });
    }

    if (isPage) {
      if (seen.has(header.name)) {
        throw new ComicFlipError('ARCHIVE_CORRUPT', 'Duplicate page entry name in RAR', {
          file: header.name,
        });
      }
      seen.add(header.name);
      pages.push(header);
      declaredBytes += header.unpSize;
      if (pages.length > ARCHIVE_LIMITS.MAX_PAGES) {
        throw new ComicFlipError('ARCHIVE_TOO_MANY_PAGES', 'RAR exceeds 600-page limit', {
          pages: pages.length,
          limit: ARCHIVE_LIMITS.MAX_PAGES,
        });
      }
      if (declaredBytes > ARCHIVE_LIMITS.MAX_BYTES) {
        throw new ComicFlipError('ARCHIVE_TOO_LARGE', 'Uncompressed RAR exceeds 220 MiB limit', {
          declaredBytes,
          limit: ARCHIVE_LIMITS.MAX_BYTES,
        });
      }
    } else if (!infoHeader && header.unpSize <= ARCHIVE_LIMITS.MAX_COMICINFO_BYTES) {
      infoHeader = header;
    }
  }

  if (pages.length === 0) {
    throw new ComicFlipError('ARCHIVE_NO_IMAGES', 'RAR archive contains no supported images');
  }

  pages.sort((a, b) => compareArchiveNames(a.name, b.name));

  let metadata: Partial<ComicMetadata> | undefined;
  if (infoHeader) {
    const infoName = infoHeader.name;
    for (const f of extractor.extract({ files: [infoName] }).files) {
      if (f.fileHeader.name === infoName && f.extraction) {
        if (f.extraction.byteLength <= ARCHIVE_LIMITS.MAX_COMICINFO_BYTES) {
          const parsed = parseComicInfoXml(new TextDecoder().decode(f.extraction));
          if (Object.keys(parsed).length > 0) metadata = parsed;
        }
        break;
      }
    }
  }

  let disposed = false;

  return {
    format: 'rar',
    count: pages.length,
    metadata,
    // ponytail: extracts one entry per call; if solid RAR archives become slow, cache or batch in a worker.
    async getPageBlob(index: number, signal?: AbortSignal): Promise<Blob> {
      if (disposed) {
        throw new ComicFlipError('ARCHIVE_CORRUPT', 'Archive source has been disposed');
      }
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const header = pages[index];
      if (!header) {
        throw new RangeError(`Page index out of bounds: ${index}`);
      }
      const targetName = header.name;
      for (const f of extractor.extract({ files: [targetName] }).files) {
        if (f.fileHeader.name === targetName) {
          const bytes = f.extraction;
          if (!bytes || bytes.byteLength !== header.unpSize) {
            throw new ComicFlipError('ARCHIVE_CORRUPT', `Failed to extract RAR entry: ${targetName}`);
          }
          if (signal?.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          return new Blob(
            [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer],
            { type: imageMimeType(targetName) },
          );
        }
      }
      throw new ComicFlipError('ARCHIVE_CORRUPT', `RAR entry not found: ${targetName}`);
    },
    dispose(): void {
      disposed = true;
    },
  };
}
