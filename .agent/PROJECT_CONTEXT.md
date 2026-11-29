# ModularXR — Project Context

## 1. Overview & Strategic Positioning
**ModularXR** is a WebXR-based modular synthesizer authoring environment, live performance stage, broadcast suite, and zero-install web player.
- **Core Thesis**: Rather than competing with traditional linear DAWs, ModularXR focuses on **live audiovisual performance**, **broadcast-ready visual legibility**, **Eurorack-standard patching expanded into 3D space**, and **instant web scene sharing & multiplayer collaboration**.
- **Clean-Room DSP Policy**: `42futures/SynthVR-Modules` serves strictly as a functional/module-lineup reference (it lacks an open-source license and is tightly coupled to JUCE). All DSP in ModularXR must be clean-room C++ implementations or integrate permissive MIT/BSD libraries (e.g., DaisySP, Mutable Instruments eurorack code, FAUST).

## 2. Locked Technical Stack
- **DSP Core & Plugin ABI**: Headless C++20 core (`libmodularxr`) built via **multi-target CMake** (`wasm32` Emscripten with `simd128` inside a **single `AudioWorklet`** for 1-sample feedback accuracy, native host `clang++` for `CTest`, and `android-arm64-v8a` ready for Quest 3 Oboe/AAudio + embedded WAMR `.wasm` plugin execution).
- **3rd-Party Module SDK**:
  1. Lightweight **C ABI** (`MxPluginAPI.h`) for dynamically loaded standalone `.wasm` DSP modules inside the AudioWorklet.
  2. In-browser **FAUST (`.dsp`)** live compilation via `@grame/faustwasm`.
- **3D & WebXR Engine**: **TypeScript + Three.js** (WebGL2 / WebGPU with custom GLSL/TSL shaders). High-frequency visual updates (cables, LED rings, scopes, reactive stage geometry) run imperatively at 72/90/120fps directly from `SharedArrayBuffer` telemetry without UI framework re-render overhead.
- **Desktop Companion (Director & Hardware Bridge)**: **Electron** desktop app wrapping the web client plus native Node/C++ addons for **UDP OSC (TouchOSC)**, **Ableton Link**, **Native MIDI**, **External Audio I/O**, and **OBS 3rd-person Broadcast Rendering**.
- **Persistence & Multiplayer Backend**: Open `.mxr` JSON/bundle scene schema + lightweight self-hostable edge backend (**Cloudflare Workers / PartyKit + R2** or compatible WebSocket/WebRTC relay) using **Yjs CRDT** for reliable patch state and **WebRTC DataChannels** for low-latency clock/gesture/IK streams.

## 3. Signal & Engine Architecture Rules
- **Eurorack Voltage Conventions**:
  - Sample normalization: `1.0f == 1.0V` inside the DSP graph (`±5.0V` bipolar audio/CV, `0.0V ~ +10.0V` unipolar envelopes/gates, `1V/oct` pitch where `0.0V = C4 = 261.6256 Hz`).
  - Gate/Trigger Schmitt thresholds: High `>= 2.0V`, Low `<= 0.5V`, standard trigger pulse `1ms`.
- **Polyphony**: Up to **16 channels** per single cable (`float` arrays SIMD-aligned in 4-lane chunks).
- **Audio-to-XR Telemetry**: Lock-free Single-Producer Single-Consumer (SPSC) ring buffers on `SharedArrayBuffer` (requires COOP/COEP headers: `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`). Never pass per-frame CV/waveform arrays via `MessagePort.postMessage`.
- **Unified CV Routing**: Standard CV signals patch seamlessly into audio modules, 3D HRTF spatializer coordinates (`XYZ`), stage shader/lighting drivers (`VisualStageDriver`), and virtual broadcast cameras (`DirectorCameraRig`).
- **Multiplayer Audio Sync**: Deterministic local WASM synthesis by default (synced patch + Master Clock PLL + seeded PRNG + parameter deltas), supplemented by optional WebRTC Opus audio tracks strictly for live microphone/external hardware inputs.

