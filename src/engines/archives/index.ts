import { buildImportMetadata } from '../../core/collection';
import type { ImportedPageSource } from '../../core/types';
import { openPdfArchive } from './pdf-source';
import { openRarArchive } from './rar-source';
import { sniffArchiveFormat } from './sniff';
import { openZipArchive } from './zip-source';

export { parseComicInfoXml } from './comic-info';
export { sniffArchiveFormat, sniffArchiveMagic } from './sniff';
export { openZipArchive } from './zip-source';
export { openRarArchive } from './rar-source';
export { openPdfArchive } from './pdf-source';

export async function openArchive(file: File | Blob, filename?: string): Promise<ImportedPageSource> {
  const format = await sniffArchiveFormat(file);
  const source =
    format === 'zip'
      ? await openZipArchive(file)
      : format === 'rar'
        ? await openRarArchive(file)
        : await openPdfArchive(file);

  const name = filename ?? (file instanceof File ? file.name : undefined);
  if (!name) return source;

  const mergedMeta = buildImportMetadata(name, source.metadata);
  return {
    format: source.format,
    count: source.count,
    metadata: mergedMeta,
    getPageBlob: (index, signal) => source.getPageBlob(index, signal),
    getPageSize: source.getPageSize ? (index) => source.getPageSize!(index) : undefined,
    dispose: () => source.dispose(),
  };
}

export async function computeDigest(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(hashBuffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  }
  return hex;
}
