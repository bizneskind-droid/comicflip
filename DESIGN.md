# ComicFlip v2 — DESIGN.md

Art direction, editorial system, and UX specification combining **Awwwards-caliber editorial craft** with **Anixart-style functional library & reading flows**.

---

## 1. Concept Card

- **Idea:** A collector's archival print desk and precision reading instrument where comic/manga covers carry the color and typographic structure carries the hierarchy.
- **Metaphor:** Archival comic flat-file & editorial monograph — heavy paper stock, crisp plate numbers, generous negative space, tactile page turns.
- **Signature Moment:** The **Cover Unfold & Reading Desk Transition** — selecting an issue lifts its 2:3 cover from the asymmetric editorial grid or hover-preview index list, unfolds it into the full-bleed reader stage, and hands off seamlessly into tactile `paper-curl` / smooth webtoon reading with live on-page AI lettering overlays.
- **Emotion:** First 3 seconds feel like opening a curated Japanese/European graphic-novel monograph in a quiet darkroom — intentional, sharp, zero clutter.
- **Motion Verb:** *"settle like heavy stock"* — crisp initial acceleration, damped paper-like landing (`power3.out` / custom cubic-bezier), zero bouncy cartoon springs.
- **Screenshot Frame:** The **Reading Desk** home screen: oversized condensed issue display title + current issue hero plate on the left, Anixart status filter rail (`Читаю / В планах / Прочитано / Отложено / Брошено`) + curated asymmetric cover spread / index view with live hover preview on the right.

### Awwwards References (Design DNA)
- **The Lookback** (`the-lookback`, SOTD + Developer Award, 7.45): editorial capsule pacing, curated issue archive feel.
- **Archivio Garonzi** (`archivio-garonzi`, Honorable Mention): archival index structure, tabular dates/issue numbers, quiet museum-label hierarchy.
- **twks** (`twks-1`, SOTD + Developer Award, 7.35): Swiss editorial typography, underline draws, hover-revealed media behind index rows.
- **Matthew Fisher — Collection 02** (`matthew-fisher-collection-02`, SOTD, 7.40): dark gallery ground letting artwork/plates supply all the color.
- **Radaville** (`radaville`, SOTD + Developer Award, 7.25): disciplined motion choreography and confident scale jumps.

---

## 2. Art Direction System

### Palette (Two Intentional Themes — Dark-First)

Imagery (comic/manga covers and pages) provides the color. Chrome stays monochrome with a single print-vermilion editorial accent used strictly for active reading state, progress spines, and focus rings.

#### Primary Theme: `obsidian-archive` (Default, AMOLED-friendly)
| Role | Hex / Value | Usage |
|---|---|---|
| `--ground` | `#0A0A0C` | Main viewport & reader backdrop |
| `--surface` | `#121317` | Raised plates, drawers, HUD bars, modals |
| `--surface-elevated` | `#191B21` | Hover states, active pills, input fields |
| `--ink` | `#F2F0E8` | Primary warm archival ink (contrast > 16:1 on `--ground`) |
| `--muted` | `#908E86` | Secondary metadata, issue counts, timestamps (AA > 5.5:1) |
| `--line` | `rgba(242, 240, 232, 0.12)` | Hairline rules, index dividers, subtle frames |
| `--accent` | `#E63B2E` | Active reading indicator, progress spine, primary CTA fill, focus ring |
| `--curtain` | `#050506` | Page transition / cover unfold backdrop |

#### Secondary Theme: `archival-paper` (Light Theme in Settings)
| Role | Hex / Value | Usage |
|---|---|---|
| `--ground` | `#F5F3EC` | Warm archival stock (not stark `#fff`) |
| `--surface` | `#ECE9DF` | Panels, HUD bars, cards |
| `--surface-elevated` | `#E3DFD3` | Hover/active states |
| `--ink` | `#111113` | Deep print ink |
| `--muted` | `#5D5B55` | Secondary metadata (AA > 6:1) |
| `--line` | `rgba(17, 17, 19, 0.13)` | Hairline rules |
| `--accent` | `#D42F22` | Print vermilion accent |
| `--curtain` | `#111113` | Transition veil |

