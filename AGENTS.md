# ComicFlip v2 — AGENTS.md

Open-source (MIT) cross-platform comic & manga reader with on-device computer vision (bubble detection, reading order, manga lettering), WebGL2 Real-ESRGAN upscaling, multi-provider AI translation (including Android ChatGPT OAuth), and an editorial magazine UI.

Targets: **Web / PWA** + **Android (Capacitor)**.

---

## 1. Tech Stack

- **Language:** TypeScript (`strict: true`, no `any`, no `@ts-ignore`)
- **Frontend:** Vite + React 19 + React Router (or TanStack Router) + Zustand (state) + CSS custom properties (design tokens from `DESIGN.md`) + GSAP (single motion clock; zero ad-hoc `rAF` loops for UI animations)
- **Mobile Runtime:** Capacitor 6+ (Android), `@capacitor/filesystem`, `@capacitor/app`, `@capacitor/haptics`, `@capacitor/http` + custom `ChatGptOAuth` plugin
- **Archives:** `jszip` (CBZ/ZIP, MIT), `node-unrar-js` (CBR/RAR via separate `.wasm` asset in Web Worker), `pdfjs-dist` (PDF lazy worker rasterization)
- **On-device CV & Upscaling:** Pure TypeScript engines ported from ComicFlip v1 running inside Web Workers (`OffscreenCanvas` / `Transferable` `ArrayBuffer`)
- **Storage:** IndexedDB (`idb` / typed repository) for metadata, caches & glossaries; `@capacitor/filesystem` on Android (and OPFS / IndexedDB fallback on Web) for page blobs & PDFs
- **Testing & Lint:** Vitest (unit + engine determinism tests), Playwright (Web E2E + visual/a11y QA), ESLint + `tsc --noEmit`

---

## 2. Repository Structure & Module Ownership

Each top-level folder under `src/` has strict boundaries so parallel agents can work without merge conflicts:

