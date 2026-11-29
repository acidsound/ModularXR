# `.mxr` Scene & `.mxrb` Bundle Format Specification

> **Status**: Implementation-Locked (`v1.0.0` Active in `packages/scene-schema`, `v1.1.0` Bundle/Share Extensions Ready)
> **Primary Implementation**: `packages/scene-schema/src/index.ts`, `packages/dsp-core/`

---

## 1. Self-Grill Design Decisions (Resolved Upfront)

| Question | Decision | Rationale |
| :--- | :--- | :--- |
| **JSON vs Binary?** | Primary `.mxr` is **UTF-8 JSON** (`application/vnd.modularxr.scene+json`); offline plugin-inclusive archives use **`.mxrb` (ZIP)**. | JSON diffs cleanly in Git, maps 1:1 to Yjs CRDT maps, and compresses to ~1–2 KB via Deflate for URL hash sharing. |
| **How are parameter values stored?** | Strictly **normalized `[0.0 .. 1.0]` IEEE-754 floats** (`bipolar` center = `0.5`). | Decouples `.mxr` persistence, 8-slot trilinear morphing, and `CMD_OP_SET_PARAM` ring-buffer commands from display units (`Hz`, `ms`, `dB`). |
| **How are 3D coordinates stored?** | Right-handed WebXR **`local-floor` meters** (`+X` right, `+Y` up, `-Z` forward), Euler `XYZ` radians. | Zero coordinate-system conversion between `.mxr`, Three.js, WebXR `local-floor`, and Quest OpenXR. |
| **Where do custom DSP modules live?** | **FAUST `.dsp`** embeds inline in `faustSources[]`; **C-ABI `.wasm`** references `sha256` + `wasmUrl` (or embeds inside `.mxrb` under `plugins/`). | FAUST text is < 4 KB and compiles in-browser; binary `.wasm` modules need content-addressed caching & integrity verification. |
| **How does URL hash sharing avoid 8 KB URL limits?** | Patches whose Deflate-raw + Base64URL payload `<= 3072 chars` use `#mxr=<payload>` (serverless); larger patches upload to `apps/edge-sync` R2 (`#s=<shortId>`). | Guarantees instant zero-backend sharing for 95% of patches while supporting arbitrary multi-rack setups. |

---

## 2. Canonical `.mxr` v1.0.0 JSON Schema

### 2.1 Root Document (`MxrScene`)

```ts
export type Vec3 = [number, number, number]; // [x, y, z] in meters or Euler XYZ radians
export type StageSkinId = 'studio_metal' | 'neon_preview' | 'pastel_ceramic';

export interface MxrScene {
  /** Semantic schema version. Must equal "1.0.0" (migrators upgrade older/newer minor versions). */
  schemaVersion: '1.0.0';
  /** Operational scene title (1..80 chars). */
  title: string;
  /** Master clock tempo in beats per minute [30.0 .. 300.0]. */
  bpm: number;
  /** Deterministic unsigned 32-bit PRNG seed for noise/random modules across multiplayer peers. */
  prngSeed: number;
  /** World ergonomic scale multiplier [1.0 .. 2.5]. Default XR scale = 1.75. */
  xrScale: number;
  /** Visual-only stage skin token. Defaults to "studio_metal" if omitted. Zero DSP impact. */
  stageSkinId?: StageSkinId;
  /** Final stereo audio sink binding (typically MasterOutLimiter or stereo mixer). */
  masterOutput: {
    nodeId: string;
    portL: string;
    portR: string;
  };
  /** Ordered list of rack cases in world space. */
  racks?: MxrRack[];
  /** Ordered list of rack-mounted, free-floating, speaker, and spatial instrument nodes. */
  modules: MxrModuleNode[];
  /** Directed patch cords connecting output ports to input ports. */
  cables: MxrCable[];
  /** Exactly 8 corner snapshots for 3D XYZ trilinear morphing. */
  snapshots: MxrSnapshot[];
  /** Exposed quick-access macro bindings for zero-install Web Player / TouchOSC. */
  playerMacros: MxrPlayerMacro[];
  /** Optional external C-ABI .wasm plugin references. */
  customPlugins?: MxrCustomPluginRef[];
  /** Optional inline FAUST DSP sources compiled on scene load. */
  faustSources?: MxrFaustSourceRef[];
}
```

### 2.2 Rack Case (`MxrRack`)