## 4. Visual Design & Interaction Principles
- **Layered Industrial Metal + Bold Neon Aesthetic (Zero Wood / No Vintage)**:
  - **Zero-Primitive `.glb` Kitbash & Studio HDRI Mandate**: Assembling visible hardware from raw `THREE.BoxGeometry`, `CylinderGeometry`, `SphereGeometry`, or `IcosahedronGeometry` is strictly forbidden. `tools/asset-forge/` generates a ~12-part parametric CAD/mesh `.glb` hardware kit (45°-chamfered faceplates & ribbed 7U cases, 10-flute scalloped dials, axial-knurled pots, concave finger-saddle T-bar faders, stepped threaded Thonkiconn hex jacks, M3 socket cap screws, knurled 3.5mm plugs) with baked contact AO and normal maps, lit by a calibrated Studio Softbox HDRI environment (`PMREMGenerator` IBL).
  - **Mechanical Honesty & Negative-Space Cutouts**: Moving controls must never look glued onto uncut flat plates. Slide faders require **true pierced faceplate through-slots** (`12–14mm` deep dark sub-chassis cavity + recessed side-wall LED light guides leaving the center channel hollow) with a **machined steel lever tang (`축`)** rising from the internal slider carriage through the empty slot across a `4–5mm` air gap into the underside boss of the T-bar cap. Rotary dials require visible stepped steel pot shafts (`1.5–2mm` under-skirt air gap), and 3.5mm jacks require deep hollow bores (`10mm` cavity).
  - **State-Cycling LED Pushbuttons & Segmented VU Meters**: Include chamfered frosted silicone/polycarbonate LED chiclets seated inside recessed matte-black bezel wells (`2.5mm` spring travel, cycling cleanly across `OFF` + discrete palette states) and recessed 12-segment stereo `L/R` LED ladder VU meters (`7 × Emerald #00E676`, `3 × Amber #FFB020`, `2 × Coral #FF3B5C` with ballistic peak-hold driven from `SharedArrayBuffer`). Active lit LED pushbuttons must render an unmistakable subsurface SMD LED white-hot center hotspot + high-saturation HDR diffuser fill plus an additive neon bloom halo (`SRC_ALPHA, ONE`) illuminating the surrounding bezel/faceplate, contrasted sharply against a completely unlit matte-smoked `OFF` state (`emissive = [0,0,0]`).
  - **Solid Machined Hardware ("쇳덩이") & 5-Color Selectable Palette**: All-metal extruded matte-black/gunmetal 7U/6U performance cases (`#14171D`, never wood cheeks or vintage leather/brass) housing bright **Satin-Silver Anodized Aluminum (`#CFD6E0`, `Metalness 0.90`, `Roughness 0.26`, dark laser-etched MSDF text)** primary faceplates contrasted with **Matte Black Steel (`#15181F`, crisp white MSDF text)** sub-bezels and accent panels. Components (knob caps/rings, faders, LED buttons, cables, spatial instruments) support per-element color selection from a cohesive **5-Color Studio Palette** (`#00C8FF` Sky Cyan, `#FF3B5C` Signal Coral, `#FFB020` Solar Amber, `#00E676` Mint Emerald, `#5B6CFF` Cobalt Violet) persisted in `.mxr` JSON.
  - **Bold HDR Neon / Bloom Layer**: Selective bloom on active emissive rings, LED chiclets, VU ladders, and spatial instruments casting vivid colored specular reflections across adjacent brushed silver aluminum surfaces.
  - **True 3D Spatial Meshes & Contained-Core Thick Tube Cables**: 100% of racks, knobs, faders, labels, spatial controllers, and cables are meter-scale 3D meshes in WebXR world space (zero HTML DOM in XR sessions). Patch cords use thick (`6.0mm ~ 7.5mm`) 3D swept cylindrical tubes with **filleted dome stainless plug barrels, rounded tapered strain-relief boots matched to cable diameter, and $C^2$ normal-collinear exit curves** (`P'(0) || N_jack` with $\sin^2(\pi u)$ gravity sag so terminations curve smoothly without kinking); the fragment shader confines all neon waveform/ripple/pulse animations strictly within inner core `|r| < 0.64` inside a frosted/smoked outer polymer sheath (`|r| in [0.66, 1.0]` with Fresnel specular rim) so zero effect ever escapes the cable silhouette.
  - **Kinetic Gimbal & Reactive Matter Spatial Form Language**: Free-floating XR instruments reject platonic-solid clichés in favor of precision electro-mechanical sculptures—3-axis CNC-machined stainless gyroscope gimbal rings cradling an audio/CV-reactive ferrofluid/plasma shader core (`SnapshotMorphOrb`), machined end-block tensioned ribbon bridges (`AirRibbonTheremin`), and shock-mounted steel suspension drum pods (`SpatialPercPads`).