### Typography (Full Cyrillic + Latin Support)

All fonts are SIL OFL 1.1 / free for commercial & open-source distribution:

- **Display (`--f-display`):** **Oswald** (weights 500, 700 — already bundled in ComicFlip, condensed editorial/comic-cover punch, crisp Cyrillic, negative tracking `-0.03em`, tight leading `0.90`).
- **UI & Body (`--f-sans`):** **Onest** (or **Golos Text**, weights 400, 500, 600 — clean neo-grotesk engineered specifically for Cyrillic + Latin legibility at 13–17 px).
- **Mono / Telemetry (`--f-mono`):** **IBM Plex Mono** (weights 400, 500 — tabular figures `font-variant-numeric: tabular-nums` for page counters `014 / 192`, issue `#042`, AI model latency, upscale cache MB).
- **Lettering Voices (inside reader overlays):** **Caveat** (dialogue hand-lettering), **Oswald** (SFX / display captions), **Lora** (editorial narrative boxes — note Reserved Font Name `"Lora"` in `THIRD_PARTY_NOTICES.md`).

#### Fluid Type Scale
```css
--t-mega: clamp(3.25rem, 1.5rem + 7vw, 7.5rem);   /* Editorial Desk / Title hero */
--t-xl:   clamp(2rem, 1.2rem + 3vw, 3.5rem);       /* Section headings */
--t-l:    clamp(1.375rem, 1.1rem + 1vw, 1.875rem); /* Card / drawer titles */
--t-body: clamp(0.9375rem, 0.9rem + 0.15vw, 1rem); /* UI body (15-16px, leading 1.5) */
--t-meta: 0.75rem;                                  /* 12px tabular metadata & status chips */
```

### Shape & Surface Rules
- **One radius rule:** `2px` for cover plates & sharp archival frames (comic covers are printed rectangles, never bubbly `24px` SaaS cards), `6px` for HUD controls/buttons/inputs, `999px` only for compact status pills.
- **Zero generic glassmorphism everywhere:** Backdrop blur (`blur(14px)`) is reserved strictly for the floating Reader HUD over comic artwork so controls stay legible without blocking the page.

### Motion Language
- **Single clock:** All choreography runs through GSAP (`gsap.ticker`). Zero custom `rAF` loops for UI animations.
- **Easing family:** `expo.out` (`0.65s`) for cover unfold & screen transitions; `power3.out` (`0.28s`) for hover reveals, HUD show/hide, and drawer slides.
- **Micro-interactions (reused per role):**
  - Primary nav/tabs: hairline underline draw + subtle ink shift.
  - Index rows (Archive list view): inner text nudges right `6px` + floating 2:3 cover preview glides into the right margin (desktop only; touch uses direct tap).
  - Cover plates: subtle `scale(1.025)` inside clipped `2px` frame + spine progress bar illuminates.
  - Primary buttons: fill flood / invert on hover; never color-only swap on primary CTAs.
- **Reduced motion (`prefers-reduced-motion: reduce`):** Instant transitions, paper-curl falls back to clean crossfade/slide, zero parallax or floating preview lag.

---

## 3. Layout & Information Architecture (Anixart UX + Editorial Composition)

### Navigation Shell
- **Desktop (`>= 1024px`):** Quiet 64px–220px collapsible editorial left rail (wordmark + `Desk` / `Библиотека` / `История` / `Закладки` / `ИИ и настройки` + `+ Импорт` CTA).
- **Mobile (`< 1024px`, tuned for `390px`):** Fixed translucent bottom bar (`56px`, 4 primary destinations + floating `+` import action, tap targets `>= 44px`, safe-area inset aware).

### Screen Composition Wireframes

