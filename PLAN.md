# ComicFlip v2 — PLAN.md

Phased execution plan designed for **parallel multi-agent delegation** (Paseo `antigravity_2` workers operating in isolated module boundaries defined in `AGENTS.md`).

---

## Phase 1: Open-Source Core, Editorial UI, Multi-Provider AI & Android APK

### Wave 0 — Repository Foundation & Frozen Contracts (Coordinator, Sequential)
- Initialize Vite + React 19 + TypeScript (`strict: true`) + Vitest + ESLint + Playwright + Capacitor (Android).
- Write `LICENSE` (MIT), `THIRD_PARTY_NOTICES.md` (including JSZip MIT + pako MIT, `node-unrar-js` MIT + **RARLAB UnRAR** notice, Real-ESRGAN BSD-3, pdf.js Apache-2.0, SIL OFL 1.1 fonts), and `README.md`.
- Freeze `src/core/types.ts`, `src/core/errors.ts`, and `src/i18n/` scaffolding so all Wave 1–2 agents build against identical TypeScript contracts.
- Verify `npm run typecheck && npm run test && npm run build` passes on the empty skeleton.

### Wave 1 — Parallel Core Modules (5 Parallel Agents on `antigravity_2`)

| Agent | Owned Directory | Deliverables |
|---|---|---|
| **Agent 1: Archives & Storage** | `src/engines/archives/`, `src/platform/db.ts`, `src/platform/storage.ts`, `src/core/collection.ts` | Port `collection.ts` & `rar-import.ts` (magic-byte sniffer, limits, `ComicInfo.xml`); implement unified `ImportedPageSource` for **CBZ** (`jszip`), **CBR** (`node-unrar-js` + external `.wasm` in Worker), and **PDF** (`pdfjs-dist` lazy worker rasterization); IndexedDB schema with proper indexes + `@capacitor/filesystem` adapter for page blobs; unit tests. |
| **Agent 2: CV & Lettering Workers** | `src/engines/cv/`, `src/core/page-layout.ts` | Port `bubble-detector.ts`, `reading-order.ts`, `page-layout.ts`, `lettering.ts`, and `manga-lettering.ts` to strict TS; move all pixel math into a dedicated Web Worker (`CvWorkerClient`) with `Transferable` buffers; keep thin Canvas/DOM style adapter; unit tests with fixture buffers. |
| **Agent 3: Upscaler & Paper Curl** | `src/engines/upscale/`, `src/engines/paper-curl/` | Port `neural-upscale.ts` (WebGL2 AnimeVideoV3 loading raw `.bin` asset instead of 1.6 MB base64 JS, `TILE=96`/`HALO=20`, retry `48`, HD unsharp fallback), `upscale-cache.ts` (indexed `used` & `bookId` LRU), and `paper-curl.ts` (pure geometry + Canvas renderer); unit tests for parser, eviction, and curl geometry. |
| **Agent 4: Multi-Provider AI & Proxy** | `src/ai/`, `src/platform/http.ts`, `src/platform/secrets.ts`, `packages/cors-proxy/` | Unified `HttpTransport` (`CapacitorHttp` on Android, `fetch` + optional proxy URL on Web); `AIProviderAdapter` implementations for **OpenAI**, **Anthropic Claude**, **Google Gemini**, **OpenRouter**, **OpenAI-compatible** (DeepSeek, Groq, xAI, Mistral, Together, Fireworks + custom endpoints), **Ollama / LM Studio**, and **ChatGPT OAuth** adapter; **1-step Vision** & **2-step (Vision/OCR → Translation)** pipeline with concurrency queue; `SeriesGlossary` CRUD & prompt injection; translation cache; lightweight Cloudflare Worker + Node CORS proxy in `packages/cors-proxy/`; unit tests with mocked HTTP. |
| **Agent 5: Design System & Editorial Primitives** | `src/design/`, `src/i18n/` | Implement `DESIGN.md` tokens (`obsidian-archive` + `archival-paper`), Cyrillic+Latin typography (`Oswald`, `Onest`, `IBM Plex Mono`, `Caveat`), GSAP single-clock motion helpers (`motion.ts`), responsive navigation shell (desktop rail + mobile bottom-nav), editorial primitives (CoverPlate, IndexRow with hover preview, StatusPill, Drawer, Modal, Toast), RU + EN i18n dictionaries. |

