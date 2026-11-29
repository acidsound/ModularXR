# Multiplayer & Edge Sync — Implementation Design Specification

> **Target Packages**: `packages/net-sync` (Client SDK) + `apps/edge-sync` (Cloudflare Workers + Durable Objects + R2)
> **Related Menu Entry**: `StageSystemMenu3D` → `SHARE STAGE` (`action: 'share_stage'`)
> **Companion Specs**: [SPEC_MXR_FORMAT.md](file:///docs/SPEC_MXR_FORMAT.md), [PROJECT_CONTEXT.md](file:///.agent/PROJECT_CONTEXT.md)

---

## 1. Self-Grill Architectural Decisions (Resolved Upfront)

| Question | Decision | Rationale |
| :--- | :--- | :--- |
| **Stream master audio over WebRTC, or synthesize locally on each peer?** | **Deterministic Local WASM Synthesis** on every peer; WebRTC Opus audio tracks are optional and reserved strictly for live mic/hardware inputs. | Streaming compressed Opus synth audio adds 40–90ms latency, destroys Eurorack high-frequency transients, and prevents per-listener HRTF 3D spatialization in WebXR. |
| **How do two peers patching into the same input jack simultaneously avoid corrupting the graph?** | Key `Y.Map('cables')` by **destination socket `"${toNode}.${toPort}"`**, not by `cable.id`. | Enforces the hardware single-input rule at the CRDT layer: concurrent patches into the same input deterministically converge to one cable via Yjs clientID ordering. |
| **Won't 60–90Hz knob dragging bloat the Yjs CRDT document & trigger GC spikes?** | **Two-Tier Transport**: live drag deltas (`60Hz`) travel over an **unreliable/unordered WebRTC DataChannel**; Yjs commits **only once on release** (`pointerup` / `selectend`). | Keeps Yjs document history tiny, matches `UndoRedoManager`'s single-step gesture coalescing, and delivers `< 15ms` peer-to-peer knob response. |
| **How do local `AudioWorklet` sequencers stay beat-locked without clicks?** | **Cristian Clock Offset + Proportional-Integral BPM Slew PLL** (`±0.15%` max tempo nudge via `CMD_OP_SET_BPM`). | Avoids hard playhead jumps (which double-trigger or skip drum steps) and converges to `< 0.5ms` step alignment within ~1.5 seconds. |
| **What if corporate/mobile NAT blocks UDP WebRTC DataChannels?** | Automatic **WebSocket Binary Relay Fallback** through the room's Durable Object (`0x20` fast-lane frame prefix), throttled to `20Hz`. | Guarantees 100% connectivity everywhere (Quest Wi-Fi, LTE tethering, strict firewalls) without code changes in `ModularXRStage`. |

---

## 2. System Topology

```mermaid
flowchart LR
  subgraph PeerA["Peer A (Browser / Quest 3)"]
    StageA["ModularXRStage (72/90/120Hz)"]
    NetA["@modularxr/net-sync"]
    AudioA["AudioWorklet (libmodularxr WASM)"]
    StageA <--> NetA
    NetA -- "SAB CommandRing" --> AudioA
  end

  subgraph Edge["apps/edge-sync (Cloudflare)"]
    Worker["Worker Router (/api/*)"]
    DO["RoomCoordinatorDO (SQLite + WS Hibernation)"]
    R2["R2 Bucket (mxr-bundles)"]
    Worker --> DO
    Worker --> R2
  end

  subgraph PeerB["Peer B (Browser / Quest 3)"]
    StageB["ModularXRStage"]
    NetB["@modularxr/net-sync"]
    AudioB["AudioWorklet (libmodularxr WASM)"]
    StageB <--> NetB
    NetB -- "SAB CommandRing" --> AudioB
  end

  NetA <== "WSS: Yjs Sync + WebRTC Signaling" ==> DO
  DO <== "WSS: Yjs Sync + WebRTC Signaling" ==> NetB
  NetA -. "P2P WebRTC DataChannel (Clock PLL, 60Hz Knob Deltas, 30Hz 6DoF IK)" .- NetB
```

---

## 3. Monorepo Package & File Layout to Create

```text
packages/net-sync/
├── package.json                      # deps: yjs, y-protocols, lib0
├── tsconfig.json
├── src/
│   ├── index.ts                      # Public exports: MultiplayerSession, ShareClient, OneEuroFilter3D
│   ├── yjsSceneBinding.ts            # Bidirectional MxrScene <-> Y.Doc mapper & loop-safe observer
│   ├── wireProtocol.ts               # Binary DataChannel/WS fast-lane encoder & decoder (DataView)
│   ├── clockPll.ts                   # Cristian RTT offset estimator + AudioWorklet BPM slew PLL
│   ├── oneEuroFilter.ts              # 1-Euro filter for 3D position + hemisphere-safe quaternion slerp
│   ├── remoteAvatar3D.ts             # Kit-compliant Three.js remote visor + L/R controller/hand pointers & ghost cable
│   ├── shareClient.ts                # #mxr= deflate URL codec + R2 upload/download client
│   └── multiplayerSession.ts         # WebSocket + RTCPeerConnection mesh (up to 8 peers/room) + WS fallback
└── test/
    └── netSync.test.ts               # Yjs convergence, single-input cable conflict, wire codec, PLL & 1-Euro tests

apps/edge-sync/
├── package.json
├── tsconfig.json
├── wrangler.jsonc                    # Durable Objects (RoomCoordinatorDO w/ SQLite) + R2 binding (MXR_BUCKET)
└── src/
    ├── index.ts                      # Hono/itty-free pure Fetch router + CORS + rate-limit headers
    ├── roomCoordinatorDO.ts          # WebSocket Hibernation DO: Yjs state persistence + WebRTC signaling + relay
    └── sceneStorage.ts               # POST /api/scenes, GET /api/scenes/:id (SHA-256 content-addressed R2)
```

---

## 4. Yjs CRDT Document Schema (`yjsSceneBinding.ts`)

Each multiplayer room maintains a single `Y.Doc`:

| Root Key | Yjs Type | Value Schema & Conflict Semantics |
| :--- | :--- | :--- |
| `meta` | `Y.Map<unknown>` | `{ schemaVersion, title, bpm, prngSeed, xrScale, stageSkinId, masterOutputNodeId, masterPortL, masterPortR, clockEpochMs }` |
| `racks` | `Y.Map<Y.Map>` | Key = `rack.id` → `{ title, hpWidth, position: [x,y,z], rotation: [rx,ry,rz] }` |
| `modules` | `Y.Map<Y.Map>` | Key = `mod.id` → `{ typeId, title, panelFinish, accentColor, rackId, slotX, position, rotation, seqSerialNextId, seqParallelSyncId }` |
| `params` | `Y.Map<number>` | Key = `"${nodeId}.${paramId}"` → normalized `[0..1]`. Committed on gesture release or discrete button/reset click. |
| `controlColors` | `Y.Map<string>` | Key = `"${nodeId}.${paramId}"` → `"#RRGGBB"` |
| `seqCells` | `Y.Map<number>` | Key = `"${nodeId}:${row}:${step}"` → `0 \| 1 \| 2` (per-step granularity so two performers can program different steps on the same `MatrixSeq16x4` simultaneously without overwriting rows!). |
| `cables` | `Y.Map<MxrCable>` | **Key = `"${toNode}.${toPort}"`** → `{ id, fromNode, fromPort, toNode, toPort, polyChannels, color }`. Guarantees <= 1 cable per input port under concurrent edits. |
| `snapshots` | `Y.Array<Y.Map>` | Fixed 8-slot `Y.Map<number>` corner snapshots. |
| `faustSources` | `Y.Map<string>` | Key = `typeId` → `dspCode` (auto-compiled via `faustCompiler` when a peer drops a live FAUST module onto the rack). |

### Loop-Prevention Invariant
- Local mutations executed by `ModularXRStage` run inside `doc.transact(() => { ... }, LOCAL_ORIGIN)`.
- `doc.on('update', (_u, origin) => { if (origin === LOCAL_ORIGIN) return; applyRemoteDeltaToStageAndAudio(); })` ensures local UI actions never echo back into `ModularXRStage` or `UndoRedoManager`.

---

## 5. Fast-Lane Binary Wire Protocol (`wireProtocol.ts`)

Sent over WebRTC DataChannel `label: "mxr-fast"` (`ordered: false, maxRetransmits: 0`) — or prefixed with `0x20` over the Durable Object WebSocket when P2P UDP is blocked. Little-endian `DataView`:

### 5.1 Packet Header (4 Bytes)
| Offset | Type | Field | Description |
| :---: | :---: | :--- | :--- |
| `0` | `u8` | `opcode` | `0x01` `CLOCK_PING`, `0x02` `CLOCK_PONG`, `0x03` `LIVE_PARAM`, `0x04` `AVATAR_POSE`, `0x05` `GHOST_CABLE` |
| `1` | `u8` | `peerSlot` | `0 .. 7` assigned by `RoomCoordinatorDO` on join |
| `2` | `u16` | `seq` | Wrapping packet sequence number (drop if `seq` older than latest per `(peerSlot, opcode)`) |

### 5.2 Payload Layouts
1. **`0x01 CLOCK_PING` (12B total)**: `f64 tClientSendMs` (`performance.timeOrigin + performance.now()`).
2. **`0x02 CLOCK_PONG` (28B total)**: `f64 tClientSendMs`, `f64 tServerRecvMs`, `f64 roomBeatZeroEpochMs`.
3. **`0x03 LIVE_PARAM` (16B total — 60Hz during active drag only)**:
   - `u32 nodeIdFnv1a` (32-bit FNV-1a hash of `nodeId` mapped via O(1) lookup table)
   - `u16 paramIndex`
   - `u16 flags` (`bit0 = isDragging`, `bit1 = morph3D`)
   - `f32 valueNorm` (immediately pushed to `CommandRingWriter.pushSetParam` + updates 3D dial/fader visual without touching Yjs!)
4. **`0x04 AVATAR_POSE` (52B total — 30Hz)**:
   - `u32 colorRgb24` (performer swatch accent)
   - `Head`, `LeftHand`, `RightHand` × 14 bytes each:
     - `f16 px, f16 py, f16 pz` (half-float meters in `[-16m .. +16m]`, 0.5mm precision near origin)
     - `i16 qx, i16 qy, i16 qz, i16 qw` (snorm16 unit quaternion)
   - `u16 handFlags` (`bit0 = leftPinch/Grip`, `bit1 = rightTrigger`, `bit2 = xrPresenting`)
5. **`0x05 GHOST_CABLE` (32B total — 30Hz while patching)**:
   - `u32 anchorJackFnv1a`, `f32 endX`, `f32 endY`, `f32 endZ`, `f32 normX`, `f32 normY`, `f32 normZ`, `u32 colorRgb24` (renders remote collaborator's live patching cord in mid-air!).

---

## 6. Master Clock PLL & 1-Euro IK Smoothing

### 6.1 AudioWorklet Phase-Locked Loop (`clockPll.ts`)
1. Every 2.0s, each peer exchanges `CLOCK_PING`/`CLOCK_PONG` and keeps the **lowest-RTT sample** from a sliding window of 8 samples:
   $$\theta = t_{\text{server}} - \left(t_{\text{send}} + \frac{\text{RTT}}{2}\right)$$
2. Given authoritative `bpm_0` and `roomBeatZeroEpochMs` ($E_0$) in `Y.Map('meta')`, target beat phase at current audio output timestamp $t_{\text{audio}}$ is:
   $$\phi_{\text{target}} = \frac{(t_{\text{audio}} + \theta - E_0)}{60000} \cdot \text{bpm}_0$$
3. Compare against local `TelemetryFrame.stepIndex` + fractional phase $\phi_{\text{local}}$:
   - If $|\Delta \phi| > 0.25$ beats (initial join or unpause): hard-align `reset_in` on next 16th-note boundary.
   - If $0.002 < |\Delta \phi| \le 0.25$ beats: apply smooth PI tempo trim $\text{bpm}_{\text{trim}} = \text{clamp}(\text{bpm}_0 \cdot (1 + 0.08 \Delta\phi), 0.9985 \cdot \text{bpm}_0, 1.0015 \cdot \text{bpm}_0)$ via `CommandRingWriter.pushSetBpm(bpmTrim)`.
   - Once $|\Delta \phi| \le 0.002$ beats (`~1ms` at 120 BPM): lock `pushSetBpm(bpm_0)`.

### 6.2 1-Euro Filter for Remote 6DoF Hands/Head (`oneEuroFilter.ts`)
- Tuned parameters: `minCutoff = 1.2 Hz`, `beta = 0.045`, `dCutoff = 1.0 Hz`.
- Quaternions enforce shortest-arc sign alignment (`if (qPrev.dot(qRaw) < 0) qRaw.negate()`) before component-wise 1-Euro filtering + renormalization, eliminating jitter when hands rest on knobs while preserving zero-lag motion during fast drumming on `SpatialPercPads`.
- **Zero-Primitive Avatar Rule**: Remote avatars reuse kit `.glb` parts (`11_spatial_gyro_gimbal.glb` `inner_ring` + `ferro_core` for head visor, `10_plug_dome_boot.glb` `neon_barrel` for L/R ray wands) — zero forbidden Three.js primitives.

---

## 7. Edge HTTP & WebSocket API (`apps/edge-sync`)

| Method & Path | Purpose | Request / Response |
| :--- | :--- | :--- |
| `POST /api/scenes` | Upload `.mxr` JSON (up to 512 KB) to R2 | Header `X-Turnstile-Token` and body `MxrScene` JSON → `201 { id: "<10-char base62 of sha256>", url: "https://.../ModularXR/#s=<id>" }` |
| `GET /api/scenes/:id` | Fetch immutable shared `.mxr` scene | `200 application/vnd.modularxr.scene+json` (`Cache-Control: public, max-age=31536000, immutable`) |
| `POST /api/rooms` (planned) | Create / allocate live jam room | Optional seed `MxrScene` → `201 { roomId: "ABCD-1234", wsUrl: "wss://.../api/rooms/ABCD-1234/ws" }` |
| `GET /api/rooms/:roomId/ws` (planned) | Upgrade to `RoomCoordinatorDO` WebSocket | Multiplexes `0x00` Yjs sync (`y-protocols/sync`), `0x01` Yjs awareness, `0x10` WebRTC SDP/ICE JSON, `0x20` binary fast-lane fallback. |

### Turnstile for Short-Link Uploads

- Load the Managed widget only when a `#s=` upload is needed. Set `appearance: 'interaction-only'` so the widget appears when Cloudflare requires a checkbox. Creating `#mxr=` links and opening either type of share link require no challenge.
- Use the `share_scene` action and submit a fresh token with each upload attempt. The Worker verifies the token through Siteverify, checks the action and expected web hostname, and rejects the upload before any R2 call if verification fails or the secret is missing. Allow `X-Turnstile-Token` in CORS preflight for the web app origin.
- Use Cloudflare's [Turnstile test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/) locally. Before enabling public uploads, verify the widget on the GitHub Pages build with cross-origin isolation active.

### Scene Storage Limits

Keep the Standard R2 bucket private and dedicate it to this Worker. The Wrangler configuration bounds Worker traffic to 5 GB of reserved scene bytes, 1 million R2 reads per UTC calendar month, and 100,000 writes per UTC calendar month. It also rate-limits uploads and downloads per IP. These limits cover this Worker's R2 calls. Cloudflare Billing measures usage for the whole account.

`SceneStorage` reserves capacity and charges operations in SQLite before calling R2. A confirmed duplicate reuses its short ID. An interrupted write keeps its reservation, and retrying the same body reuses it and attempts a conditional put. Keep the bucket and Durable Object index together when migrating data.

### Local Deployment Settings

Copy the templates from the repository root and fill in the local values.

```sh
cp -n .env.cloudflare.example .env.cloudflare.local
cp -n apps/web/.env.example apps/web/.env.local
```

- `.env.cloudflare.local` holds `CLOUDFLARE_ACCOUNT_ID` and, for token-based deployment, `CLOUDFLARE_API_TOKEN`. Leave the token commented out when using an existing `wrangler login` session. Before running Wrangler in the deployment shell, export the file with `set -a`, `. ./.env.cloudflare.local`, and `set +a`.
- `apps/web/.env.local` holds `VITE_EDGE_SYNC_URL`. The production Worker origin is `https://modularxr-edge-sync.appsoul.workers.dev`. The production GitHub Pages build uses that origin by default. Set the public Vite variable to override it for other deployments.
- In the Cloudflare dashboard, create a Turnstile widget in Managed mode and allow the web hostname `acidsound.github.io`. The GitHub Pages build includes the public production site key. Set `VITE_TURNSTILE_SITE_KEY` to override it. Store its secret key as `TURNSTILE_SECRET_KEY` in the Worker with `wrangler secret put TURNSTILE_SECRET_KEY` after the Worker exists.
- The Worker accesses R2 through the `MXR_BUCKET` binding in its Wrangler configuration. Set `bucket_name` there if the bucket differs from `modularxr-scenes`. The binding uses no separate R2 access keys.

---

## 8. Step-by-Step Implementation & Verification Plan

1. **Scaffold `packages/net-sync`**: Implement `wireProtocol.ts`, `yjsSceneBinding.ts`, `clockPll.ts`, `oneEuroFilter.ts`, `shareClient.ts`, and `remoteAvatar3D.ts`.
2. **Unit Tests (`packages/net-sync/test/netSync.test.ts`)**:
   - Simulate 2 `Y.Doc` peers concurrently patching different cables into the same `(toNode, toPort)` → assert deterministic single-cable convergence and `validateMxrScene() === true`.
   - Round-trip encode/decode all 5 binary opcodes (`CLOCK_PING/PONG`, `LIVE_PARAM`, `AVATAR_POSE`, `GHOST_CABLE`).
   - Verify `clockPll` converges phase error `< 0.002` beats within 120 simulated frames without exceeding `±0.15%` BPM slew.
   - Verify `#mxr=` Deflate + Base64URL round-trips `createDefaultStudioStageScene()`.
3. **Extend `apps/edge-sync` for live rooms**: Implement `RoomCoordinatorDO` (SQLite persistence of merged `Y.encodeStateAsUpdate(doc)` every 5s / on last peer disconnect).
4. **Extend `SHARE STAGE` for room codes**: Add join and host actions, including `VirtualKeyboard3D` in VR. The desktop and mobile menu already supports copying scene links.
