import { ComicFlipError } from '../../core/errors';
import { ARCHIVE_LIMITS, type ArchiveFormat } from '../../core/types';

export type SniffedFormat = ArchiveFormat | '7z';

const matches = (bytes: Uint8Array, sig: readonly number[]): boolean =>
  bytes.length >= sig.length && sig.every((v, i) => bytes[i] === v);

export function sniffArchiveMagic(bytes: Uint8Array): SniffedFormat | null {
  if (
    matches(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
    matches(bytes, [0x50, 0x4b, 0x05, 0x06]) ||
    matches(bytes, [0x50, 0x4b, 0x07, 0x08])
  ) {
    return 'zip';
  }
  if (
    matches(bytes, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]) ||
    matches(bytes, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00])
  ) {
    return 'rar';
  }
  if (matches(bytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) {
    return '7z';
  }
  if (matches(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return 'pdf';
  }
  return null;
}

export async function sniffArchiveFormat(file: Blob): Promise<ArchiveFormat> {
  if (file.size > ARCHIVE_LIMITS.MAX_BYTES) {
    throw new ComicFlipError('ARCHIVE_TOO_LARGE', 'Archive exceeds 220 MiB limit', {
      size: file.size,
      limit: ARCHIVE_LIMITS.MAX_BYTES,
    });
  }
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const format = sniffArchiveMagic(head);
  if (format === '7z' || format === null) {
    throw new ComicFlipError(
      'ARCHIVE_UNSUPPORTED_FORMAT',
      format === '7z' ? '7z archives are not supported' : 'Unsupported or unrecognized archive format',
      { detected: format ?? 'unknown' },
    );
  }
  return format;
}

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;
const COMICINFO_RE = /^ComicInfo\.xml$/i;

export function normalizeEntryPath(name: string): string {
  return name.replace(/\\/g, '/');
}

export function isIgnoredEntry(normalizedPath: string): boolean {
  const parts = normalizedPath.split('/');
  const leaf = parts[parts.length - 1] ?? '';
  return parts.includes('__MACOSX') || leaf.startsWith('.') || leaf === '';
}

export function isImageEntry(normalizedPath: string): boolean {
  const leaf = normalizedPath.split('/').pop() ?? '';
  return IMAGE_EXT_RE.test(leaf);
}

export function isComicInfoEntry(normalizedPath: string): boolean {
  const leaf = normalizedPath.split('/').pop() ?? '';
  return COMICINFO_RE.test(leaf);
}

export function imageMimeType(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'png' || ext === 'webp' || ext === 'gif' || ext === 'bmp' || ext === 'avif') {
    return `image/${ext}`;
  }
  return 'application/octet-stream';
}

export function compareArchiveNames(a: string, b: string): number {
  return normalizeEntryPath(a).localeCompare(normalizeEntryPath(b), 'ru', {
    numeric: true,
    sensitivity: 'base',
  });
}
