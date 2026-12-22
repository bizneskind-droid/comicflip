import { ARCHIVE_LIMITS, type ComicMetadata } from '../../core/types';

function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower === 'amp') return '&';
    if (lower === 'lt') return '<';
    if (lower === 'gt') return '>';
    if (lower === 'quot') return '"';
    if (lower === 'apos') return "'";
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return match;
  });
}

function readTagViaRegex(xml: string, tagName: string): string | undefined {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`, 'i');
  const m = xml.match(re);
  if (!m || m[1] === undefined) return undefined;
  const raw = m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  const decoded = decodeXmlEntities(raw).trim();
  return decoded || undefined;
}

function createTagReader(xml: string): (tagName: string) => string | undefined {
  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      if (!doc.querySelector('parsererror')) {
        return (tagName: string) => {
          const el = doc.getElementsByTagName(tagName)[0];
          const text = el?.textContent?.trim();
          return text || undefined;
        };
      }
    } catch {
      // Fallback to pure string extraction below.
    }
  }
  return (tagName: string) => readTagViaRegex(xml, tagName);
}

/**
 * Parses ComicInfo.xml into Partial<ComicMetadata>.
 * Works in both browsers (DOMParser) and Node/Vitest (safe tag extraction).
 */
export function parseComicInfoXml(xml: string): Partial<ComicMetadata> {
  if (!xml || xml.length > ARCHIVE_LIMITS.MAX_COMICINFO_BYTES) return {};
  const stripped = xml.replace(/<!--[\s\S]*?-->/g, '');
  const get = createTagReader(stripped);

  const meta: Partial<ComicMetadata> = {};
  const title = get('Title');
  const series = get('Series');
  const issue = get('Number');
  const volume = get('Volume');
  const storyArc = get('StoryArc');
  const publisher = get('Publisher');
  const writer = get('Writer');
  const genre = get('Genre');
  const summary = get('Summary');
  const yearRaw = get('Year');
  const charactersRaw = get('Characters');
  const mangaRaw = get('Manga');

  if (title) meta.title = title;
  if (series) meta.series = series;
  if (issue) meta.issue = issue;
  if (volume) meta.volume = volume;
  if (storyArc) meta.storyArc = storyArc;
  if (publisher) meta.publisher = publisher;
  if (writer) meta.writer = writer;
  if (genre) meta.genre = genre;
  if (summary) meta.summary = summary;
  if (yearRaw && /^\d{4}$/.test(yearRaw)) meta.year = Number(yearRaw);
  if (charactersRaw) {
    const list = charactersRaw
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
    if (list.length) meta.characters = list;
  }
  if (mangaRaw) {
    if (/^(yes|yesandrighttoleft)$/i.test(mangaRaw)) meta.manga = true;
    else if (/^no$/i.test(mangaRaw)) meta.manga = false;
  }

  return meta;
}
