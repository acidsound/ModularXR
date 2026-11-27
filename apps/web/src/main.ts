import {
  FaustModuleCompiler,
  ModularAudioHost,
  createEmptyTelemetryFrame
} from '@modularxr/audio-host';
import type { MxPluginManifest } from '@modularxr/plugin-sdk';
import {
  MODULE_CATALOG,
  STUDIO_PALETTE_5,
  createDefaultStudioStageScene,
  createDefaultWave1Scene,
  createEmptyStageScene,
  validateMxrScene,
  type MxrModuleNode,
  type MxrScene
} from '@modularxr/scene-schema';
import {
  ModularXRStage,
  findNextOpenSlotOnRack,
  solveMagneticModulePlacement,
  type CameraPresetId,
  type SavedSceneSlotSummary
} from '@modularxr/xr-engine';

const BASE = import.meta.env.BASE_URL;
const WORKLET_URL = `${BASE}audio-worklet/workletProcessor.js`;
const WASM_URL = `${BASE}audio-worklet/dsp-core.wasm`;

const canvas = document.getElementById('xr-stage-canvas') as HTMLCanvasElement;
const audioBtn = document.getElementById('audio-btn') as HTMLButtonElement;
const xrBtn = document.getElementById('xr-btn') as HTMLButtonElement;
const undoBtn = document.getElementById('undo-btn') as HTMLButtonElement;
const redoBtn = document.getElementById('redo-btn') as HTMLButtonElement;
const menuBtn = document.getElementById('menu-btn') as HTMLButtonElement;
const panicBtn = document.getElementById('panic-btn') as HTMLButtonElement;
const sabBadge = document.getElementById('sab-badge') as HTMLElement;
const sccBadge = document.getElementById('scc-badge') as HTMLElement;
const paletteBtn = document.getElementById('palette-btn') as HTMLButtonElement;
const cablesBtn = document.getElementById('cables-btn') as HTMLButtonElement;
const addRackBtn = document.getElementById('add-rack-btn') as HTMLButtonElement;
const grabBtn = document.getElementById('grab-btn') as HTMLButtonElement;
const lockBtn = document.getElementById('lock-btn') as HTMLButtonElement;
const feedbackBtn = document.getElementById('feedback-btn') as HTMLButtonElement;
const paintBtn = document.getElementById('paint-btn') as HTMLButtonElement;
const paletteBar = document.getElementById('palette-bar') as HTMLElement;
const statusReadout = document.getElementById('status-readout') as HTMLElement;
const stepReadout = document.getElementById('step-readout') as HTMLElement;
const rmsReadout = document.getElementById('rms-readout') as HTMLElement;
const vuLEl = document.getElementById('vu-l') as HTMLElement;
const vuREl = document.getElementById('vu-r') as HTMLElement;

const rackBtn = document.getElementById('rack-btn') as HTMLButtonElement;
const catalogDrawer = document.getElementById('catalog-drawer') as HTMLElement;
const catalogClose = document.getElementById('catalog-close') as HTMLButtonElement;
const catalogList = document.getElementById('catalog-list') as HTMLElement;

const sdkBtn = document.getElementById('sdk-btn') as HTMLButtonElement;
const sdkDrawer = document.getElementById('sdk-drawer') as HTMLElement;
const sdkClose = document.getElementById('sdk-close') as HTMLButtonElement;
const loadWavefolderBtn = document.getElementById('load-wavefolder-btn') as HTMLButtonElement;
const compileFaustBtn = document.getElementById('compile-faust-btn') as HTMLButtonElement;
const faustCodeEl = document.getElementById('faust-code') as HTMLTextAreaElement;
const sdkLogEl = document.getElementById('sdk-log') as HTMLElement;