- **UI Copy Restraint**: Every label on module panels and HUDs must be strictly operational/informational (e.g., `COARSE`, `1V/OCT`, `CUTOFF`, `RES`). Never invent fictional hardware brand names, slogans, decorative serial codes, or space-filling sub-labels.
- **XR Input Separation**:
  - **Desktop**: Mouse/keyboard orbit/pan, drag-to-turn with Shift fine-tuning, quick-search palette.
  - **XR 6DoF Controllers**: Precision knob manipulation (virtual gear reduction, fine-tune modifier, haptics) and jack patching (ray + near touch).
  - **XR Hand Tracking**: Specialized for expressive 3D spatial instruments rather than tiny rotary pots.
- **Zero-G Space Locomotion (Vertical Ascent/Descent & 3D EVA Glide)**:
  - Because `1.75x` ergonomic XR racks and multi-tier synth towers span several meters vertically, performers navigate 3D space via **damped inertial Zero-G thrusters** (smooth ease-in/ease-out vertical ascent/descent and planar drift, plus *Lone Echo*-style one-handed `World-Grab` rail/air climbing) while keeping **horizon roll/pitch locked to World `+Y`** to prevent motion sickness.
  - Desktop: `WASD` + `E`/`Space` (Ascend) and `Q`/`C` (Descend) inertial flight; XR: thumbstick vertical thrust + grip pull-climb, paired with subtle ambient spatial dust motes and micro-haptic velocity feedback so vertical flight feels tactile and expressive.
- **XR Stage Mode & Environment Backdrop Switching**:
  - Performers switch live between `XR MODE: VR` (opaque studio environment with skin-coupled stage background, exponential fog, floor grid / neon shader floor, and 3-point stage lighting) and `XR MODE: MR` (`immersive-ar` camera passthrough with alpha-cleared background and hidden floor) directly inside `StageSystemMenu3D`.
- **Stage Skin Contract Rules (Extensible Component Rules)**:
  - All 3D hardware panels, chassis, knobs, faders, and speakers must bind exclusively to `SharedKitMaterials` semantic roles (`chassisDark`, `satinSilverPanel`, `matteBlackPanel`, `stainlessMachined`, `darkShaft`, `knurledBody`, `speakerCabinet`, `speakerCone`) rather than hardcoding surface colors/roughness.
  - Accent colors and cable shaders must derive from `StageSkinTokens` (`palette5`, `cable.radiusM`, `cable.sheathTint`, `cable.sheathOpacity`, `cable.coreGlow`), and every module/control must implement `setColor(hex)`.
  - Skin switching is strictly visual (persisted as `stageSkinId` in `.mxr` JSON) and must never alter DSP graph topology or audio output.
