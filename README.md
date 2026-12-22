# ComicFlip

Open-source (MIT) cross-platform comic & manga reader (**Web / PWA + Android Capacitor**) with on-device computer vision (bubble detection, reading order, manga lettering), WebGL2 Real-ESRGAN upscaling, multi-provider AI translation, and built-in online reader support.

- **Web / PWA:** https://bizneskind-droid.github.io/comicflip/
- **Android APK Releases:** https://github.com/bizneskind-droid/comicflip/releases
- **Status:** Early public beta (`v2.0.0-beta.2`) — functional core & APK builds, **contributions and UX/Android polish are very welcome**.

## Features

- **Formats:** `CBZ` / `ZIP`, `CBR` / `RAR` (external UnRAR WASM), and `PDF` (`pdfjs-dist` lazy rasterization) with `ComicInfo.xml` metadata support + built-in 4-page Demo Comic generator.
- **Library & Collector:** Reading Desk, Grid & Index views, fullscreen Cover Carousel, statuses (`Reading / Planned / Completed / On Hold / Dropped`), format filters, metadata editor, ratings, bookmarks, 28-day reading heatmap, achievements, wishlist, and per-series glossaries.
- **Online Reading:** Native Android built-in browser (`OnlineBrowserActivity`) for **MangaLib**, **ReManga**, **Com-X**, and **MangaDex** with online bookmarks, Continue Online, and **Online Vision** AI overlay (`Translate / Who / Explain`), plus MangaDex API search fallback.
- **Reader Modes:** Single page, 2-page spread, **Panels**, **Bubbles** (with manual region editor), virtualized vertical **Webtoon**, and interactive Canvas **Paper Curl**, plus `✦ AI` page assistant.
- **On-Device Computer Vision (Web Worker):** Dual-pass speech bubble detector, panel & LTR/RTL reading-order analyzer, and comic/manga lettering layout engine.
- **Multi-Provider AI Translation:**
  - Built-in adapters: **OpenAI**, **Anthropic Claude**, **Google Gemini**, **OpenRouter** (with optional free-tier lock), **DeepSeek**, **Groq**, **xAI**, **Mistral**, **Together**, **Fireworks**, **Ollama / LM Studio**, and arbitrary **Custom OpenAI-compatible** endpoints (live model discovery via provider APIs + manual model ID input).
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

A sample GitHub Actions Web + Android debug APK workflow is provided in [`docs/ci-build.example.yml`](docs/ci-build.example.yml).

## Contributing

Issues and Pull Requests are welcome — especially around Android device UX polish, touch gestures, online source adapters, and end-to-end tests. See [`AGENTS.md`](AGENTS.md) and [`DESIGN.md`](DESIGN.md) for architecture boundaries and design tokens.

## License

MIT License — see [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