const mxrBtn = document.getElementById('mxr-btn') as HTMLButtonElement;
const mxrDrawer = document.getElementById('mxr-drawer') as HTMLElement;
const mxrClose = document.getElementById('mxr-close') as HTMLButtonElement;
const mxrExportBtn = document.getElementById('mxr-export-btn') as HTMLButtonElement;
const mxrApplyBtn = document.getElementById('mxr-apply-btn') as HTMLButtonElement;
const mxrTextarea = document.getElementById('mxr-textarea') as HTMLTextAreaElement;

const ascendBtn = document.getElementById('ascend-btn') as HTMLButtonElement;
const descendBtn = document.getElementById('descend-btn') as HTMLButtonElement;

const host = new ModularAudioHost();
let scene: MxrScene = createDefaultStudioStageScene();
let feedbackOn = false;

const faustCompiler = new FaustModuleCompiler({
  jsFile: `${BASE}faustwasm/libfaust-wasm.js`,
  dataFile: `${BASE}faustwasm/libfaust-wasm.data`,
  wasmFile: `${BASE}faustwasm/libfaust-wasm.wasm`
});

const SAVED_SCENES_KEY = 'modularxr.savedScenes.v1';

interface StoredSceneEntry {
  id: string;
  label: string;
  scene: MxrScene;
}