```ts
export interface MxrRack {
  /** Unique rack identifier within scene (e.g. "rack_voice", "rack_groove"). */
  id: string;
  /** Operational case header label (e.g. "VOICE & FX 7U"). */
  title: string;
  /** Width in XR-HP units (> 0, standard 84 / 96 / 104 / 120; 1 XR-HP = 8.9mm at 1.75x). */
  hpWidth: number;
  /** World-space center position [x, y, z] in meters. Standing bottom edge >= 1.00m. */
  position: Vec3;
  /** World-space Euler XYZ rotation [rx, ry, rz] in radians. */
  rotation: Vec3;
}
```

### 2.3 Module Node (`MxrModuleNode`)

```ts
export interface MxrModuleNode {
  /** Unique node ID within scene (ASCII [a-zA-Z0-9_-], max 32 chars). */
  id: string;
  /** Built-in catalog typeId (19 core/spatial/stage modules) or custom plugin/FAUST typeId. */
  typeId: string;
  /** Optional user-renamed panel title. Falls back to ModuleDescriptor.title. */
  title?: string;
  /** Primary faceplate material role binding. */
  panelFinish: 'satin_silver' | 'matte_black';
  /** Default hex color (#RRGGBB) from active 5-color skin palette. */
  accentColor: string;
  /** Parent rack ID when docked, or null/undefined when free-floating in 3D space. */
  rackId?: string | null;
  /** Local horizontal center offset (meters) along parent rack rail when rackId != null. */
  slotX?: number;
  /** World-space position [x, y, z] in meters (authoritative when rackId == null; derived via propagateRackTransformToModules when docked). */
  position: Vec3;
  /** World-space Euler XYZ rotation [rx, ry, rz] in radians. */
  rotation?: Vec3;
  /** Normalized parameter map: paramId -> float in [0.0 .. 1.0]. Bipolar 0-center = 0.5. */
  params: Record<string, number>;
  /** Optional per-control hex color overrides: paramId -> "#RRGGBB". */
  controlColors?: Record<string, string>;
  /** MatrixSeq16x4 4x16 cell states: 0 = OFF, 1 = GATE, 2 = ACCENT. */
  seqCells?: number[][];
  /** Horizontal magnetic chain target nodeId for 16xN serial step extension. */
  seqSerialNextId?: string | null;
  /** Vertical magnetic chain source nodeId for phase-locked parallel sync. */
  seqParallelSyncId?: string | null;
}
```

### 2.4 Patch Cable (`MxrCable`)

```ts
export interface MxrCable {
  /** Unique cable ID. */
  id: string;
  /** Source module nodeId (must reference an 'output' port). */
  fromNode: string;
  /** Source output portId. */
  fromPort: string;
  /** Destination module nodeId (must reference an 'input' port). */
  toNode: string;
  /** Destination input portId. Single-input rule: at most 1 cable per (toNode, toPort). */
  toPort: string;
  /** Polyphonic channel count [1 .. 16] (SIMD 4-lane aligned in C++ DSP graph). */
  polyChannels: number;
  /** Cable sheath/core accent color ("#RRGGBB"). */
  color: string;
}
```

### 2.5 3D Morph Snapshots & Custom DSP (`MxrSnapshot`, `MxrCustomPluginRef`, `MxrFaustSourceRef`)

```ts
export interface MxrSnapshot {
  name: string;
  /** Flat key format: "<nodeId>.<paramId>" -> normalized float [0.0 .. 1.0]. */
  params: Record<string, number>;
}

export interface MxrCustomPluginRef {
  typeId: string;
  wasmUrl?: string;
  /** Optional hex SHA-256 of .wasm binary (required inside .mxrb bundles & R2 uploads). */
  sha256?: string;
  manifest?: Record<string, unknown>;
}

export interface MxrFaustSourceRef {
  typeId: string;
  dspCode: string;
}
```

---

## 3. Signal, Port & Morphing Semantics

### 3.1 Voltage & Normalization Rules
- **DSP Internal Voltage**: `1.0f == 1.0V` (`±5.0V` audio/bipolar CV, `0.0V .. +10.0V` unipolar envelopes/gates, `1V/oct` pitch where `0.0V = C4 = 261.6256 Hz`).
- **Gate / Trigger Schmitt Trigger**: High `>= 2.0V`, Low `<= 0.5V`, trigger pulse width `1.0 ms`.
- **Port Fan-Out / Fan-In**:
  - One **output** port (`fromNode.fromPort`) MAY fan out to arbitrarily many input ports.
  - One **input** port (`toNode.toPort`) accepts **at most one** incoming cable. Connecting a new cable to an occupied input port atomically replaces the existing cable.
  - Feedback loops (cycles in `cables[]`) are valid: `libmodularxr` detects Strongly Connected Components (SCCs) via Tarjan's algorithm and inserts a 1-sample (`1 / sampleRate`) unit delay on feedback back-edges.

