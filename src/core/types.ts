// Frozen shared domain contracts for ComicFlip v2.
// Pure TypeScript — zero DOM, React, or platform runtime imports.

export type ArchiveFormat = 'zip' | 'rar' | 'pdf';
export type ReadingDirection = 'ltr' | 'rtl';
export type ReaderMode = 'single' | 'spread' | 'webtoon' | 'curl' | 'panel' | 'bubble';
export type ReadingStatus = 'reading' | 'planned' | 'completed' | 'on_hold' | 'dropped';
export type ThemeId = 'obsidian-archive' | 'archival-paper';
export type LocaleId = 'ru' | 'en';
export type UpscaleQuality = 'off' | 'quick' | 'hd' | 'neural';
export type BubbleKind = 'dialogue' | 'caption' | 'sfx' | 'sign';

export interface NormRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ComicMetadata {
  title: string;
  series: string;
  issue?: string;
  volume?: string;
  storyArc?: string;
  publisher?: string;
  writer?: string;
  year?: number;
  genre?: string;
  characters?: string[];
  summary?: string;
  manga?: boolean;
}

export interface BookRecord {
  id: string;
  title: string;
  series: string;
  seriesKey: string;
  issue?: string;
  volume?: string;
  format: ArchiveFormat;
  pageCount: number;
  currentPage: number;
  furthestPage: number;
  status: ReadingStatus;
  rating?: number; // 1..5
  favorite: boolean;
  bookmarks: number[];
  direction: ReadingDirection;
  metadata: ComicMetadata;
  coverKey?: string;
  sourceDigest?: string;
  addedAt: number;
  lastReadAt?: number;
  pageRatios?: Record<number, number>;
}

export interface ReadingHistoryEntry {
  bookId: string;
  page: number;
  timestamp: number;
  durationSec: number;
}

// --- Archives ---
export const ARCHIVE_LIMITS = {
  MAX_BYTES: 220 * 1024 * 1024,
  MAX_PAGES: 600,
  MAX_ENTRIES: 4000,
  MAX_COMICINFO_BYTES: 1024 * 1024,
} as const;

export interface ImportedPageSource {
  readonly format: ArchiveFormat;
  readonly count: number;
  readonly metadata?: Partial<ComicMetadata>;
  getPageBlob(index: number, signal?: AbortSignal): Promise<Blob>;
  getPageSize?(index: number): Promise<{ width: number; height: number }>;
  dispose(): void;
}

// --- Computer Vision & Lettering ---
export interface DetectedBubble extends NormRect {
  id: number;
  manual: boolean;
  source: string;
  split?: boolean;
  linkGroup?: number;
  lineBoxes: NormRect[];
  letters: number;
}

export interface DetectedPanel extends NormRect {
  panelPath?: Array<{ x: number; y: number }>;
  diagonal?: boolean;
  framed?: boolean;
  inset?: boolean;
}

export interface PageCvAnalysis {
  detectorVersion: number;
  panelVersion: number;
  bubbles: DetectedBubble[];
  panels: DetectedPanel[];
}

// --- AI Translation & Glossary ---
export interface SeriesGlossaryEntry {
  source: string;
  target: string;
  note?: string;
  locked?: boolean;
}

export interface SeriesGlossary {
  seriesKey: string;
  entries: SeriesGlossaryEntry[];
  updatedAt: number;
}

export interface TranslationContext {
  series?: string;
  title?: string;
  issue?: string;
  arc?: string;
  page: number;
  direction: ReadingDirection;
  targetLang: LocaleId;
  mangaAnchored?: boolean;
  glossary?: SeriesGlossary;
  previousPageLines?: Array<{ source: string; translation: string }>;
}

export interface OcrItem {
  id: number;
  box: NormRect;
  source: string;
  kind?: BubbleKind;
  uncertain: boolean;
}

export interface PageTranslationItem extends OcrItem {
  translation: string;
  positionUncertain: boolean;
  cropConfirmed: boolean;
}

export interface PageTranslationReview {
  id: number;
  status: 'translated' | 'no_text' | 'duplicate' | 'unreadable';
}

