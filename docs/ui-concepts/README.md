# ModularXR UI & Visual Art Direction Lookbook (Phase 0)

Phase 0 concept renders establishing the **Solid Industrial Stainless & Gunmetal + Bold HDR Neon** visual language (zero wood, zero vintage trim) before Three.js shader and asset implementation begins.

---

## 1. Material, Neon & Cable Shader Grammar

| Element | Specification | Role |
| :--- | :--- | :--- |
| **Silver Module Faceplate** | `#CFD6E0` Bright Satin-Silver Anodized Aluminum (`Metalness 0.90`, `Roughness 0.26`), dark laser-etched MSDF text | Clean, high-legibility machined metal faceplate matching classic Eurorack rigs |
| **Black Module Faceplate** | `#15181F` Matte Anodized Steel (`Metalness 0.72`, `Roughness 0.44`), crisp white MSDF text | Recessed display/meter sub-bezels and alternating panel contrast inside 7U/6U boats |
| **Case Chassis & Hardware** | `#14171D` extruded matte-black aluminum 7U hinged performance boat, stainless M3 socket screws & hex jack nuts | Zero wood or vintage accents; rugged live rig silhouette |
| **Zero-Primitive `.glb` Kitbash & Studio IBL** | `tools/asset-forge/` 12-part CAD `.glb` kit (45° chamfered panels, 10-flute scalloped dials, concave finger-saddle T-bar faders, stepped threaded hex jacks) + `PMREMGenerator` Studio Softbox HDRI | Raw `BoxGeometry`/`CylinderGeometry` assembly strictly forbidden |
| **Mechanical Linkage & Cutouts** | Pierced fader through-slots (`12–14mm` deep sub-chassis cavity, side-wall LED rails), visible steel fader tang (`축`) + `4–5mm` under-cap gap, `2mm` pot-shaft dial clearance, `10mm` hollow jack bores | Guarantees authentic stereoscopic XR depth instead of flat painted slider tracks |
| **State-Cycling LED Buttons & VU Meter** | Recessed chamfered frosted silicone LED chiclets (`2.5mm` spring travel, discrete state cycling) + recessed 12-segment stereo `L/R` LED ladder VU meter (`Emerald → Amber → Coral` + Peak Hold) | Tactile multi-mode switching and live audio telemetry without HUD clutter |
| **Spatial Instruments (`Kinetic + Ferrofluid`)** | 3-axis CNC stainless gyroscope gimbal + spiky liquid-chrome ferrofluid/plasma core (`MORPH GIMBAL`); curved CNC end-block quartz `RIBBON BRIDGE`; suspension steel `SpatialPercPads` | Replaces generic platonic-solid clichés with electro-mechanical sculptures |
| **5-Color Selectable Studio Palette** | `#00C8FF` Sky Cyan, `#FF3B5C` Signal Coral, `#FFB020` Solar Amber, `#00E676` Mint Emerald, `#5B6CFF` Cobalt Violet | Cohesive per-component color selection for knob caps/rings, faders, LED buttons, and patch cables |
| **Patch Cable (`Contained-Core 3D Tube`)** | `6.0–7.5mm` 3D swept cylindrical tube + filleted dome stainless barrels & rounded tapered strain-relief boots; $C^2$ normal-collinear exit curves; outer frosted/smoked TPU sheath (`\|r\| >= 0.66`, Fresnel rim) + inner optical core (`\|r\| < 0.64`) | Smooth kink-free connector terminations; 100% of ripple/waveform glow is strictly clamped inside the inner core with zero bleed outside the cable boundary |

---

## 1.5 XR Controller-Scale Ergonomic Dimensions

Calibrated to a ~52mm-wide 6DoF Quest 3 Touch Plus controller head so adjacent controls never trigger accidentally and two-handed tweaks never collide in mid-air:

| Control / Dimension | XR Default Spec (`1.75x` World Scale) | Notes |
| :--- | :--- | :--- |
| **XR 3U Row / 1HP** | `3U = 225mm`, `1 XR-HP = 8.9mm` | User-scalable `1.0x ~ 2.5x` via two-hand grip; wider `8HP–24HP` module bays |
| **Primary Master Dials** | `Ø 48–56mm`, height `28mm` | `CUTOFF`, `COARSE`, `MORPH`; zero micro-trimpots (`< 28mm` banned) |
| **Standard Parameter Knobs** | `Ø 34–40mm`, height `24mm` | `RES`, `FM`, `FINE`, `DRIVE`, `LEVEL` |
| **Knob Center Pitch** | `>= 62mm` (`>= 75mm` around dials) | Prevents dual-controller shell collisions during simultaneous two-hand performance |
| **Performance Faders** | `100–120mm` travel, `32 × 18 × 22mm` T-bar cap | Wide sculpted metal caps for reliable mid-air grab & sweep |
| **Patch Jacks & Snap** | `Ø 20mm` collar, `>= 36mm` pitch, `16mm` snap cone | Magnetic snap hysteresis prevents accidental neighbor unpatching |

---

## 2. Screen & View Concepts

### 2.1 Module Panel Close-up (`01-module-panel-closeup.png`)
Machined all-metal Eurorack boat with alternating brushed stainless (`VCO`, `VCA`) and matte black steel (`VCF`) faceplates, metal-skirted knurled knobs, LED-lit faders, stainless hex jacks, intense neon reflections on bare metal, and thick contained-core patch cables.

![Module Panel Close-up](./01-module-panel-closeup.png)

### 2.2 First-Person Hybrid XR Stage (`02-hybrid-xr-stage.png`)
Hinged dual-row 7U all-metal performance case in the foreground with thick contained-core waveform cords. *(Note: `02` retains the earlier placeholder orb/ribbon forms due to image-generation quota exhaustion; spatial instrument geometry is superseded by `03` below and the live 3D `GIMBAL MACRO` prototype.)*

![First-Person Hybrid XR Stage](./02-hybrid-xr-stage.png)

### 2.3 OBS Broadcast Director View (`03-obs-director-broadcast.png`)
Over-the-shoulder third-person cinema view rendered by `apps/desktop-director` featuring two angled 7U all-metal performance cases, a **3-axis CNC stainless gyroscope gimbal cradling a spiky liquid-chrome ferrofluid & neon cyan/magenta plasma core**, neon light shafts reflecting off stainless faceplates, and the minimal bottom status bar (`CAM 1/2/3`, `124.0 BPM`, `LINK`, `OSC`, `L/R` meter).

![OBS Broadcast Director View](./03-obs-director-broadcast.png)

### 2.4 Zero-Install Web Player (`04-web-player-desktop-view.png`)
Shareable URL player view dedicating ~85% of the viewport to the hinged 7U all-metal 3D patch, topped by minimal transport/XR/share actions (`PLAY`, `BPM`, `CABLE OPACITY`, `ENTER XR`, `SHARE`) and anchored by a brushed-metal 4-knob `MACRO` dock (`CUTOFF`, `FM`, `SPACE`, `MORPH`).

![Zero-Install Web Player](./04-web-player-desktop-view.png)