- **XR Controller-Scale Ergonomics & Minimum Clearance Standard** (calibrated to ~52mm-wide Quest 3 Touch Plus 6DoF controller heads):
  - **World Scale (`1.75x` Default XR Scale, User-Adjustable `1.0x ~ 2.5x`)**: Default XR `3U` row height = `225mm` (`0.225m`), `1 XR-HP` = `8.9mm`, with generous HP allocations (`8HP ~ 24HP` per module) rather than cramped physical density.
  - **Oversized Dials & Knobs (Zero Micro-Trimpots)**: Primary macro/cutoff/coarse dials `Ø 48mm ~ 56mm` (`28mm` tall); standard parameter knobs `Ø 34mm ~ 40mm` (`24mm` tall). Knobs `< 28mm` are strictly prohibited.
  - **Two-Handed Controller Clearance (`Pitch`)**: Minimum knob-to-knob center spacing `>= 62mm` (`>= 75mm` around primary dials) so left and right 6DoF controllers can operate adjacent controls simultaneously without physical controller shells colliding.
  - **Long-Throw Sculpted Faders**: Minimum `100mm ~ 120mm` travel length with wide machined T-bar caps (`32mm × 18mm × 22mm` tall) for smooth mid-air arm modulation.
  - **Oversized Jacks & Magnetic Snap Cones**: `Ø 20mm` XR-scaled hex collars, `>= 36mm` center-to-center jack pitch, and `16mm` magnetic snap cones with hover hysteresis.
- **Canonical Visual Reference**: Refer to `docs/ui-concepts/` for locked brushed stainless (`#C6CDD6`) + matte gunmetal (`#15181F`) materials, bold neon dual-arc CV rings (`#00F0FF` / `#FF1E8A` / `#00FF85`), contained-core thick 3D tube cables, spatial instrument geometry, and minimal broadcast HUD density.

## 5. Native Portability Guardrails (Quest 3 Android NDK / OpenXR Readiness)
- **Headless C++ Engine (`libmodularxr`)**: Patch graph topology, port/polyphony validation, 8-slot snapshot morphing, Master Clock PLL state, and `.mxr` JSON serialization/deserialization live inside standard C++20 (`packages/dsp-core`). TypeScript/Three.js (`packages/xr-engine`) acts strictly as a thin View & Input Shell.
- **Zero Emscripten Leakage & CMake Multi-Target**: Core C++ headers and sources must never `#include <emscripten.h>`. Keep WebAssembly bindings isolated under `packages/dsp-core/bindings/wasm/` so native builds (`CTest` on macOS/Linux and `android-arm64-v8a` with Oboe/AAudio) always compile cleanly. On Quest 3 Native, 3rd-party `.wasm` plugins (`MxPluginAPI.h`) execute unmodified via an embedded lightweight WASM runtime (e.g., WAMR), and UDP TouchOSC / Ableton Link connect directly on-device without a PC bridge.
- **Portable SIMD Abstraction**: Never hardcode `wasm_simd128.h` intrinsics inside DSP processors. Route 4-lane `float32x4` operations through a portable SIMD wrapper header (or `xsimd`/`Highway`) mapping cleanly to **WASM SIMD128** on web and **ARM NEON** on Quest 3 / Apple Silicon.

## 6. Planned Monorepo Layout
- `docs/ui-concepts/` — Confirmed UI concept renders and lookbook (`README.md`)
- `tools/asset-forge/` — Parametric Python CAD/mesh generator producing ~12 beveled/fluted `.glb` hardware & kinetic gimbal parts + baked AO/normal maps
- `packages/dsp-core/` — C++20/Emscripten modular graph engine & v1 core DSP processors
- `packages/plugin-sdk/` — `MxPluginAPI.h` C ABI headers, manifest validator, C++ & FAUST templates
- `packages/audio-host/` — WebAudio `AudioWorklet` processor, `SharedArrayBuffer` ring buffers, FAUST loader, WebMIDI
- `packages/scene-schema/` — `.mxr` TypeScript types, JSON validator, migration & snapshot morphing model
- `packages/xr-engine/` — Three.js renderer, PBR+luminescent module builder, GPU cable/visual shaders, WebXR & desktop input controllers
- `packages/net-sync/` — Yjs CRDT state sync, WebRTC signaling/DataChannel clock & avatar/hand IK smoothing (1-Euro filter)
- `apps/web/` — Unified Authoring + Standalone WebXR + Zero-Install URL Player web app
- `apps/desktop-director/` — Electron Broadcast Camera Director & UDP TouchOSC / Ableton Link / MIDI hardware bridge
- `apps/edge-sync/` — Cloudflare Worker / PartyKit room coordinator & `.mxr` share storage API