function readSavedScenes(): StoredSceneEntry[] {
  try {
    const raw = localStorage.getItem(SAVED_SCENES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as StoredSceneEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeSavedScene(sc: MxrScene): string {
  const list = readSavedScenes();
  const stamp = new Date().toTimeString().slice(0, 5);
  const id = `saved_${Date.now().toString(36)}`;
  const label = `${(sc.title || 'PATCH').slice(0, 14).toUpperCase()} (${stamp})`;
  const next = [{ id, label, scene: JSON.parse(JSON.stringify(sc)) as MxrScene }, ...list].slice(0, 4);
  localStorage.setItem(SAVED_SCENES_KEY, JSON.stringify(next));
  return `SAVED "${label}"`;
}

const stage = new ModularXRStage(canvas, {
  onParamChange: (nodeId, paramId, normalized) => {
    host.setParam(nodeId, paramId, normalized);
  },
  onSeqStepChange: (nodeId, row, step, state) => {
    host.setSeqStep(nodeId, row, step, state);
  },
  onSeqLinkChange: (fromNode, toNode, mode) => {
    host.setSeqLink(fromNode, toNode, mode);
  },
  onModuleSpawned: (nodeId, typeId) => {
    host.addNode(scene, nodeId, typeId);
  },
  onModuleRemoved: (nodeId) => {
    host.removeNode(scene, nodeId);
  },
  onSceneRestored: (restoredScene) => {
    scene = restoredScene;
    host.loadScene(scene);
  },
  onRequestSaveScene: (sc) => writeSavedScene(sc),
  onRequestListScenes: (): SavedSceneSlotSummary[] => [
    ...readSavedScenes().map((s) => ({ id: s.id, label: s.label })),
    { id: 'preset_groove', label: 'PRESET: STANDING GROOVE' },
    { id: 'preset_wave1', label: 'PRESET: WAVE 1 MONO' },
    { id: 'preset_empty', label: 'PRESET: EMPTY STAGE' }
  ],
  onRequestLoadScene: (slotId): MxrScene | null => {
    if (slotId === 'preset_groove') return createDefaultStudioStageScene();
    if (slotId === 'preset_wave1') return createDefaultWave1Scene();
    if (slotId === 'preset_empty') return createEmptyStageScene();
    return readSavedScenes().find((s) => s.id === slotId)?.scene ?? null;
  },
  onRequestToggleAudio: async () => {
    if (host.running) {
      await host.stop();
      audioBtn.textContent = '▶ PLAY GROOVE';
      stage.clearTelemetry();
      rmsReadout.textContent = '-INF DB';
      for (let i = 0; i < 12; i++) {
        vuLCells[i]!.classList.remove('on');
        vuRCells[i]!.classList.remove('on');
      }
      return false;
    }
    await host.start(scene, { workletUrl: WORKLET_URL, wasmUrl: WASM_URL });
    audioBtn.textContent = '■ STOP GROOVE';
    return true;
  },
  onRequestPanic: (sc) => {
    host.panic(sc);
  },
  onHistoryChange: (canUndo, canRedo) => {
    undoBtn.disabled = !canUndo;
    redoBtn.disabled = !canRedo;
  },
  onSpatialPoseFrame: (lPos, lFwd, lUp, spkL, spkR) => {
    host.updateSpatialSpeakerPose(lPos, lFwd, lUp, spkL, spkR);
  },
  onCableConnect: (cable) => {
    host.connectCable(
      cable.id,
      cable.fromNode,
      cable.fromPort,
      cable.toNode,
      cable.toPort,
      cable.polyChannels
    );
  },
  onCableDisconnect: (cableId) => {
    host.disconnectCable(cableId);
  },
  onCableVisibilityChange: (mode) => {
    cablesBtn.textContent =
      mode === 'solid'
        ? 'CABLES: SOLID (H)'
        : mode === 'ghost'
          ? 'CABLES: GHOST (H)'
          : 'CABLES: PLUGS (H)';
    cablesBtn.classList.toggle('btn-primary', mode !== 'solid');
  },
  onMorph3D: (x, y, z) => {
    host.morph3D(x, y, z);
  },
  onStatusReadout: (text) => {
    statusReadout.textContent = text;
  }
});

if (host.isCrossOriginIsolated && host.hasSharedArrayBuffer) {
  sabBadge.textContent = 'COOP/COEP SAB READY';
  sabBadge.classList.add('badge-ok');
}

host.onTopologyChange = (sccs) => {
  sccBadge.textContent = sccs > 0 ? `1-SAMPLE SCC (${sccs})` : 'DAG 32-SMP';
  sccBadge.classList.toggle('badge-ok', sccs > 0);
};

function makeVuCells(el: HTMLElement): HTMLElement[] {
  el.innerHTML = '';
  const arr: HTMLElement[] = [];
  for (let i = 0; i < 12; i++) {
    const cell = document.createElement('div');
    cell.className = `vu-cell ${i < 7 ? 'green' : i < 10 ? 'amber' : 'coral'}`;
    el.appendChild(cell);
    arr.push(cell);
  }
  return arr;
}
const vuLCells = makeVuCells(vuLEl);
const vuRCells = makeVuCells(vuREl);

function spawnAndDockModule(mod: MxrModuleNode): void {
  let seqLink: { fromNode: string; toNode: string; mode: 0 | 1 | 2 } | undefined;
  const activeRack = stage.getActiveTargetRack();
  stage.history.recordMutation(scene, `ADD ${mod.typeId}`, () => {
    const focusedSlot = activeRack ? findNextOpenSlotOnRack(scene, activeRack, mod) : null;
    const snap = focusedSlot ?? solveMagneticModulePlacement(scene, mod, mod.position, mod.rotation ?? [0, 0, 0]);
    mod.rackId = snap.rackId;
    mod.slotX = snap.slotX;
    mod.position = snap.worldPosition;
    mod.rotation = snap.worldRotation;
    scene.modules.push(mod);
    if (snap.seqLink) {
      seqLink = snap.seqLink;
      if (snap.seqLink.mode === 1) {
        const fromMod = scene.modules.find((m) => m.id === snap.seqLink!.fromNode);
        if (fromMod) fromMod.seqSerialNextId = snap.seqLink.toNode;
      } else if (snap.seqLink.mode === 2) {
        mod.seqParallelSyncId = snap.seqLink.fromNode;
      }
    }
  });
  undoBtn.disabled = !stage.history.canUndo;
  redoBtn.disabled = !stage.history.canRedo;
  if (seqLink) {
    host.setSeqLink(seqLink.fromNode, seqLink.toNode, seqLink.mode);
  }
  stage.loadScene(scene, false);
  host.addNode(scene, mod.id, mod.typeId);
  if (activeRack && mod.rackId === activeRack.id) {
    statusReadout.textContent = `ADDED ${mod.typeId} TO ${activeRack.title}`;
  }
}

function renderPalette(): void {
  paletteBar.innerHTML = '';
  for (const sw of STUDIO_PALETTE_5) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'swatch' + (sw.hex === stage.activeSwatchHex ? ' active' : '');
    btn.style.backgroundColor = sw.hex;
    btn.style.color = sw.hex;
    btn.title = sw.label;
    btn.addEventListener('click', () => {
      stage.activeSwatchHex = sw.hex;
      document.documentElement.style.setProperty('--accent', sw.hex);
      renderPalette();
    });
    paletteBar.appendChild(btn);
  }
}

function renderCatalog(): void {
  catalogList.innerHTML = '';
  for (const desc of MODULE_CATALOG) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cat-item';
    btn.title = desc.description;
    btn.innerHTML = `<strong>${desc.title}</strong><span class="cat-meta">${desc.category.toUpperCase()} · ${desc.hp}HP</span>`;
    btn.addEventListener('click', () => {
      const id = `${desc.typeId.slice(0, 4).toLowerCase()}_${Date.now().toString(36).slice(-3)}`;
      const params: Record<string, number> = {};
      for (const p of desc.params) params[p.id] = p.defaultNorm;
      spawnAndDockModule({
        id,
        typeId: desc.typeId,
        panelFinish: desc.panelFinish,
        accentColor: stage.activeSwatchHex,
        rackId: null,
        position: [0.0, 1.30, -0.25],
        params
      });
      statusReadout.textContent = `ADDED ${desc.title} (${id})`;
    });
    catalogList.appendChild(btn);
  }
}

audioBtn.addEventListener('click', async () => {
  try {
    if (host.running) {
      await host.stop();
      audioBtn.textContent = '▶ PLAY GROOVE';
      stage.setAudioPlayingState(false);
      stage.clearTelemetry();
      rmsReadout.textContent = '-INF DB';
      for (let i = 0; i < 12; i++) {
        vuLCells[i]!.classList.remove('on');
        vuRCells[i]!.classList.remove('on');
      }
    } else {
      await host.start(scene, { workletUrl: WORKLET_URL, wasmUrl: WASM_URL });
      audioBtn.textContent = '■ STOP GROOVE';
      stage.setAudioPlayingState(true);
    }
  } catch (err) {
    statusReadout.textContent = `AUDIO ERROR: ${err instanceof Error ? err.message : String(err)}`;
  }
});

xrBtn.addEventListener('click', async () => {
  const mode = stage.getXrMode().toUpperCase();
  const ok = await stage.enterWebXR();
  statusReadout.textContent = ok
    ? `WEBXR ${mode} SESSION ACTIVE`
    : `WEBXR ${mode} NOT DETECTED (DESKTOP 3D ACTIVE)`;
});

undoBtn.addEventListener('click', () => {
  stage.undo();
});

redoBtn.addEventListener('click', () => {
  stage.redo();
});

menuBtn.addEventListener('click', () => {
  stage.toggleContextMenu();
});

panicBtn.addEventListener('click', () => {
  stage.triggerPanic();
});

paletteBtn.addEventListener('click', () => {
  const open = stage.togglePalette();
  paletteBtn.classList.toggle('btn-primary', open);
});

cablesBtn.addEventListener('click', () => {
  stage.cycleCableVisibility();
});

addRackBtn.addEventListener('click', () => {
  stage.spawnRackInFront();
});

grabBtn.addEventListener('click', () => {
  stage.grabMode = !stage.grabMode;
  grabBtn.textContent = `MOVE / SNAP: ${stage.grabMode ? 'ON' : 'OFF'}`;
  grabBtn.classList.toggle('btn-primary', stage.grabMode);
});

lockBtn.addEventListener('click', () => {
  stage.performLock = !stage.performLock;
  lockBtn.textContent = `PERFORM LOCK: ${stage.performLock ? 'ON' : 'OFF'}`;
  lockBtn.classList.toggle('btn-primary', stage.performLock);
});

paintBtn.addEventListener('click', () => {
  stage.paintMode = !stage.paintMode;
  paintBtn.classList.toggle('btn-primary', stage.paintMode);
});

feedbackBtn.addEventListener('click', () => {
  feedbackOn = !feedbackOn;
  stage.history.recordMutation(scene, 'TOGGLE 1-SAMPLE FM', () => {
    if (feedbackOn) {
      scene.cables = scene.cables.filter((c) => !(c.toNode === 'vco_1' && c.toPort === 'fm_in'));
      scene.cables.push({
        id: 'c_fb_vcf_vco',
        fromNode: 'vcf_1',
        fromPort: 'out',
        toNode: 'vco_1',
        toPort: 'fm_in',
        polyChannels: 1,
        color: STUDIO_PALETTE_5[1].hex
      });
    } else {
      scene.cables = scene.cables.filter((c) => c.id !== 'c_fb_vcf_vco');
    }
  });
  undoBtn.disabled = !stage.history.canUndo;
  redoBtn.disabled = !stage.history.canRedo;
  stage.loadScene(scene, false);
  if (feedbackOn) {
    host.connectCable('c_fb_vcf_vco', 'vcf_1', 'out', 'vco_1', 'fm_in', 1);
  } else {
    host.disconnectCable('c_fb_vcf_vco');
  }
  feedbackBtn.textContent = `1-SAMPLE FM: ${feedbackOn ? 'ON' : 'OFF'}`;
  feedbackBtn.classList.toggle('btn-primary', feedbackOn);
});

document.querySelectorAll<HTMLButtonElement>('.cam-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    stage.setCameraPreset((btn.dataset.cam ?? 'stage') as CameraPresetId);
  });
});