### Wave 2 — Feature Screens & Android Native Bridge (4 Parallel Agents on `antigravity_2`)

| Agent | Owned Directory | Deliverables |
|---|---|---|
| **Agent 6: Library & Title Screens** | `src/state/libraryStore.ts`, `src/features/library/`, `src/features/title/` | Editorial **Reading Desk** home screen (Continue Reading hero plate + Anixart status tabs `Читаю / В планах / Прочитано / Отложено / Брошено` + Editorial Grid & Swiss Archive Index views + drag-and-drop/file-picker import); **Title Detail** screen (blurred backdrop, status/rating/bookmarks, tabular issue list, **Series Glossary** editor, history & bookmarks views). |
| **Agent 7: Reader, Gestures & Overlays** | `src/state/readerStore.ts`, `src/features/reader/` | Full-bleed Reader supporting **Single Page**, **Spread**, **Vertical Webtoon** (virtualized `±4` pages), and **Paper Curl** modes; pinch/pan/tap/keyboard gestures; floating auto-hide HUD; Page Navigator thumbnail grid; on-page AI translation overlay (tap bubble to inspect/edit/add to glossary, hold-to-peek original); Upscale quality switcher & progress indicator. |
| **Agent 8: AI Settings & App Settings** | `src/state/aiStore.ts`, `src/state/settingsStore.ts`, `src/features/ai-settings/`, `src/features/settings/` | Provider manager UI (add/edit/test any built-in or custom OpenAI-compatible provider, model picker with Vision filter, 1-step vs 2-step routing, concurrency slider, Android ChatGPT OAuth sign-in/out button); App Settings (theme switcher, CORS proxy URL + connection test, upscale quality & cache limit/stats, library backup export/import). |
| **Agent 9: Android Capacitor & ChatGPT OAuth Plugin** | `android/`, `src/platform/native-oauth.ts` | Capacitor Android setup (`com.comicflip.android`), custom native `ChatGptOAuthPlugin` (loopback `127.0.0.1` `ServerSocket`, PKCE system browser intent, token exchange surviving backgrounding, `AndroidKeyStore` AES-GCM wrapping), Android back-button handler (`@capacitor/app`), external file open (`ACTION_VIEW` for `.cbz/.cbr/.pdf` without 750ms polling). |

### Wave 3 — Integration, QA & Open-Source Release Prep (2 Parallel Agents + Coordinator)
- **Integration & E2E (`Agent 10`):** Wire all routes in `src/App.tsx`, run full `typecheck`, `lint`, `vitest`, and Playwright E2E suite (import CBZ/PDF, switch Anixart statuses, open reader, run mocked 1-step & 2-step AI translation, edit glossary, switch themes).
- **Visual & A11y QA (`Agent 11`):** Production build screenshots at `1440px` (desktop) and `390px` (mobile) in both themes + `prefers-reduced-motion`, axe-core contrast & keyboard focus audit, fix any layout/overflow/contrast issues.
- **Android Build Verification:** `npm run cap:sync` + Gradle debug APK build check; verify `THIRD_PARTY_NOTICES.md` and Real-ESRGAN weight policy (on-demand download vs bundled).

---

## Phase 2: Online Sources & Extended Collector Suite (Post-v2.0)

Planned cleanly as opt-in modules without touching Phase 1 core:
1. **Online Sources Plugin System:** Modular source adapters (`MangaDex` official API first, plus optional proxy/Capacitor adapters for `MangaLib`, `ReManga`, `Com-X`) + live screen capture translation (`online-vision`).
2. **Collector & Knowledge Base:** Port `collector.ts` (28-day reading calendar, issue gap detection, wishlist, achievements) and `flip-kb` / AI synopsis generator (working with *any* configured AI provider, not hardcoded to ChatGPT).
3. **GitHub Actions CI:** Automated Web/PWA build (GitHub Pages / Cloudflare Pages) + signed Android APK release workflow.
