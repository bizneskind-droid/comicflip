# ComicFlip

Open-source cross-platform comic & manga reader (**Web / PWA + Android Capacitor**) with on-device computer vision (bubble detection, reading order, manga lettering), WebGL2 Real-ESRGAN upscaling, multi-provider AI translation, and an editorial archival UI.

## Features

- **Formats:** `CBZ` / `ZIP`, `CBR` / `RAR` (external UnRAR WASM), and `PDF` (`pdfjs-dist` lazy rasterization) with `ComicInfo.xml` metadata support.
- **Library & Statuses:** Reading Desk with Continue Reading hero plate, Editorial Grid & Swiss Archive Index (hover cover preview), reading statuses (`Reading / Planned / Completed / On Hold / Dropped`), ratings, bookmarks, history timeline, and per-series translation glossaries.
- **Reader Modes:** Single page, 2-page spread, virtualized vertical Webtoon (`±4` page window), and interactive Canvas **Paper Curl** (with `prefers-reduced-motion` fallback).
- **On-Device Computer Vision (Web Worker):** Dual-pass speech bubble detector, panel & LTR/RTL reading-order analyzer, and comic/manga lettering layout engine.
- **Multi-Provider AI Translation:**
  - Built-in adapters: **OpenAI**, **Anthropic Claude**, **Google Gemini**, **OpenRouter** (with optional free-tier lock), **DeepSeek**, **Groq**, **xAI**, **Mistral**, **Together**, **Fireworks**, **Ollama / LM Studio**, and arbitrary **Custom OpenAI-compatible** endpoints.
  - **Android ChatGPT OAuth (SIWC):** Native `ChatGptOAuthPlugin` with loopback PKCE + `AndroidKeyStore` AES-GCM session wrapping.
  - **1-step Vision** & **2-step (Vision/OCR → Translation)** pipelines with series glossary injection and configurable concurrency.
  - Optional self-hosted CORS proxy in [`packages/cors-proxy/`](packages/cors-proxy/README.md) for Web BYOK.
- **Real-ESRGAN WebGL2 Upscaler:** Tiled AnimeVideoV3 FP32 inference (`TILE=96`, auto-retry `48`) with classical HD luminance unsharp-mask fallback and indexed LRU disk cache.

## Quick Start

```bash
npm install
npm run dev
```

### Build & Verify

```bash
npm run typecheck
npm run lint
npm run test
npm run build
```

### Android (Capacitor)

```bash
npm run build
npm run cap:sync
cd android && ./gradlew assembleDebug
```

Automated Web + Android debug APK builds are configured in [`.github/workflows/build.yml`](.github/workflows/build.yml).

## License

MIT License — see [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