ascendBtn.addEventListener('pointerdown', () => stage.setAscendThrust(1));
ascendBtn.addEventListener('pointerup', () => stage.setAscendThrust(0));
ascendBtn.addEventListener('pointerleave', () => stage.setAscendThrust(0));
descendBtn.addEventListener('pointerdown', () => stage.setAscendThrust(-1));
descendBtn.addEventListener('pointerup', () => stage.setAscendThrust(0));
descendBtn.addEventListener('pointerleave', () => stage.setAscendThrust(0));

function closeDrawers(except?: HTMLElement): void {
  for (const el of [catalogDrawer, sdkDrawer, mxrDrawer]) {
    if (el !== except) el.classList.add('hidden');
  }
}

rackBtn.addEventListener('click', () => {
  closeDrawers(catalogDrawer);
  catalogDrawer.classList.toggle('hidden');
});
catalogClose.addEventListener('click', () => catalogDrawer.classList.add('hidden'));

sdkBtn.addEventListener('click', () => {
  closeDrawers(sdkDrawer);
  sdkDrawer.classList.toggle('hidden');
});
sdkClose.addEventListener('click', () => sdkDrawer.classList.add('hidden'));

mxrBtn.addEventListener('click', async () => {
  closeDrawers(mxrDrawer);
  mxrDrawer.classList.toggle('hidden');
  if (!mxrDrawer.classList.contains('hidden')) {
    mxrTextarea.value = host.running
      ? (await host.exportMxrJson()) || JSON.stringify(scene, null, 2)
      : JSON.stringify(scene, null, 2);
  }
});
mxrClose.addEventListener('click', () => mxrDrawer.classList.add('hidden'));

