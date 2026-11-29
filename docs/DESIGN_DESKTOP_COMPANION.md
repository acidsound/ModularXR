# Electron Desktop Companion (Director & Hardware Bridge) — Implementation Design Specification

> **Target App**: `apps/desktop-director` (Electron + Node UtilityProcess + Dual-Window WebGL2 Broadcast Suite)
> **Related Menu Entry**: `StageSystemMenu3D` → `BROADCAST DIRECTOR` (`action: 'broadcast_stage'`)
> **Companion Specs**: [SPEC_MXR_FORMAT.md](file:///docs/SPEC_MXR_FORMAT.md), [DESIGN_MULTIPLAYER_EDGE_SYNC.md](file:///docs/DESIGN_MULTIPLAYER_EDGE_SYNC.md)

---

## 1. Self-Grill Architectural Decisions (Resolved Upfront)

| Question | Decision | Rationale |
| :--- | :--- | :--- |
| **Should hardware I/O use Electron `ipcRenderer` only, or a local network bridge?** | **Local Loopback + LAN WebSocket Bridge (`ws://0.0.0.0:9420` with 6-digit PIN pairing)** hosted inside an Electron `utilityProcess`. | Serves **both** the local Electron window (`ws://127.0.0.1:9420`) **and** a standalone **Meta Quest 3 headset on Wi-Fi**! A performer in Quest MR can play ModularXR while their Mac/PC bridges Ableton Link, TouchOSC, USB MIDI, and renders a 1080p60 3rd-person OBS Clean Feed on the desktop GPU. |
| **How do we avoid C++ native-addon build fragility across macOS & Windows?** | Pure Node `node:dgram` for **UDP OSC (TouchOSC)**, Chromium WebAudio/WebMIDI for audio/MIDI where possible, and optional N-API prebuilds (`abletonlink` / `@julusian/midi`) isolated in `utilityProcess` with graceful fallback if absent. | App always builds and launches cleanly out of the box even on machines without Xcode/MSVC installed. |
| **How does OBS capture a clean 3rd-person broadcast feed without HUD clutter?** | **Dual-Window Architecture**: Window 1 = **Director Control Deck**, Window 2 = **Borderless Clean-Feed Output (`1920×1080` / `2560×1440`)** synced over loopback Yjs/fast-lane state, with optional `transparent: true` alpha background for OBS compositing! | Works identically on macOS (ScreenCaptureKit / Window Capture) and Windows (DXGI Window / Game Capture) with zero OBS plugin installation required. |
| **How does `SharedArrayBuffer` work in Electron without `coi-serviceworker.js` reload flicker?** | Inject `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` directly in Electron Main via `session.defaultSession.webRequest.onHeadersReceived`. | `crossOriginIsolated === true` on the very first navigation frame with zero ServiceWorker reload. |

---

## 2. Architecture Overview

```mermaid
flowchart TB
  subgraph ElectronMain["Electron Main Process (src/main/)"]
    WinCtrl["Window 1: Director Control Deck (Authoring + Camera Switcher + I/O Matrix)"]
    WinClean["Window 2: OBS Clean Feed (Zero-HUD 3rd-Person DirectorCameraRig)"]
    Headers["COOP/COEP Header Injector + Media/MIDI Permission Handler"]
  end

  subgraph BridgeProc["Electron UtilityProcess (src/bridge/hardwareBridgeWorker.ts)"]
    WSServer["Local + LAN Bridge Server (ws://0.0.0.0:9420, PIN Auth)"]
    OscEngine["UDP OSC 1.0 Codec (node:dgram :8000 in / :9000 out -> TouchOSC)"]
    LinkEngine["Ableton Link Adapter (120Hz Beat/Phase/BPM PLL)"]
    MidiEngine["Virtual & Hardware MIDI Router (CoreMIDI / WinMM)"]
    WSServer <--> OscEngine
    WSServer <--> LinkEngine
    WSServer <--> MidiEngine
  end

  Quest["Meta Quest 3 (Optional LAN Peer)"] <== "Wi-Fi WS (:9420) + WebRTC" ==> WSServer
  WinCtrl <== "Loopback WS (127.0.0.1:9420)" ==> WSServer
  WinClean <== "Loopback WS (127.0.0.1:9420)" ==> WSServer
  OBS["OBS Studio (Window / Game Capture, Optional Alpha)"] --> WinClean
```

---

## 3. Package & File Layout to Create

```text
apps/desktop-director/
├── package.json                      # electron, electron-builder, ws; workspace deps: @modularxr/web, @modularxr/xr-engine, @modularxr/scene-schema, @modularxr/net-sync
├── tsconfig.json
├── electron-builder.yml              # appId: com.appsoulute.modularxr.director (per Reverse Domain rule)
├── src/
│   ├── main/
│   │   ├── index.ts                  # App lifecycle, COOP/COEP headers, permission grants, dual BrowserWindow manager
│   │   ├── preload.ts                # Minimal contextBridge exposing bridgeWsUrl, pairingPin, toggleCleanFeedWindow()
│   │   └── windowManager.ts          # Window 1 (Director Deck) & Window 2 (16:9 locked OBS Clean Feed, frameless/alpha)
│   ├── bridge/
│   │   ├── hardwareBridgeWorker.ts   # Electron utilityProcess entry hosting ws://0.0.0.0:9420
│   │   ├── oscCodec.ts               # Zero-dependency RFC OSC 1.0 binary parser & builder (,f ,i ,s + #bundle)
│   │   ├── touchOscMapper.ts         # Maps /mxr/param/<node>/<param>, /mxr/macro/<1..8>, /mxr/morph/xyz, /mxr/cam/<preset>
│   │   ├── abletonLinkService.ts     # Ableton Link session wrapper + pure-JS internal clock fallback
│   │   └── midiBridge.ts             # 1V/oct MIDI Note/PitchBend/CC -> CV converter & Virtual MIDI port manager
│   └── renderer/
│       ├── director.html             # Operator Deck shell embedding @modularxr/xr-engine + Director HUD drawer
│       ├── cleanFeed.html            # Zero-DOM canvas-only 3rd-person Broadcast Renderer (?cleanFeed=1)
│       ├── directorCameraRig.ts      # 6-mode cinematic camera rig (Orbit, Dolly, Rack Macro, Auto-Cut, CV-Reactive, Performer Follow)
│       └── directorMain.ts           # Wires HardwareBridgeClient + DirectorCameraRig + ModularXRStage
└── test/
    └── desktopDirector.test.ts       # OSC 1.0 binary codec, TouchOSC address routing, MIDI->1V/oct math, DirectorCameraRig spring tests
```

> **Bundle ID Compliance**: Per global project rules, `electron-builder.yml` MUST set `appId: "com.appsoulute.modularxr.director"`.

---

## 4. Hardware Bridge Subsystems (`src/bridge/`)

### 4.1 Zero-Dependency UDP OSC 1.0 & TouchOSC Protocol (`oscCodec.ts`, `touchOscMapper.ts`)
Listens on configurable UDP port (default `0.0.0.0:8000`) and sends bidirectional feedback (`15Hz` throttled LED/fader sync) to TouchOSC client IP:port (default `:9000`):

| OSC Address Pattern | Type Tag | Range | Action in ModularXR |
| :--- | :---: | :---: | :--- |
| `/mxr/param/<nodeId>/<paramId>` | `,f` | `0.0 .. 1.0` | Sets normalized module parameter (`CommandRingWriter.pushSetParam` + scene sync) |
| `/mxr/macro/<1..8>` | `,f` | `0.0 .. 1.0` | Drives `scene.playerMacros[i - 1]` target parameter & sends feedback to TouchOSC |
| `/mxr/morph/xyz` | `,fff` | `[0..1]^3` | Drives `SnapshotMorphOrb` 3D trilinear interpolation (`CMD_OP_MORPH_3D`) |
| `/mxr/seq/<nodeId>/<row>/<step>` | `,i` | `0 \| 1 \| 2` | Toggles `MatrixSeq16x4` cell state (`CMD_OP_SET_SEQ_STEP`) |
| `/mxr/transport/run` | `,i` | `0 \| 1` | Starts / stops audio groove (`ModularAudioHost`) |
| `/mxr/transport/bpm` | `,f` | `30 .. 300` | Updates master clock BPM (`CMD_OP_SET_BPM`) |
| `/mxr/cam/preset` | `,s` | preset ID | Switches `DirectorCameraRig` shot (`wide_stage`, `orbit_slow`, `seq_macro`, `orb_close`, `performer_ots`, `auto_cv`) |

### 4.2 Ableton Link Bridge (`abletonLinkService.ts`)
- Polls Link session quantum (`quantum = 4.0` beats) at `120Hz` inside `hardwareBridgeWorker`.
- Emits `{ enabled, numPeers, bpm, beat, phase }` over the local WebSocket (`opcode 0x30`) to connected `ModularXRStage` / `AudioWorklet` instances, driving the exact same `clockPll.ts` BPM-slew PLL defined in `packages/net-sync`!
- Start/Stop Sync: When `isStartStopSyncEnabled` is active, Link transport start/stop triggers `MasterClockDivider.run`.

### 4.3 Native MIDI & External Audio I/O (`midiBridge.ts`)
- **MIDI-to-CV Conversion** (feeds `MidiToCV` / virtual CV bus or mapped module params):
  - **1V/oct Pitch**: `voct = (midiNote - 60) / 12.0 + pitchBendSemitones / 12.0` (`C4 = MIDI 60 = 0.0V`).
  - **Gate**: `NoteOn (vel > 0)` → `+8.0V`, `NoteOff` → `0.0V` (supports `Mono Last-Note`, `Lowest`, and `16-Voice Poly` round-robin allocation matching 16-channel poly cables).
  - **Velocity & Aftertouch**: Normalized `0.0V .. +10.0V` unipolar CV.
  - **MIDI Learn**: Clicking `MIDI LEARN` in Director Deck arms the next touched 3D dial/fader and binds incoming `(channel, cc)` to `nodeId.paramId`.
- **External Audio Interface I/O**:
  - Uses Chromium `navigator.mediaDevices.getUserMedia({ audio: { deviceId, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 8 } } })` + `AudioContext.setSinkId(outputDeviceId)` so multi-channel USB/Thunderbolt audio interfaces (ES-8 / ES-9 DC-coupled Eurorack interfaces!) route directly into and out of the `AudioWorklet`!

---

## 5. 3rd-Person Broadcast `DirectorCameraRig` (`src/renderer/directorCameraRig.ts`)

Rendered inside **Window 2 (`cleanFeed.html`)** with **zero HTML overlays, zero gizmos, and optional transparent alpha background** (`?alpha=1` sets `renderer.setClearColor(0x000000, 0)` for mixed-reality / VJ layering in OBS):

1. **6 Camera Modes**:
   - `wide_stage`: Hero 3/4 wide shot framing both 7U racks, stereo speakers, and spatial instruments.
   - `orbit_slow`: Critically damped sinusoidal orbital dolly around stage center (`radius = 1.65m`, `period = 28s`).
   - `seq_macro`: Tight shallow-angle macro on `MatrixSeq16x4` & live glowing patch cables.
   - `voice_macro`: Close-up side angle on `VOICE & FX 7U` (matching `og-preview.jpg` composition).
   - `performer_ots`: Over-the-shoulder shot tracking the Quest 3 performer's 6DoF head/hands (`remoteAvatar3D`) as they patch cables in mid-air!
   - `auto_director`: Beat-synced automatic camera switcher cutting on 4-bar / 8-bar boundaries (or when a performer grabs a cable/spatial instrument, smoothly framing the active interaction).
2. **CV-Reactive Camera Modulation**:
   - Reads live `TelemetryFrame` (`rmsL`, `rmsR`, or dedicated `VisualStageDriver` CV port):
     - Subtle low-end bass kick FOV micro-pulse (`±1.2°` damped spring) and optional subtle handheld camera breathing (`Perlin/simplex` low-frequency drift `0.4Hz`).
3. **Critically Damped Spring Transitions**:
   - Switching between presets supports **Hard Cut** (on beat) or **Smooth Crane Glide** (critically damped second-order spring $\ddot{x} + 2\omega_0 \dot{x} + \omega_0^2 (x - x_{\text{target}}) = 0$ with configurable $\omega_0 \in [1.5, 6.0]\text{ rad/s}$).

---

## 6. Security & LAN Pairing Rules

- By default, `ws://127.0.0.1:9420` accepts connections from local Electron windows using an ephemeral per-launch secret token injected via `preload.ts`.
- **LAN Mode (for Quest 3 Pairing)** is opt-in via a toggle in Window 1 (`PAIR QUEST HEADSET`):
  - Displays local LAN IP + **6-digit rotating PIN** (`ws://192.168.x.x:9420`).
  - Quest user opens `StageSystemMenu3D` → `BROADCAST DIRECTOR`, enters IP + PIN on `VirtualKeyboard3D`, and receives a session capability token. Unauthenticated LAN WebSocket frames are dropped immediately.

---

## 7. Step-by-Step Implementation & Verification Plan

1. **Scaffold `apps/desktop-director`**: Set up Electron Main (`COOP/COEP` header hook + permissions), `preload.ts`, and Vite multi-page build (`director.html` + `cleanFeed.html` reusing `@modularxr/xr-engine`).
2. **Implement `oscCodec.ts` & `touchOscMapper.ts` + Unit Tests**: Verify binary OSC message & `#bundle` encoding/decoding, 4-byte null-padded string alignment, and `/mxr/*` parameter/macro/camera routing in Vitest (`desktopDirector.test.ts`).
3. **Implement `abletonLinkService.ts` & `midiBridge.ts`**: Wire 1V/oct pitch/gate/CC math + MIDI Learn persistence.
4. **Implement `DirectorCameraRig` & Clean-Feed Window**: Verify borderless `1920×1080` 60fps output, alpha transparency toggle, CV-reactive FOV spring, and Quest 3 6DoF avatar framing.
5. **Un-reserve `BROADCAST DIRECTOR` in `StageSystemMenu3D.ts`**: Remove `reserved: true` on `id: 'broadcast'` (`StageSystemMenu3D.ts` line 109) to open the Clean-Feed window (in Electron) or LAN pairing dialog (in Web/Quest).