### 3.2 8-Corner Trilinear Snapshot Morphing (`SnapshotMorphOrb`)
`snapshots` MUST have length `8`, ordered in binary `(X, Y, Z)` corner bit-order (`index = (zBit << 2) | (yBit << 1) | xBit`):

| Index | Corner `(X, Y, Z)` | Weight $w_i(u_x, u_y, u_z)$ for $u \in [0, 1]^3$ |
| :---: | :---: | :--- |
| `0` | `(0, 0, 0)` | $(1 - u_x)(1 - u_y)(1 - u_z)$ |
| `1` | `(1, 0, 0)` | $u_x(1 - u_y)(1 - u_z)$ |
| `2` | `(0, 1, 0)` | $(1 - u_x)u_y(1 - u_z)$ |
| `3` | `(1, 1, 0)` | $u_x u_y(1 - u_z)$ |
| `4` | `(0, 0, 1)` | $(1 - u_x)(1 - u_y)u_z$ |
| `5` | `(1, 0, 1)` | $u_x(1 - u_y)u_z$ |
| `6` | `(0, 1, 1)` | $(1 - u_x)u_y u_z$ |
| `7` | `(1, 1, 1)` | $u_x u_y u_z$ |

For each key `k` in `snapshots[0].params`, the interpolated normalized value is:

$$\text{value}(k) = \text{clamp}_{[0, 1]}\left(\sum_{i=0}^{7} w_i \cdot \text{snapshots}[i].\text{params}[k]\right)$$

---

## 4. Validation Checklist (`validateMxrScene`)

Every loader (Web client, Edge Worker API, Desktop Companion, C++ `libmodularxr`) MUST enforce:
1. `schemaVersion === "1.0.0"`.
2. `30 <= bpm <= 300`, `1.0 <= xrScale <= 2.5`, `Number.isInteger(prngSeed)`.
3. Unique non-empty `rack.id`, `rack.hpWidth > 0`.
4. Unique non-empty `module.id`; if `module.rackId` is string, it must exist in `racks[]`; all `module.params[*]` finite in `[0, 1]`.
5. `masterOutput.nodeId` exists in `modules[]`.
6. Unique non-empty `cable.id`; `fromNode` and `toNode` exist in `modules[]`; `fromPort` is an output and `toPort` is an input; `1 <= polyChannels <= 16`; no duplicate `(toNode, toPort)` pairs.
7. `snapshots.length === 8`.
8. Payload limits on untrusted network uploads: JSON byte length `<= 512 KB`, `modules.length <= 64`, `cables.length <= 256`, `faustSources[*].dspCode.length <= 32 KB`.

---

## 5. URL Fragment Encoding & `.mxrb` Bundle Container

### 5.1 Serverless URL Hash (`#mxr=...`)
Used when sharing a pure built-in / FAUST scene without external `.wasm` binaries:
1. Serialize `MxrScene` to minified UTF-8 JSON (`JSON.stringify(scene)`).
2. Compress via Web `CompressionStream('deflate-raw')`.
3. Encode bytes as URL-safe Base64 (`+` → `-`, `/` → `_`, strip `=`).
4. If resulting string `<= 3072` characters, write to `location.hash = "#mxr=" + encoded`.
5. Otherwise, `POST /api/scenes` to `apps/edge-sync` (Section 6 of `docs/DESIGN_MULTIPLAYER_EDGE_SYNC.md`) and set `location.hash = "#s=" + shortId`.

### 5.2 `.mxrb` Offline Archive Layout (ZIP Store/Deflate)
Used when archiving or sharing scenes containing compiled C-ABI `.wasm` plugins:

```text
patch_name.mxrb (ZIP archive)
├── manifest.json                     # { format: "mxrb", version: "1.0.0", createdAt, sha256Map }
├── scene.mxr                         # Canonical MxrScene JSON (wasmUrl set to "bundle://plugins/<typeId>.wasm")
└── plugins/
    ├── WaveFolder.wasm               # Standalone wasm32-unknown-unknown C-ABI binary (<= 2 MB)
    └── WaveFolder.manifest.json      # MxPluginManifest JSON
```

---

## 6. Version Migration Contract (`packages/scene-schema/src/migrate.ts`)

When introducing future schema fields:
- **Additive optional fields** (like `stageSkinId` or `controlColors`) keep `schemaVersion: "1.0.0"` with deterministic defaults on read.
- **Breaking structural changes** bump `schemaVersion` (e.g. `"1.1.0"`) and register a pure function `migrate_1_0_to_1_1(raw: unknown): MxrScene` inside `migrateMxrScene(input: unknown): MxrScene` executed **before** `validateMxrScene()`.