export interface PageTranslationResult {
  items: PageTranslationItem[];
  review: PageTranslationReview[];
  mangaAnchored: boolean;
  uncertain: boolean;
  pipeline: '1-step-vision' | '2-step-ocr-translate';
  providerId: string;
  modelId: string;
}

export type ProviderKind =
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'openrouter'
  | 'openai-compat'
  | 'ollama'
  | 'chatgpt-oauth';

export type ProviderCapability = 'vision' | 'text' | 'json-schema' | 'streaming' | 'free-tier';

export interface ProviderConfig {
  id: string;
  kind: ProviderKind;
  name: string;
  enabled: boolean;
  baseUrl?: string;
  apiKeyRef?: string; // stored via platform/secrets
  headers?: Record<string, string>;
  defaultVisionModel?: string;
  defaultTextModel?: string;
  freeOnly?: boolean;
}

export interface AIModelInfo {
  id: string;
  name: string;
  supportsVision: boolean;
  contextLength?: number;
  isFree?: boolean;
}

export interface AIProviderAdapter {
  readonly id: string;
  readonly kind: ProviderKind;
  readonly name: string;
  readonly capabilities: ReadonlySet<ProviderCapability>;
  isConfigured(): Promise<boolean>;
  listModels(signal?: AbortSignal): Promise<AIModelInfo[]>;
  translatePageVision?(input: {
    image: string;
    views?: Array<
      | { kind: 'tile'; rect: NormRect; image: string }
      | { kind: 'sheet'; ids: number[]; image: string }
    >;
    boxes: Array<NormRect & { id: number }>;
    context: TranslationContext;
    retry?: boolean;
    known?: PageTranslationItem[];
    modelId: string;
    signal?: AbortSignal;
  }): Promise<PageTranslationResult>;
  extractText?(input: {
    image: string;
    boxes: Array<NormRect & { id: number }>;
    direction: ReadingDirection;
    modelId: string;
    signal?: AbortSignal;
  }): Promise<OcrItem[]>;
  translateText?(input: {
    items: OcrItem[];
    context: TranslationContext;
    modelId: string;
    signal?: AbortSignal;
  }): Promise<PageTranslationResult>;
  translateCrop?(input: {
    image: string;
    context: TranslationContext;
    modelId: string;
    signal?: AbortSignal;
  }): Promise<{ source: string; translation: string; uncertain: boolean }>;
  ask(input: {
    question: string;
    image?: string;
    history?: Array<{ question: string; answer: string }>;
    context: Record<string, unknown>;
    modelId: string;
    signal?: AbortSignal;
  }): Promise<{ answer: string; uncertain: boolean }>;
}

export interface TranslationPipelineConfig {
  mode: 'auto' | '1-step-vision' | '2-step-ocr-translate';
  visionProviderId: string;
  visionModelId: string;
  textProviderId?: string;
  textModelId?: string;
  maxConcurrency: number;
}

// --- Platform Transport & Native OAuth ---
export interface HttpRequestOptions {
  url: string;
  method: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  useProxy?: boolean;
}

export interface HttpResponse {
  status: number;
  body: string;
  headers: Record<string, string>;
}

export interface HttpTransport {
  request(options: HttpRequestOptions): Promise<HttpResponse>;
}

export interface ChatGptOAuthPlugin {
  startLoopback(options: { state: string }): Promise<{ port: number }>;
  openAuthorizeUrl(options: { url: string }): Promise<void>;
  waitForCallback(options: { timeoutMs: number }): Promise<{ callbackUrl: string }>;
  stopLoopback(): Promise<void>;
  tokenRequest(options: { formBody: string }): Promise<{ status: number; body: string }>;
  getOrCreateWrappingKey(): Promise<{ keyBase64Url: string }>;
  saveSealedSession(options: { payload: string }): Promise<void>;
  loadSealedSession(): Promise<{ payload: string | null }>;
  eraseSealedSession(): Promise<void>;
}

// --- Upscaler ---
export interface UpscaleCacheStats {
  entries: number;
  bytes: number;
  limitBytes: number;
}