```text
comicflip/
├── AGENTS.md                   # This spec (keep updated when contracts/commands change)
├── DESIGN.md                   # Editorial Awwwards + Anixart UX art direction & tokens
├── PLAN.md                     # Phased roadmap & agent wave assignments
├── LICENSE                     # MIT License
├── THIRD_PARTY_NOTICES.md      # JSZip (MIT), pako (MIT), node-unrar-js (MIT) + RARLAB UnRAR,
│                               # Real-ESRGAN (BSD-3), pdf.js (Apache-2.0), SIL OFL 1.1 fonts
├── packages/
│   └── cors-proxy/             # Optional lightweight Cloudflare Worker & Node CORS proxy for Web BYOK
├── android/                    # Capacitor Android project + custom ChatGptOAuth native plugin
├── public/
│   ├── wasm/                   # UnRAR WASM binary (never base64-inlined in JS)
│   └── weights/                # Optional local Real-ESRGAN AnimeVideoV3 .bin (or on-demand download)
├── src/
│   ├── core/                   # [PURE TS, ZERO DOM/REACT] Domain types, shared interfaces, error codes
│   │   ├── types.ts            # Book, Page, ReadingStatus, NormRect, Glossary, AI & Storage contracts
│   │   ├── collection.ts       # Ported from v1 collection.js (title/issue inference, gaps, progress)
│   │   ├── collector.ts        # 28-day reading calendar heatmap, streak & breakdown stats
│   │   ├── page-layout.ts      # Ported from v1 page-layout.js (bubble matching, blocker trimming)
│   │   └── errors.ts           # Typed error codes (no hardcoded localized strings in core)
│   ├── engines/                # [PURE TS + WEB WORKERS, ZERO REACT] Heavy offline processing
│   │   ├── archives/           # CBZ, CBR (worker), PDF (worker), demo-comic generator, ComicInfo.xml
│   │   ├── cv/                 # bubble-detector.ts, reading-order.ts, lettering.ts, manga-lettering.ts + worker
│   │   ├── upscale/            # neural-webgl.ts (WebGL2), sharpen.ts (HD fallback), upscale-cache.ts, upscale-service.ts
│   │   ├── paper-curl/         # paper-curl.ts (pure geometry + Canvas 2D renderer)
│   │   └── sources/            # Modular online manga sources (MangaDex REST API v5)
│   ├── ai/                     # [PURE TS, ZERO REACT] Multi-provider AI translation & assistant
│   │   ├── registry.ts         # Provider registry, model catalog, capability flags
│   │   ├── pipeline.ts         # 1-step Vision & 2-step (Vision/OCR -> Text Translation) + concurrency queue
│   │   ├── prompts.ts          # Structured JSON schemas, glossary injection, previous-page context
│   │   ├── glossary.ts         # SeriesGlossary CRUD + term extraction helpers
│   │   ├── cache.ts            # Translation & lettering plan cache (IndexedDB + memory LRU)
│   │   └── providers/          # openai.ts, anthropic.ts, gemini.ts, openrouter.ts, openai-compat.ts,
│   │                           # ollama.ts, chatgpt-oauth.ts (Android SIWC plugin adapter)
│   ├── platform/               # [PLATFORM ABSTRACTION] Web vs Android Capacitor
│   │   ├── http.ts             # Transport: CapacitorHttp (Android) | fetch + optional proxy (Web)
│   │   ├── storage.ts          # File/blob store: Capacitor Filesystem (Android) | OPFS/IDB (Web)
│   │   ├── db.ts               # IndexedDB schema (books, bookmarks, history, glossaries, ai_cache, upscale_cache)
│   │   ├── secrets.ts          # AndroidKeyStore (via plugin) / WebCrypto AES-GCM key storage
│   │   └── native-oauth.ts     # Capacitor plugin TypeScript wrapper for ChatGptOAuth (SIWC)
│   ├── state/                  # Zustand stores (libraryStore, readerStore, aiStore, settingsStore)
│   ├── design/                 # Design system: tokens.css, typography.css, motion.ts (GSAP), primitives/
│   ├── features/               # React feature screens & components
│   │   ├── library/            # Editorial Reading Desk, Anixart status tabs, index/grid views, import dropzone
│   │   ├── title/              # Title/Series detail view (backdrop, metadata, status, issue list, glossary)
│   │   ├── reader/             # Page/Webtoon/Spread/PaperCurl reader, HUD, gestures, navigator, translation overlay
│   │   ├── ai-settings/        # Provider manager, custom endpoint builder, 1-step/2-step routing, OAuth login
│   │   └── settings/           # Theme, upscale quality & cache limit, CORS proxy URL, export/import backup
│   └── i18n/                   # RU + EN localization dictionaries (no hardcoded UI strings in logic)
└── tests/
    ├── unit/                   # Vitest unit tests (engines, collection, AI adapters, cache eviction)
    └── e2e/                    # Playwright tests (import, reader, translation mock, visual/a11y checks)
```

---

## 3. Core Contracts (Frozen Before Parallel Work)

All agents MUST code against the interfaces in `src/core/types.ts`:

1. **`ImportedPageSource`** (`src/engines/archives`):
   - `readonly format: 'zip' | 'rar' | 'pdf'`
   - `readonly count: number`
   - `getPageBlob(index: number, signal?: AbortSignal): Promise<Blob>`
   - `getPageSize?(index: number): Promise<{ width: number; height: number }>`
   - `dispose(): void`
   - Limits: `MAX_ARCHIVE_BYTES = 220 MiB`, `MAX_PAGES = 600`, `MAX_ENTRIES = 4000`, `MAX_COMICINFO_BYTES = 1 MiB`. Magic-byte sniffing only; never trust extension/MIME.
2. **`HttpTransport`** (`src/platform/http.ts`):
   - All network calls go through `HttpTransport.request(...)` — never raw `fetch()` in providers.
   - Android uses `CapacitorHttp` (bypasses CORS). Web uses direct `fetch()` or routes through user-configured `corsProxyUrl` when enabled.