#### 1. Reading Desk & Library (Home)
```text
Desktop:
+------+---------------------------------------------------------------+
| RAIL |  [ CONTINUE READING — FEATURED PLATE ]                        |
|      |  +-----------+  ISSUE #042                                    |
| Desk |  |           |  CHAINSAW MAN — VOL. 12                        |
| Lib  |  |  2:3      |  Page 084 / 192  |  AI: Gemini 2.5  |  2x SR   |
| Hist |  |  COVER    |  [ Продолжить чтение -> ]  [ Карточка тайтла ] |
| Mark |  +-----------+                                                |
|      |---------------------------------------------------------------|
| AI   |  [Все] [Читаю] [В планах] [Прочитано] [Отложено] [Брошено]    |
| Set  |  View: [ Editorial Grid | Archive Index ]   Sort: [Recent v]  |
|      |                                                               |
|      |  +--------+   +------+  +------+  +------+   (Asymmetric      |
|      |  | LARGE  |   | 2:3  |  | 2:3  |  | 2:3  |    editorial       |
|      |  | 2:3    |   |      |  |      |  |      |    featured +      |
|      |  | PLATE  |   +------+  +------+  +------+    crisp 2:3 grid) |
|      |  +--------+   +------+  +------+  +------+                    |
+------+---------------------------------------------------------------+
```

#### 2. Title Detail Page (Anixart Structure, Editorial Styling)
- Full-width subtle blurred cover atmosphere (`opacity: 0.18` under gradient scrim to `--ground`).
- Asymmetric 2-column header: sharp 2:3 cover plate on left; huge `Oswald` title, author/publisher/year meta strip, **Anixart Status Selector** (`Читаю / В планах / Прочитано / Отложено / Брошено`), 5-star rating, bookmark toggle, and **Series Glossary** button on right.
- Below: clean tabular **Issues / Chapters Index** (issue number in mono, title, format badge `CBZ/CBR/PDF`, page progress bar, AI translation status indicator, one-tap read).

#### 3. Distraction-Free Reader + AI Overlay
- **Canvas-first:** 100% viewport artwork; floating top & bottom HUD auto-hides on tap and shows:
  - Top bar: Back, Title + Issue, Mode switcher (`Постранично / Вебтун / Разворот / Paper Curl`), **AI Translate toggle** (with active provider pill + 1-step/2-step badge), **Upscale toggle** (`Off / HD / Neural 2x`), Page Navigator grid.
  - Bottom bar: Scrubber with bookmark ticks, `RTL / LTR` toggle, bubble-peek / original-compare hold button, page counter (`084 / 192`).
- **AI Translation Overlay:** On-page translated lettering rendered cleanly over detected bubbles (using `manga-lettering` + `lettering` layout), tap any bubble to inspect original/translation, edit text, or add term to the **Series Glossary**.

---

## 4. Genericness Test (What We Explicitly Avoided)

- **Avoided:** Generic SaaS card grids with `16px` rounded corners, purple/indigo AI gradients, `Inter` everywhere, cluttered Anixart banner ads/badges, glassmorphism on every surface.
- **Committed to:** Monochrome archival obsidian/paper ground where comic covers are the color; condensed `Oswald` display + `Onest` Cyrillic sans + `IBM Plex Mono` telemetry; `2px` sharp print plates; two view modes (Editorial Asymmetric Grid + Swiss Archive Index with hover preview).

---

## 5. Visual & Accessibility QA Bar (Phase 1 Exit Gate)

- Zero console errors, zero horizontal overflow at `390px` (mobile) and `1440px` (desktop).
- AA contrast verified for `--ink` and `--muted` on both `obsidian-archive` and `archival-paper`.
- Keyboard navigation + visible `--accent` focus rings on desktop; `>= 44px` tap targets on mobile.
- `prefers-reduced-motion` disables curl/unfold animations without hiding any content.
- 60 fps scrolling and page turns; Web Workers keep main thread free during bubble detection, CBR/PDF decoding, and Real-ESRGAN tiling.