mxrExportBtn.addEventListener('click', async () => {
  mxrTextarea.value = host.running
    ? (await host.exportMxrJson()) || JSON.stringify(scene, null, 2)
    : JSON.stringify(scene, null, 2);
});

mxrApplyBtn.addEventListener('click', () => {
  const parsed = JSON.parse(mxrTextarea.value) as MxrScene;
  const check = validateMxrScene(parsed);
  if (!check.valid) {
    alert(check.errors.join('\n'));
    return;
  }
  scene = parsed;
  stage.loadScene(scene, true);
  host.loadScene(scene);
});

loadWavefolderBtn.addEventListener('click', async () => {
  const [mRes, wRes] = await Promise.all([
    fetch(`${BASE}plugins/wavefolder/manifest.json`),
    fetch(`${BASE}plugins/wavefolder/wavefolder.wasm`)
  ]);
  const manifest = (await mRes.json()) as MxPluginManifest;
  const wasmBytes = await wRes.arrayBuffer();
  host.registerStandaloneWasmPlugin(manifest, wasmBytes);
  stage.registerCustomManifest(manifest);

  const id = `wf_${Date.now().toString(36).slice(-3)}`;
  const params: Record<string, number> = {};
  for (const p of manifest.params) params[p.id] = p.defaultValue;
  spawnAndDockModule({
    id,
    typeId: manifest.moduleTypeId,
    panelFinish: 'satin_silver',
    accentColor: STUDIO_PALETTE_5[2].hex,
    rackId: null,
    position: [0.0, 1.30, -0.25],
    params
  });
  sdkLogEl.textContent = `LOADED ${manifest.moduleTypeId} -> ${id}`;
});