3. **`AIProviderAdapter`** (`src/ai/`):
   - Unified interface supporting `listModels()`, `translatePageVision()` (1-step), `extractText()` (2-step OCR), `translateText()` (2-step translation with `SeriesGlossary`), `translateCrop()`, and `ask()`.
   - Built-in adapters: `openai`, `anthropic`, `gemini`, `openrouter`, `openai-compat` (presets for DeepSeek, Groq, xAI, Mistral, Together, Fireworks + arbitrary user-defined custom providers), `ollama` (Ollama / LM Studio / vLLM), and `chatgpt-oauth` (Android SIWC via `ChatGptOAuthPlugin`).
   - Concurrency queue replaces v1's single global `netBusy` flag (configurable `maxConcurrency`, default `2`).
4. **`CvWorkerClient`** (`src/engines/cv/`):
   - Runs `bubble-detector`, `reading-order`, `lettering` pixel core, and `manga-lettering` pixel core off the main thread using `Transferable` buffers.
5. **`UpscaleService`** (`src/engines/upscale/`):
   - WebGL2 AnimeVideoV3 (NCNN FP16 `.bin` loaded via `fetch`, `TILE=96`/`HALO=20`, retry `preferred=48`) with automatic fallback to classical `hd` unsharp mask.
   - Separate IndexedDB `ComicFlipUpscaleCache` with indexed `used` & `bookId` (fixes v1 full-table `getAll()` bottleneck).
6. **Anixart-style Library Statuses:**
   - Every series/book supports `ReadingStatus`: `'reading' | 'planned' | 'completed' | 'on_hold' | 'dropped'`, plus `rating` (1–5), `favorite`, `bookmarks`, `furthestPage`, and `readingHistory`.

---

## 4. Commands (to be wired in Wave 0)

```bash
npm run dev          # Vite dev server (Web)
npm run build        # TypeScript check + Vite production bundle
npm run typecheck    # tsc --noEmit
npm run lint         # ESLint
npm run test         # Vitest unit & engine tests
npm run test:e2e     # Playwright Web E2E & visual/a11y checks
npm run cap:sync     # Sync web dist/ into android/
npm run android:apk  # Build Android debug APK via Gradle
```

---

## 5. Rules & Coding Skills for Agents

All agents MUST follow these installed coding skills:
- **Ponytail** (`/home/almaz/.hermes/skills/ponytail/SKILL.md`): minimum clean code that works; stdlib & native platform APIs first; no speculative abstractions, single-implementation factories, or boilerplate; root-cause fixes only; mark deliberate ceilings with `// ponytail: ...`.
- **Awwwards** (`/home/almaz/tools/awwwards-juliobsz-skills/awwwards/SKILL.md`): single GSAP motion clock, fluid editorial typography, AA contrast, reduced-motion support, production-build visual QA.
- **gstack/review** (`/home/almaz/.hermes/skills/gstack/review/SKILL.md`): pre-landing diff review before completing each wave (trust boundaries, race conditions, cleanup, design checklist).
- **gstack/investigate** (`/home/almaz/.hermes/skills/gstack/investigate/SKILL.md`): 4-phase root-cause investigation for any non-trivial bug.

Project rules:
- **Respect ownership:** Only edit files inside your assigned module directory unless explicitly tasked to update `src/core/types.ts`.
- **No globals / no DOM in pure layers:** `src/core/`, `src/engines/` (except thin Canvas/WebGL adapters), and `src/ai/` must remain framework-agnostic and testable in Vitest without a DOM.
- **No hardcoded UI strings in logic:** Return typed error codes from `src/core/errors.ts`; map to Russian/English text in `src/i18n/`.
- **Third-party licenses:** Never re-inline `rar-engine.js` base64 WASM or `neural-weights.js` base64 JS. Document every third-party runtime dependency in `THIRD_PARTY_NOTICES.md` (including **RARLAB UnRAR** notice alongside `node-unrar-js` MIT, **JSZip** MIT election + `pako` MIT, **Real-ESRGAN** BSD-3, and **SIL OFL 1.1** font notices; verify AnimeVideoV3 weight redistribution terms before committing weights to public git — prefer on-demand download or user-provided weights if terms are unclear).
- **Verification before done:** Every PR/wave must pass `npm run typecheck && npm run lint && npm run test && npm run build`. Update this `AGENTS.md` if any contract, folder, or command changes.
