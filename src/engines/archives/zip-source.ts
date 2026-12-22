import JSZip, { type JSZipObject } from 'jszip';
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

interface ZipInternalData {
  _data?: { uncompressedSize?: number };
}

function getUncompressedSize(entry: JSZipObject): number | undefined {
  const size = (entry as unknown as ZipInternalData)._data?.uncompressedSize;
  return typeof size === 'number' && Number.isFinite(size) && size >= 0 ? size : undefined;
}

export async function openZipArchive(file: Blob): Promise<ImportedPageSource> {
  if (file.size > ARCHIVE_LIMITS.MAX_BYTES) {
    throw new ComicFlipError('ARCHIVE_TOO_LARGE', 'Archive exceeds 220 MiB limit', {
      size: file.size,
      limit: ARCHIVE_LIMITS.MAX_BYTES,
    });
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(await file.arrayBuffer());
  } catch (err) {
    throw new ComicFlipError('ARCHIVE_CORRUPT', 'Failed to read ZIP archive', {
      cause: err instanceof Error ? err.message : String(err),
    });
  }

  const all = Object.values(zip.files);
  if (all.length > ARCHIVE_LIMITS.MAX_ENTRIES) {
    throw new ComicFlipError('ARCHIVE_TOO_MANY_ENTRIES', 'ZIP contains too many entries', {
      entries: all.length,
      limit: ARCHIVE_LIMITS.MAX_ENTRIES,
    });
  }

  const pages: JSZipObject[] = [];
  let infoEntry: JSZipObject | undefined;
  let declaredBytes = 0;

  for (const entry of all) {
    if (entry.dir) continue;
    const norm = normalizeEntryPath(entry.name);
    if (isIgnoredEntry(norm)) continue;
    if (isImageEntry(norm)) {
      pages.push(entry);
      const size = getUncompressedSize(entry);
      if (size !== undefined) declaredBytes += size;
    } else if (!infoEntry && isComicInfoEntry(norm)) {
      const size = getUncompressedSize(entry);
      if (size === undefined || size <= ARCHIVE_LIMITS.MAX_COMICINFO_BYTES) {
        infoEntry = entry;
      }
    }
  }

  if (pages.length === 0) {
    throw new ComicFlipError('ARCHIVE_NO_IMAGES', 'ZIP archive contains no supported images');
  }
  if (pages.length > ARCHIVE_LIMITS.MAX_PAGES) {
    throw new ComicFlipError('ARCHIVE_TOO_MANY_PAGES', 'ZIP exceeds 600-page limit', {
      pages: pages.length,
      limit: ARCHIVE_LIMITS.MAX_PAGES,
    });
  }
  if (declaredBytes > ARCHIVE_LIMITS.MAX_BYTES) {
    throw new ComicFlipError('ARCHIVE_TOO_LARGE', 'Uncompressed ZIP exceeds 220 MiB limit', {
      declaredBytes,
      limit: ARCHIVE_LIMITS.MAX_BYTES,
    });
  }

  pages.sort((a, b) => compareArchiveNames(a.name, b.name));

  let metadata: Partial<ComicMetadata> | undefined;
  if (infoEntry) {
    const infoBytes = await infoEntry.async('uint8array');
    if (infoBytes.byteLength <= ARCHIVE_LIMITS.MAX_COMICINFO_BYTES) {
      const parsed = parseComicInfoXml(new TextDecoder().decode(infoBytes));
      if (Object.keys(parsed).length > 0) metadata = parsed;
    }
  }

  let disposed = false;

  return {
    format: 'zip',
    count: pages.length,
    metadata,
    async getPageBlob(index: number, signal?: AbortSignal): Promise<Blob> {
      if (disposed) {
        throw new ComicFlipError('ARCHIVE_CORRUPT', 'Archive source has been disposed');
      }
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const entry = pages[index];
      if (!entry) {
        throw new RangeError(`Page index out of bounds: ${index}`);
      }
      const bytes = await entry.async('uint8array');
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      return new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
        type: imageMimeType(entry.name),
      });
    },
    dispose(): void {
      disposed = true;
    },
  };
}