compileFaustBtn.addEventListener('click', async () => {
  try {
    sdkLogEl.textContent = 'COMPILING FAUST DSP...';
    const typeId = `Faust_${Date.now().toString(36).slice(-3)}`;
    const compiled = await faustCompiler.compile(faustCodeEl.value, typeId, 14);
    host.registerFaustModule(compiled);
    stage.registerCustomManifest(compiled.manifest);

    const id = `${typeId.toLowerCase()}`;
    const params: Record<string, number> = {};
    for (const p of compiled.manifest.params) params[p.id] = p.defaultValue;
    spawnAndDockModule({
      id,
      typeId: compiled.manifest.moduleTypeId,
      panelFinish: 'matte_black',
      accentColor: STUDIO_PALETTE_5[3].hex,
      rackId: null,
      position: [0.0, 1.30, -0.25],
      params
    });
    sdkLogEl.textContent = `COMPILED ${compiled.manifest.panelTitle} (${compiled.manifest.params.length} PARAMS)`;
  } catch (err) {
    sdkLogEl.textContent = `ERROR: ${err instanceof Error ? err.message : String(err)}`;
  }
});

const telemetryFrame = createEmptyTelemetryFrame();
function updateTelemetryHud(): void {
  if (host.running && host.readTelemetry(telemetryFrame)) {
    const db =
      telemetryFrame.rmsL > 1e-4 ? 20 * Math.log10(telemetryFrame.rmsL) : -72;
    rmsReadout.textContent = `${db.toFixed(1)} DB`;
    stepReadout.textContent = `STEP ${String(telemetryFrame.stepIndex + 1).padStart(2, '0')}`;

    const litL = Math.min(12, Math.floor(telemetryFrame.rmsL * 14));
    const litR = Math.min(12, Math.floor(telemetryFrame.rmsR * 14));
    for (let i = 0; i < 12; i++) {
      vuLCells[i]!.classList.toggle('on', i < litL);
      vuRCells[i]!.classList.toggle('on', i < litR);
    }

    stage.pushTelemetry(
      telemetryFrame.rmsL,
      telemetryFrame.rmsR,
      telemetryFrame.peakL,
      telemetryFrame.peakR,
      telemetryFrame.portVoltages
    );
  }
  requestAnimationFrame(updateTelemetryHud);
}

renderPalette();
renderCatalog();
void (async () => {
  await stage.init(`${BASE}assets/kit`);
  stage.loadScene(scene, true);
  requestAnimationFrame(updateTelemetryHud);
})();
