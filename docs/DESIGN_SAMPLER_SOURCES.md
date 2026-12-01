# ModularXR — Sampler Source Standardization & XR-First Sample Browser Design

> **Issue**: [#5 Sampler 음원의 출처는?](https://github.com/acidsound/ModularXR/issues/5)
> **Status**: Design Spec + Core URI/Manifest Parser Implemented (`packages/scene-schema/src/sampleSources.ts`)
> **Model**: Hybrid — External Curation Site (Registry) + Direct `github:<user>/<repo>` / `strudel.json` Loading

---

## 1. Goals & Principles

1. **Strudel / TidalCycles Ecosystem Compatibility**:
   - Adopt [`strudel.json`](https://strudel.cc/learn/samples/) (`_base` + sound name → audio file path/array/pitch-map) and `github:<user>/<repo>[/<branch>]` shorthand as the primary standard so musicians from the Strudel and TidalCycles live-coding scenes can reuse existing sample packs (e.g., `github:tidalcycles/Dirt-Samples`) with zero conversion.
   - Support an **Adapter Layer** for non-standard repositories (e.g., raw folder listings, `estuary.json`, or custom JSON manifests) via the external curation site's normalized index.
2. **Hybrid Curation Architecture**:
   - **External Curation Site** (operated separately): Maintains a verified, license-checked, CORS-safe catalog (`registry.json`) with pre-computed waveform peaks, loudness normalization metadata, BPM/key tags, and standardized categories.
   - **Open Power-User Import**: Performers can also load any public `github:<user>/<repo>[/<branch>]` handle or direct `https://.../strudel.json` URL.
3. **XR-First Zero-Typing UX**:
   - Typing URLs or GitHub handles with a VR virtual keyboard breaks performance flow.
   - **90% of sample selection must require zero typing**: 3-step shallow navigation (`Category → Pack/Kit → Sample`) operable with **1 thumbstick + 1 trigger**, paired with **instant audio + visual preview** (one-shot audition + mini waveform + spectral color tag).

---

## 2. Canonical URI & Manifest Standard

### 2.1 Sample Source URI (`sampleSource` in `.mxr` JSON)
Stored optionally on any `OneshotSampler` `MxrModuleNode`:

| Scheme | Example | Meaning |
| --- | --- | --- |
| `builtin:` | `builtin:kick` | Procedural C++ DSP built-in bank (`kick`, `snare`, `hat`, `chord`) — always available offline |
| `github:` | `github:tidalcycles/Dirt-Samples/master#bd:0` | Strudel-compatible GitHub repo (`<owner>/<repo>[/<ref>][#<sound>[:<index>]]`) |
| `curated:` | `curated:tr808-kit#bd:2` | Stable ID resolved via the external Curation Site's `registry.json` |
| `https:` | `https://example.com/packs/drums/strudel.json#sd:1` | Direct `strudel.json` manifest URL (HTTPS + CORS required) |

### 2.2 Resolution & CDN Fallback
- For `github:<owner>/<repo>/<ref>`:
  - Primary fetch: `https://cdn.jsdelivr.net/gh/<owner>/<repo>@<ref>/strudel.json` (fast global CDN, reliable CORS headers, no GitHub API rate limits).
  - Fallback fetch: `https://raw.githubusercontent.com/<owner>/<repo>/<ref>/strudel.json`.
  - Default `<ref>` when omitted: `main` (with fallback to `master` on 404).
- Audio decoding runs on the main thread via `AudioContext.decodeAudioData()`, resampled/mono-summed to `Float32Array`, and injected into the AudioWorklet via existing `loadOneshotSample(nodeId, samples)`.

### 2.3 `strudel.json` & Non-Standard Pack Adapter
Standard `strudel.json` entries supported by `parseStrudelSampleMap()`:
- `"_base"`: Base URL prepended to relative paths.
- Single file: `"bd": "bd/BT0A0A7.wav"`
- Multi-variation array: `"sd": ["sd/rytm-01.wav", "sd/rytm-02.wav"]`
- Pitched map: `"bass": { "c2": "bass/c2.wav", "e2": "bass/e2.wav" }`

For **non-standard external repos** (no `strudel.json`, nested drum folders, or custom JSON):
- The **Curation Site** indexes and normalizes them into the exact same `CuratedPackEntry` schema (including a pre-resolved `manifestUrl` or inline `sounds` map), so the XR client never needs ad-hoc scrapers.

---

## 3. External Curation Site Contract (`registry.json`)

The separate curation site serves a static or edge-cached JSON index (`GET /v1/registry.json`) with CORS enabled (`Access-Control-Allow-Origin: *`):

```json
{
  "schemaVersion": "1.0.0",
  "updatedAt": "2026-12-01T00:00:00Z",
  "packs": [
    {
      "id": "dirt-samples",
      "title": "Dirt Samples (TidalCycles)",
      "author": "tidalcycles",
      "sourceUri": "github:tidalcycles/Dirt-Samples/master",
      "license": "CC0-1.0 / MIT",
      "categories": ["drums", "perc", "bass", "synth", "fx"],
      "tags": ["classic", "livecoding", "909", "breaks"],
      "sampleCount": 217,
      "featured": true,
      "previewPeaks": [0.1, 0.9, 0.6, 0.3, 0.15, 0.05]
    }
  ]
}
```

### Curation Site Responsibilities
1. **License & Safety Gate**: Only list public packs with clear permissive licenses (CC0, CC-BY, MIT) and verified audio MIME types (`.wav`, `.ogg`, `.mp3`, `.flac`, `.webm`) under a per-sample size cap (e.g., `<= 4 MB` for oneshots).
2. **Pre-Computed Visual Metadata**: Generate compact 24-bin waveform peak envelopes (`peaks: number[]`), duration (`ms`), detected spectral brightness (`0..1`), and normalized category tags so the XR UI can draw waveforms **before** downloading the audio file.
3. **Health Checks**: Periodically verify upstream GitHub links so broken repos are flagged or demoted automatically.

---

## 4. XR-First Sample Browser UX & Taxonomy

### 4.1 Shallow 3-Tier Taxonomy (Max 2 Clicks to Audition)
Instead of deep nested folders, every sample (curated or auto-classified from TidalCycles abbreviations like `bd`, `sd`, `hh`, `cp`, `cb`, `bass`, `pad`) maps into **8 top-level performance categories** plus **2 quick-access shelves**:

| Slot | Category | Color Accent | Typical Tidal / Strudel Aliases |
| --- | --- | --- | --- |
| ★ | **PINNED / RECENT** | `#F8FAFC` | Last 12 loaded & starred samples (zero-search recall) |
| 1 | **KICK / SUB** | `#FF3B5C` (Signal Coral) | `bd`, `kick`, `808bd`, `sub`, `bassdrum` |
| 2 | **SNARE / CLAP** | `#FFB020` (Solar Amber) | `sd`, `snare`, `cp`, `clap`, `rim`, `rs` |
| 3 | **HAT / CYMBAL** | `#00C8FF` (Sky Cyan) | `hh`, `oh`, `ch`, `hat`, `ride`, `crash`, `cym` |
| 4 | **PERC / TOM** | `#00E676` (Mint Emerald) | `perc`, `tom`, `lt`, `mt`, `ht`, `cb`, `conga`, `sh`, `tb` |
| 5 | **BASS / SYNTH** | `#5B6CFF` (Cobalt Violet) | `bass`, `arp`, `lead`, `synth`, `acid`, `pluck`, `saw` |
| 6 | **CHORD / PAD** | `#38E8DF` | `chord`, `stab`, `pad`, `piano`, `keys`, `rhodes`, `organ` |
| 7 | **BREAK / LOOP** | `#F472B6` | `breaks`, `amen`, `loop`, `drumloop` |
| 8 | **VOX / FX** | `#94A3B8` | `vox`, `vocal`, `fx`, `noise`, `riser`, `hit`, `misc` |

### 4.2 Eye + Ear Fast Preview Loop (Minimal Controller Gestures)
Confirmed Entry Paths (both guarantee an unambiguous target `OneshotSampler` instance):
- **One-Tap Performance Entry**: Trigger/click the current sample name readout strip on the `OneshotSampler` faceplate to pop open the 3D Sample Browser directly beside that module.
- **Context Menu Entry**: Aim at a `OneshotSampler` and open `ObjectContextMenu3D` (XR Left `X` / Desktop Right-click or `M`) → select **`LOAD SAMPLE`** at the top of the menu.

1. **Spatial Layout (3-Column Floating Panel — Same Depth-Free Overlay Family as `LeftHandPalette3D`)**:
   - **Left Rail (Category Pills)**: 8 color-coded icon/label pills + `★ RECENT` + `+ GITHUB` button.
   - **Center Grid (Pack / Sample Cards — 2×4 = 8 cards per page)**:
     - Each card displays: **Sample Name** (`BD_808_02`), **Pack Badge** (`DIRT`), **Duration** (`240ms`), and a **24-bar Mini Waveform Silhouette** tinted by category color (so the eye immediately distinguishes a short punchy transient from a long tail/pad!).
   - **Bottom Strip (Active Audition & Load Bar)**:
     - Shows currently auditioned sample waveform + `AUTO-PREVIEW: ON/OFF` toggle + `LOAD TO SAMPLER` confirm button.
2. **Minimal-Gesture Controller Mapping**:
   - **Hover / Focus = Instant Audition (Ear + Eye)**: Pointing the controller ray at a sample card for `180ms` (dwell debounce) automatically plays a short low-latency one-shot preview through a dedicated cue bus (non-destructive — does not overwrite the live sampler slot yet!) while illuminating the card's waveform playhead.
   - **Right Thumbstick Left / Right**: Flips pages smoothly (zero aim-and-click needed on `PREV`/`NEXT`).
   - **Right Thumbstick Up / Down**: Steps through the 8 categories on the Left Rail without moving the ray.
   - **Trigger Click**: Immediately loads the focused sample into the target `OneshotSampler` (or double-trigger if `AUTO-PREVIEW` is off: first trigger auditions, second trigger loads).
   - **Direct `github:` Entry (Zero-Friction Fallback)**:
     - Clicking `+ GITHUB` shows **Recent/Bookmarked Repos** as 1-tap cards first; only when adding a brand-new repo does it open `VirtualKeyboard3D` (or accept clipboard paste on Desktop / Companion).

### 4.3 Live Performance Safety Rules
- **Non-Blocking Fetch**: Downloading & decoding never stalls the 72/90fps XR render loop or the `AudioWorklet` DSP thread; a small ring progress indicator animates on the card while decoding, and the new PCM buffer swaps atomically on completion.
- **LRU Memory Cache**: Decoded `Float32Array` buffers and fetched `strudel.json` manifests are cached in memory (and optionally `CacheStorage`) so re-auditioning or switching between recent samples is instantaneous (`< 2ms`).
- **Offline / Broken Link Resilience**: If a `.mxr` scene references a `github:` sample that fails to fetch, the sampler falls back cleanly to its built-in procedural bank (`KICK`/`SNARE`/`HAT`/`CHORD`) and surfaces a non-blocking status badge (`SAMPLE FALLBACK: BUILTIN`) rather than silencing the patch.

---

## 5. Phased Implementation Plan

1. **Phase A (Completed now)**:
   - Canonical URI parser (`github:`, `curated:`, `https:`, `builtin:`), `strudel.json` manifest parser, TidalCycles → 8-category classifier, and Curation Registry schema in `packages/scene-schema/src/sampleSources.ts` + unit tests.
2. **Phase B (Audio Loader & Cache)**:
   - Add `SamplePackLoader` in `packages/audio-host` (jsDelivr/raw GitHub fetch, `decodeAudioData`, LRU cache, audition cue player, `.mxr` scene auto-hydration).
3. **Phase C (XR 3D Sample Browser UI)**:
   - Implement `SampleBrowser3D` in `packages/xr-engine/src/ui/` following the 3-column layout, 24-bar mini waveform cards, dwell-to-audition, and thumbstick category/page navigation above.
4. **Phase D (External Curation Site Integration)**:
   - Wire `CURATED_REGISTRY_URL` to the separately operated curation site and add deep-link/QR import support.
