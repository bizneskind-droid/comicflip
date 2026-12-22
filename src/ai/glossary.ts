import type { SeriesGlossary, SeriesGlossaryEntry } from '../core/types';

export const MAX_GLOSSARY_CHARS = 1600;

export function formatGlossaryForPrompt(
  glossary: SeriesGlossary | undefined,
  maxChars: number = MAX_GLOSSARY_CHARS,
): string {
  if (!glossary?.entries.length || maxChars <= 0) return '';

  const lines: string[] = [];
  let length = 0;

  for (const entry of glossary.entries) {
    const source = entry.source.trim();
    const target = entry.target.trim();
    if (!source || !target) continue;
    const note = entry.note?.trim();
    const line = note ? `${source} = ${target} (${note})` : `${source} = ${target}`;
    const nextLength = length + (lines.length > 0 ? 1 : 0) + line.length;
    if (nextLength > maxChars) break;
    lines.push(line);
    length = nextLength;
  }

  return lines.join('\n');
}

export function mergeGlossaryEntries(
  existing: SeriesGlossaryEntry[],
  incoming: SeriesGlossaryEntry[],
): SeriesGlossaryEntry[] {
  const bySource = new Map<string, SeriesGlossaryEntry>();

  for (const raw of existing) {
    const source = raw.source.trim();
    const target = raw.target.trim();
    if (!source || !target) continue;
    bySource.set(source.toLowerCase(), {
      source,
      target,
      ...(raw.note?.trim() ? { note: raw.note.trim() } : {}),
      ...(raw.locked ? { locked: true } : {}),
    });
  }

  for (const raw of incoming) {
    const source = raw.source.trim();
    const target = raw.target.trim();
    if (!source || !target) continue;
    const key = source.toLowerCase();
    const prev = bySource.get(key);
    if (prev?.locked && !raw.locked) continue;
    bySource.set(key, {
      source,
      target,
      ...(raw.note?.trim() ? { note: raw.note.trim() } : prev?.note ? { note: prev.note } : {}),
      ...(raw.locked || prev?.locked ? { locked: true } : {}),
    });
  }

  return [...bySource.values()];
}

export function upsertGlossaryEntry(
  glossary: SeriesGlossary,
  entry: SeriesGlossaryEntry,
): SeriesGlossary {
  return {
    ...glossary,
    entries: mergeGlossaryEntries(glossary.entries, [entry]),
    updatedAt: Date.now(),
  };
}

export function removeGlossaryEntry(glossary: SeriesGlossary, source: string): SeriesGlossary {
  const targetKey = source.trim().toLowerCase();
  return {
    ...glossary,
    entries: glossary.entries.filter((e) => e.source.trim().toLowerCase() !== targetKey),
    updatedAt: Date.now(),
  };
}
