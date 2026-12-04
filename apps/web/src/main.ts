import {
  FaustModuleCompiler,
  MAX_SAMPLER_PREFETCH_SAMPLES,
  MAX_SAMPLER_SLOTS,
  ModularAudioHost,
  SamplePackLoader,
  computeSlotWindow,
  createEmptyTelemetryFrame
} from '@modularxr/audio-host';
import type { MxPluginManifest } from '@modularxr/plugin-sdk';
import {
  MODULE_CATALOG,
  STUDIO_PALETTE_5,
  createDefaultStudioStageScene,
  createDefaultWave1Scene,
  createEmptyStageScene,
  getScenePresetById,
  parseSharedScene,
  validateMxrScene,
  type MxrModuleNode,
  type MxrScene
} from '@modularxr/scene-schema';
import {
  ModularXRStage,
  findNextOpenSlotOnRack,
  solveMagneticModulePlacement,
  type SavedSceneSlotSummary
} from '@modularxr/xr-engine';

import { createSceneLink, loadSceneLink } from './shareScene.js';
import { createLiveRoom, getRemoteMcpUrl, LiveRoom } from './liveRoom.js';

const BASE = import.meta.env.BASE_URL;
const WORKLET_URL = `${BASE}audio-worklet/workletProcessor.js`;
const WASM_URL = `${BASE}audio-worklet/dsp-core.wasm`;

const canvas = document.getElementById('xr-stage-canvas') as HTMLCanvasElement;
const audioBtn = document.getElementById('audio-btn') as HTMLButtonElement;
const vrBtn = document.getElementById('vr-btn') as HTMLButtonElement;
const mrBtn = document.getElementById('mr-btn') as HTMLButtonElement;
const undoBtn = document.getElementById('undo-btn') as HTMLButtonElement;
const redoBtn = document.getElementById('redo-btn') as HTMLButtonElement;
const menuBtn = document.getElementById('menu-btn') as HTMLButtonElement;
const panicBtn = document.getElementById('panic-btn') as HTMLButtonElement;
const paletteBtn = document.getElementById('palette-btn') as HTMLButtonElement;
const grabBtn = document.getElementById('grab-btn') as HTMLButtonElement;
const lockBtn = document.getElementById('lock-btn') as HTMLButtonElement;
const statusReadout = document.getElementById('status-readout') as HTMLElement;

const paletteModalBackdrop = document.getElementById('palette-modal-backdrop') as HTMLElement;
const catalogClose = document.getElementById('catalog-close') as HTMLButtonElement;
const catalogList = document.getElementById('catalog-list') as HTMLElement;

const sdkDrawer = document.getElementById('sdk-drawer') as HTMLElement;
const sdkClose = document.getElementById('sdk-close') as HTMLButtonElement;
const loadWavefolderBtn = document.getElementById('load-wavefolder-btn') as HTMLButtonElement;
const compileFaustBtn = document.getElementById('compile-faust-btn') as HTMLButtonElement;
const faustCodeEl = document.getElementById('faust-code') as HTMLTextAreaElement;
const sdkLogEl = document.getElementById('sdk-log') as HTMLElement;

const mxrDrawer = document.getElementById('mxr-drawer') as HTMLElement;
const mxrClose = document.getElementById('mxr-close') as HTMLButtonElement;
const mxrExportBtn = document.getElementById('mxr-export-btn') as HTMLButtonElement;
const mxrApplyBtn = document.getElementById('mxr-apply-btn') as HTMLButtonElement;
const mxrTextarea = document.getElementById('mxr-textarea') as HTMLTextAreaElement;

const shareDrawer = document.getElementById('share-drawer') as HTMLElement;
const shareStatus = document.getElementById('share-status') as HTMLElement;
const shareChallenge = document.getElementById('share-challenge') as HTMLElement;
const shareUrl = document.getElementById('share-url') as HTMLInputElement;
const shareCopy = document.getElementById('share-copy') as HTMLButtonElement;
const shareExport = document.getElementById('share-export') as HTMLButtonElement;
let shareRequest: AbortController | undefined;
let loadRequest: AbortController | undefined;
let shareSnapshot: MxrScene | undefined;
let room: LiveRoom | undefined;
const roomCreate = document.getElementById('room-create') as HTMLButtonElement;
const agentConnectBtn = document.getElementById('agent-connect') as HTMLButtonElement;
const roomInvite = document.getElementById('room-invite') as HTMLButtonElement;
const roomLeave = document.getElementById('room-leave') as HTMLButtonElement;
const agentPanel = document.getElementById('agent-panel') as HTMLElement;
const agentRoomBadge = document.getElementById('agent-room-badge') as HTMLElement;
const agentCopyPromptBtn = document.getElementById('agent-copy-prompt') as HTMLButtonElement;
const agentCopyMcpBtn = document.getElementById('agent-copy-mcp') as HTMLButtonElement;
const agentCopyLocalBtn = document.getElementById('agent-copy-local') as HTMLButtonElement;
const agentLockBtn = document.getElementById('agent-lock-btn') as HTMLButtonElement;
const agentUndoBtn = document.getElementById('agent-undo-btn') as HTMLButtonElement;

const strafeLeftBtn = document.getElementById('strafe-left-btn') as HTMLButtonElement;
const ascendBtn = document.getElementById('ascend-btn') as HTMLButtonElement;
const descendBtn = document.getElementById('descend-btn') as HTMLButtonElement;
const strafeRightBtn = document.getElementById('strafe-right-btn') as HTMLButtonElement;

const host = new ModularAudioHost();
const sampleLoader = new SamplePackLoader();
let auditionSeq = 0;
let scene: MxrScene = createDefaultStudioStageScene();

const faustCompiler = new FaustModuleCompiler({
  jsFile: `${BASE}faustwasm/libfaust-wasm.js`,
  dataFile: `${BASE}faustwasm/libfaust-wasm.data`,
  wasmFile: `${BASE}faustwasm/libfaust-wasm.wasm`
});

const SAVED_SCENES_KEY = 'modularxr.savedScenes.v1';
const MAX_SAVED_SCENES = 10;

interface StoredSceneEntry {
  id: string;
  label: string;
  badge?: string;
  savedAt?: number;
  scene: MxrScene;
}

function readSavedScenes(): StoredSceneEntry[] {
  try {
    const raw = localStorage.getItem(SAVED_SCENES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as StoredSceneEntry[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry, idx) => ({
        ...entry,
        savedAt: typeof entry.savedAt === 'number' ? entry.savedAt : parsed.length - idx
      }))
      .sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
  } catch {
    return [];
  }
}

function writeSavedScene(sc: MxrScene): string {
  const list = readSavedScenes();
  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hhmm = now.toTimeString().slice(0, 5);
  const savedAt = now.getTime();
  const id = `saved_${savedAt.toString(36)}`;
  const label = (sc.title || 'USER PATCH').slice(0, 20).toUpperCase();
  const badge = `${mm}/${dd} ${hhmm}`;
  const next = [
    { id, label, badge, savedAt, scene: JSON.parse(JSON.stringify(sc)) as MxrScene },
    ...list
  ].slice(0, MAX_SAVED_SCENES);
  localStorage.setItem(SAVED_SCENES_KEY, JSON.stringify(next));
  return `SAVED "${label}" (${badge})`;
}

function renameSavedScene(slotId: string, newName: string): string {
  const clean = newName.trim().slice(0, 20).toUpperCase();
  if (!clean) return 'RENAME CANCELLED';
  const list = readSavedScenes();
  const target = list.find((s) => s.id === slotId);
  if (!target) return 'SAVED SCENE NOT FOUND';
  target.label = clean;
  target.scene.title = clean;
  localStorage.setItem(SAVED_SCENES_KEY, JSON.stringify(list));
  return `RENAMED SAVE TO "${clean}"`;
}

function deleteSavedScene(slotId: string): string {
  const list = readSavedScenes();
  const target = list.find((s) => s.id === slotId);
  if (!target) return 'SAVED SCENE NOT FOUND';
  const next = list.filter((s) => s.id !== slotId);
  localStorage.setItem(SAVED_SCENES_KEY, JSON.stringify(next));
  return `DELETED SAVE "${target.label}"`;
}

const BUILTIN_SAMPLER_NAMES = ['KICK', 'SNARE', 'HAT', 'CHORD'] as const;
const samplerSlotWindows = new Map<string, { familyBaseUri: string; startIndex: number; totalSlots: number }>();
const samplerPrefetchSeq = new Map<string, number>();
const samplerVarSeq = new Map<string, number>();

function hasVarCvPatched(sc: MxrScene, nodeId: string): boolean {
  return sc.cables.some((c) => c.toNode === nodeId && c.toPort === 'var_cv');
}

function formatSamplerBadge(mod: MxrModuleNode): string {
  if (!mod.sampleSource || mod.sampleSource.startsWith('builtin:')) {
    const idx = Math.max(0, Math.min(3, Math.round((mod.params.bank ?? 0) * 3)));
    return BUILTIN_SAMPLER_NAMES[idx] ?? 'KICK';
  }
  const fam = sampleLoader.getFamilyForSourceUri(mod.sampleSource);
  if (fam) {
    return fam.variantCount > 1
      ? `${fam.item.label}:${fam.variantCount}`
      : fam.item.label;
  }
  const frag = mod.sampleSource.split('#')[1];
  const soundName = frag ? (frag.split(':')[0] ?? frag) : (mod.sampleSource.split('/').pop() ?? 'SAMPLE');
  return soundName.toUpperCase().slice(0, 14);
}

function formatSamplerVarReadout(nodeId: string, normalized: number): string | null {
  const mod = scene.modules.find((m) => m.id === nodeId);
  if (!mod || mod.typeId !== 'OneshotSampler') return null;
  if (!mod.sampleSource || mod.sampleSource.startsWith('builtin:')) {
    const idx = Math.max(0, Math.min(3, Math.round(normalized * 3)));
    return BUILTIN_SAMPLER_NAMES[idx] ?? 'KICK';
  }
  const fam = sampleLoader.getFamilyForSourceUri(mod.sampleSource);
  if (fam) {
    if (fam.variantCount <= 1) return fam.item.label;
    const win = samplerSlotWindows.get(nodeId);
    const cvActive =
      hasVarCvPatched(scene, nodeId) &&
      win &&
      win.familyBaseUri === (fam.item.familyBaseUri ?? fam.item.id);
    const idx = cvActive
      ? win.startIndex + Math.round(normalized * Math.max(0, win.totalSlots - 1))
      : Math.round(normalized * (fam.variantCount - 1));
    return `${fam.item.label} :${idx} / ${fam.variantCount}`;
  }
  const frag = mod.sampleSource.split('#')[1];
  const soundName = frag ? (frag.split(':')[0] ?? frag) : 'VAR';
  return `${soundName.toUpperCase()} ${Math.round(normalized * 100)}%`;
}

async function prefetchSamplerFamilySlots(nodeId: string): Promise<void> {
  const mod = scene.modules.find((m) => m.id === nodeId);
  if (!mod || mod.typeId !== 'OneshotSampler' || !mod.sampleSource || mod.sampleSource.startsWith('builtin:')) {
    return;
  }
  let fam = sampleLoader.getFamilyForSourceUri(mod.sampleSource);
  if (!fam) {
    try {
      await sampleLoader.resolveSampleUri(mod.sampleSource, host.context);
      fam = sampleLoader.getFamilyForSourceUri(mod.sampleSource);
    } catch {
      return;
    }
  }
  if (!fam || fam.variantCount <= 1) return;

  const { item, variantIndex, variantCount } = fam;
  const familyBaseUri = item.familyBaseUri ?? item.id;
  const win = computeSlotWindow(variantCount, variantIndex, MAX_SAMPLER_SLOTS);
  const reqId = (samplerPrefetchSeq.get(nodeId) ?? 0) + 1;
  samplerPrefetchSeq.set(nodeId, reqId);
  samplerSlotWindows.set(nodeId, { familyBaseUri, startIndex: win.startIndex, totalSlots: win.totalSlots });

  // Align VAR dial to the anchor slot inside the active multi-slot window
  const anchorSlot = variantIndex - win.startIndex;
  const alignedNorm = win.totalSlots > 1 ? anchorSlot / (win.totalSlots - 1) : 0;
  mod.params.bank = alignedNorm;
  host.setParam(nodeId, 'bank', alignedNorm);
  stage.syncControlVisual(nodeId, 'bank', alignedNorm);

  // Order slots so the active anchor loads FIRST, then neighbors outward
  const orderedSlots = win.indices
    .map((varIdx, slotIdx) => ({ varIdx, slotIdx, dist: Math.abs(varIdx - variantIndex) }))
    .sort((a, b) => a.dist - b.dist);

  let totalSamplesLoaded = 0;
  let loadedCount = 0;
  statusReadout.textContent = `${nodeId.toUpperCase()}: PRELOADING ${item.label} BANK (${win.totalSlots} VARS)…`;

  for (const { varIdx, slotIdx } of orderedSlots) {
    if (samplerPrefetchSeq.get(nodeId) !== reqId) return;
    try {
      const res = await sampleLoader.decodeFamilyVariant(item, varIdx, host.context);
      if (!res || samplerPrefetchSeq.get(nodeId) !== reqId) return;
      if (loadedCount > 0 && totalSamplesLoaded + res.decoded.samples.length > MAX_SAMPLER_PREFETCH_SAMPLES) {
        break;
      }
      totalSamplesLoaded += res.decoded.samples.length;
      loadedCount++;
      host.loadOneshotSampleSlot(nodeId, slotIdx, win.totalSlots, res.decoded.samples);
    } catch {
      // Skip failed variant cleanly; DSP falls back to nearest populated slot
    }
  }

  if (samplerPrefetchSeq.get(nodeId) === reqId) {
    statusReadout.textContent = `${nodeId.toUpperCase()}: ${item.label} BANK READY (${loadedCount}/${win.totalSlots} VARS) · VAR CV`;
  }
}

function hydrateSceneSamplers(sc: MxrScene): void {
  samplerSlotWindows.clear();
  for (const mod of sc.modules) {
    if (mod.typeId !== 'OneshotSampler') continue;
    if (!mod.sampleSource || mod.sampleSource.startsWith('builtin:')) {
      stage.updateSamplerBadge(mod.id, formatSamplerBadge(mod));
      continue;
    }
    const uri = mod.sampleSource;
    const nodeId = mod.id;
    void sampleLoader.resolveSampleUri(uri, host.context).then((res) => {
      if (!res?.decoded) return;
      const curMod = scene.modules.find((m) => m.id === nodeId);
      if (!curMod || curMod.sampleSource !== uri) return;
      stage.updateSamplerBadge(nodeId, formatSamplerBadge(curMod));
      if (!host.running) return;
      if (hasVarCvPatched(scene, nodeId) && res.variantCount > 1) {
        void prefetchSamplerFamilySlots(nodeId);
      } else {
        host.loadOneshotSample(nodeId, res.decoded.samples);
      }
    }).catch(() => {});
  }
}

function handleSamplerVarDialChange(nodeId: string, normalized: number): void {
  const mod = scene.modules.find((m) => m.id === nodeId);
  if (!mod || mod.typeId !== 'OneshotSampler') return;

  if (!mod.sampleSource || mod.sampleSource.startsWith('builtin:')) {
    const idx = Math.max(0, Math.min(3, Math.round(normalized * 3)));
    const label = BUILTIN_SAMPLER_NAMES[idx] ?? 'KICK';
    if (mod.sampleSource?.startsWith('builtin:')) {
      mod.sampleSource = `builtin:${label.toLowerCase()}`;
    }
    stage.updateSamplerBadge(nodeId, label);
    return;
  }

  const fam = sampleLoader.getFamilyForSourceUri(mod.sampleSource);
  if (!fam || fam.variantCount <= 1) return;

  const win = samplerSlotWindows.get(nodeId);
  const cvActive = hasVarCvPatched(scene, nodeId) && win && win.familyBaseUri === (fam.item.familyBaseUri ?? fam.item.id);
  const targetIdx = cvActive
    ? win.startIndex + Math.round(normalized * Math.max(0, win.totalSlots - 1))
    : Math.round(normalized * (fam.variantCount - 1));

  if (targetIdx === fam.variantIndex) return;
  const targetRef = fam.item.variants?.[targetIdx];
  if (!targetRef) return;

  mod.sampleSource = targetRef.sourceUri;
  stage.updateSamplerBadge(nodeId, `${fam.item.label}:${fam.variantCount}`);
  if (stage.sampleBrowser3D.isOpen && stage.sampleBrowser3D.currentTargetNodeId === nodeId) {
    stage.sampleBrowser3D.setActiveSourceUri(targetRef.sourceUri);
  }
  statusReadout.textContent = `${nodeId.toUpperCase()}: ${fam.item.label} :${targetIdx} / ${fam.variantCount}`;

  // When VAR CV window is already loaded in WASM, DSP switches instantaneously without re-upload!
  if (cvActive) return;

  const reqId = (samplerVarSeq.get(nodeId) ?? 0) + 1;
  samplerVarSeq.set(nodeId, reqId);
  void sampleLoader.decodeFamilyVariant(fam.item, targetIdx, host.context).then((res) => {
    if (!res || samplerVarSeq.get(nodeId) !== reqId) return;
    host.loadOneshotSample(nodeId, res.decoded.samples);
    if (stage.sampleBrowser3D.isOpen) {
      stage.sampleBrowser3D.setCatalog(sampleLoader.getAllItems(), sampleLoader.getRecentItems());
    }
  }).catch(() => {});
}

const telemetryFrame = createEmptyTelemetryFrame();
const stage = new ModularXRStage(canvas, {
  onReadTelemetry: () => host.running && host.readTelemetry(telemetryFrame) ? telemetryFrame : null,
  onFormatParamValue: (nodeId, paramId, normalized) =>
    paramId === 'bank' ? formatSamplerVarReadout(nodeId, normalized) : null,
  onParamChange: (nodeId, paramId, normalized) => {
    host.setParam(nodeId, paramId, normalized);
    if (paramId === 'bank') {
      handleSamplerVarDialChange(nodeId, normalized);
    }
    room?.publishLiveParam(nodeId, paramId, normalized);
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
    samplerSlotWindows.delete(nodeId);
    samplerPrefetchSeq.set(nodeId, (samplerPrefetchSeq.get(nodeId) ?? 0) + 1);
    host.removeNode(scene, nodeId);
  },
  onSceneRestored: (restoredScene) => {
    scene = restoredScene;
    host.loadScene(scene);
    hydrateSceneSamplers(scene);
    publishRoomEdit();
  },
  onOpenSampleBrowser: () => {
    stage.sampleBrowser3D.setCatalog(sampleLoader.getAllItems(), sampleLoader.getRecentItems());
    stage.sampleBrowser3D.setStatusText('LOADING STRUDEL SAMPLE PACKS…');
    void sampleLoader.ensureDefaultPacksLoaded().then((added) => {
      stage.sampleBrowser3D.setCatalog(sampleLoader.getAllItems(), sampleLoader.getRecentItems());
      stage.sampleBrowser3D.setStatusText(
        added > 0
          ? `READY (${sampleLoader.getAllItems().length} BANKS) · CLICK TO LOAD / RE-CLICK :N`
          : 'CLICK TO LOAD · RE-CLICK ACTIVE BANK TO STEP :0..:N'
      );
    });
  },
  onCloseSampleBrowser: () => {
    auditionSeq++;
    host.stopAudition();
  },
  onAuditionSample: (card) => {
    const item = sampleLoader.getAllItems().find((it) => it.id === card.id);
    if (!item) return;
    const reqId = ++auditionSeq;
    host.stopAudition();
    stage.sampleBrowser3D.setStatusText(`AUDITIONING ${item.label}…`);
    void sampleLoader.decodeSample(item, host.context).then((decoded) => {
      if (!decoded || reqId !== auditionSeq || !stage.sampleBrowser3D.isOpen) return;
      host.auditionSample(decoded.samples, decoded.sampleRate);
      stage.sampleBrowser3D.setCatalog(sampleLoader.getAllItems(), sampleLoader.getRecentItems());
      stage.sampleBrowser3D.setStatusText(`AUDITION: ${item.label} (${decoded.durationMs}ms)`);
    }).catch(() => {
      if (reqId === auditionSeq) {
        stage.sampleBrowser3D.setStatusText(`PREVIEW FAILED: ${item.label}`);
      }
    });
  },
  onSelectSample: (nodeId, card) => {
    const item = sampleLoader.getAllItems().find((it) => it.id === card.id);
    const mod = scene.modules.find((m) => m.id === nodeId);
    if (!item || !mod) return;
    const reqId = ++auditionSeq;
    host.stopAudition();
    sampleLoader.markRecent(item.id);

    // Case 1: Built-in 4-voice synth bank (instant 0ms switching + VAR dial & VAR CV across all 4)
    if (item.builtinBank !== undefined) {
      samplerSlotWindows.delete(nodeId);
      samplerPrefetchSeq.set(nodeId, (samplerPrefetchSeq.get(nodeId) ?? 0) + 1);
      mod.sampleSource = item.sourceUri;
      const bankNorm = item.builtinBank / 3;
      mod.params.bank = bankNorm;
      host.clearOneshotSample(nodeId);
      host.setParam(nodeId, 'bank', bankNorm);
      stage.syncControlVisual(nodeId, 'bank', bankNorm);
      stage.updateSamplerBadge(nodeId, BUILTIN_SAMPLER_NAMES[item.builtinBank] ?? 'KICK');
      stage.sampleBrowser3D.setActiveSourceUri(item.sourceUri);
      void sampleLoader.decodeSample(item, host.context).then((decoded) => {
        if (!decoded) return;
        if (reqId === auditionSeq) {
          host.auditionSample(decoded.samples, decoded.sampleRate);
        }
        stage.sampleBrowser3D.setCatalog(sampleLoader.getAllItems(), sampleLoader.getRecentItems());
        stage.sampleBrowser3D.setStatusText(`LOADED: ${item.label} (${decoded.durationMs}ms)`);
        publishRoomEdit();
        statusReadout.textContent = `SAMPLER ${nodeId}: ${item.label}`;
      });
      return;
    }

    // Case 2: Strudel / Remote Sound Family (1st click loads active variant; re-click steps :0 -> :1 -> :2...)
    const variantCount = Math.max(1, item.variants?.length ?? item.variantCount ?? 1);
    const familyBaseUri = item.familyBaseUri ?? item.id;
    const prevFam = mod.sampleSource ? sampleLoader.getFamilyForSourceUri(mod.sampleSource) : null;
    const isSameFamily = prevFam && (prevFam.item.familyBaseUri ?? prevFam.item.id) === familyBaseUri;
    const targetIdx = isSameFamily && variantCount > 1
      ? (prevFam.variantIndex + 1) % variantCount
      : (item.activeVariantIndex ?? 0);

    const tagPreview = variantCount > 1 ? `${item.label}:${targetIdx}/${variantCount}` : item.label;
    stage.sampleBrowser3D.setStatusText(`LOADING ${tagPreview}…`);

    void sampleLoader.decodeFamilyVariant(item, targetIdx, host.context).then((res) => {
      if (!res) return;
      mod.sampleSource = res.variant.sourceUri;
      stage.sampleBrowser3D.setActiveSourceUri(res.variant.sourceUri);

      if (hasVarCvPatched(scene, nodeId) && variantCount > 1) {
        void prefetchSamplerFamilySlots(nodeId);
      } else {
        samplerSlotWindows.delete(nodeId);
        samplerPrefetchSeq.set(nodeId, (samplerPrefetchSeq.get(nodeId) ?? 0) + 1);
        const bankNorm = variantCount > 1 ? targetIdx / (variantCount - 1) : 0;
        mod.params.bank = bankNorm;
        host.loadOneshotSample(nodeId, res.decoded.samples);
        host.setParam(nodeId, 'bank', bankNorm);
        stage.syncControlVisual(nodeId, 'bank', bankNorm);
      }

      if (reqId === auditionSeq) {
        host.auditionSample(res.decoded.samples, res.decoded.sampleRate);
      }
      stage.updateSamplerBadge(nodeId, formatSamplerBadge(mod));
      stage.sampleBrowser3D.setCatalog(sampleLoader.getAllItems(), sampleLoader.getRecentItems());
      stage.sampleBrowser3D.setStatusText(
        variantCount > 1
          ? `LOADED ${tagPreview} (${res.decoded.durationMs}ms) · CLICK AGAIN FOR NEXT`
          : `LOADED ${item.label} (${res.decoded.durationMs}ms)`
      );
      publishRoomEdit();
      statusReadout.textContent = `SAMPLER ${nodeId}: ${tagPreview}`;
    }).catch((err) => {
      const msg = err instanceof Error ? err.message : 'Sample load failed';
      stage.sampleBrowser3D.setStatusText(`ERROR: ${msg}`);
      statusReadout.textContent = `SAMPLE FALLBACK: BUILTIN (${msg})`;
    });
  },
  onAddSampleRepo: (rawHandle) => {
    stage.sampleBrowser3D.setStatusText(`FETCHING ${rawHandle}…`);
    void sampleLoader.loadPack(rawHandle).then((added) => {
      stage.sampleBrowser3D.setCatalog(sampleLoader.getAllItems(), sampleLoader.getRecentItems());
      stage.sampleBrowser3D.setStatusText(`ADDED ${added} BANKS FROM ${rawHandle.toUpperCase()}`);
      statusReadout.textContent = `LOADED SAMPLE PACK: ${rawHandle} (+${added} BANKS)`;
    }).catch((err) => {
      const msg = err instanceof Error ? err.message : 'Could not load repo';
      stage.sampleBrowser3D.setStatusText(`REPO ERROR: ${msg}`);
      statusReadout.textContent = `SAMPLE PACK ERROR: ${msg}`;
    });
  },
  onSceneMutated: publishRoomEdit,
  onRequestSaveScene: (sc) => writeSavedScene(sc),
  onRequestListScenes: (): SavedSceneSlotSummary[] =>
    readSavedScenes().map((s) => ({
      id: s.id,
      label: s.label,
      ...(s.badge ? { badge: s.badge } : {})
    })),
  onRequestRenameSavedScene: (slotId, newName) => renameSavedScene(slotId, newName),
  onRequestDeleteSavedScene: (slotId) => deleteSavedScene(slotId),
  onRequestLoadScene: (slotId): MxrScene | null => {
    const preset = getScenePresetById(slotId);
    if (preset) return preset.createScene();
    if (slotId === 'preset_groove') return createDefaultStudioStageScene();
    if (slotId === 'preset_wave1') return createDefaultWave1Scene();
    if (slotId === 'preset_empty') return createEmptyStageScene();
    const saved = readSavedScenes().find((s) => s.id === slotId)?.scene;
    return saved ? (JSON.parse(JSON.stringify(saved)) as MxrScene) : null;
  },
  onRequestToggleAudio: async () => {
    if (host.running) {
      await host.stop();
      audioBtn.textContent = '▶';
      audioBtn.classList.add('btn-primary');
      stage.clearTelemetry();
      return false;
    }
    await host.start(scene, { workletUrl: WORKLET_URL, wasmUrl: WASM_URL });
    hydrateSceneSamplers(scene);
    audioBtn.textContent = '■';
    return true;
  },
  onRequestOpenSdkDrawer: () => {
    if (room) {
      statusReadout.textContent = 'LEAVE THE LIVE ROOM TO LOAD A PLUGIN';
      return;
    }
    closeDrawers(sdkDrawer);
    sdkDrawer.classList.remove('hidden');
  },
  onRequestOpenMxrDrawer: () => {
    closeDrawers(mxrDrawer);
    mxrDrawer.classList.remove('hidden');
    void (async () => {
      mxrTextarea.value = host.running
        ? (await host.exportMxrJson()) || JSON.stringify(scene, null, 2)
        : JSON.stringify(scene, null, 2);
    })();
  },
  onRequestShareScene: (sc) => { void openShareDrawer(sc); },
  onRequestConnectAgent: (sc) => { void openShareDrawer(sc, true); },
  onToggleAgentLock: () => { toggleAgentLock(); },
  onRequestUndoAgent: () => { void triggerAgentUndo(); },
  onRequestPanic: (sc) => {
    host.panic(sc);
    hydrateSceneSamplers(sc);
  },
  onRequestHistoryStep: (direction) => room?.stepHistory(direction),
  onHistoryChange: (canUndo, canRedo) => {
    undoBtn.disabled = !(room ? room.canUndo : canUndo);
    redoBtn.disabled = !(room ? room.canRedo : canRedo);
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
    if (cable.toPort === 'var_cv') {
      void prefetchSamplerFamilySlots(cable.toNode);
    }
  },
  onCableDisconnect: (cableId) => {
    host.disconnectCable(cableId);
  },
  onMorph3D: (x, y, z) => {
    host.morph3D(x, y, z);
  },
  onStatusReadout: (text) => {
    statusReadout.textContent = text;
  }
});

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
  publishRoomEdit();
  if (activeRack && mod.rackId === activeRack.id) {
    statusReadout.textContent = `ADDED ${mod.typeId} TO ${activeRack.title}`;
  }
}

audioBtn.addEventListener('click', async () => {
  try {
    if (host.running) {
      await host.stop();
      audioBtn.textContent = '▶';
      stage.setAudioPlayingState(false);
      stage.clearTelemetry();
    } else {
      await host.start(scene, { workletUrl: WORKLET_URL, wasmUrl: WASM_URL });
      hydrateSceneSamplers(scene);
      audioBtn.textContent = '■';
      stage.setAudioPlayingState(true);
    }
  } catch (err) {
    statusReadout.textContent = `AUDIO ERROR: ${err instanceof Error ? err.message : String(err)}`;
  }
});

void navigator.xr?.isSessionSupported('immersive-vr').then((supported) => {
  document.documentElement.classList.toggle('immersive-vr-supported', supported);
}).catch(() => {});

async function enterImmersiveMode(mode: 'vr' | 'mr'): Promise<void> {
  vrBtn.disabled = true;
  mrBtn.disabled = true;
  const label = mode.toUpperCase();
  try {
    const ok = await stage.enterWebXR(mode);
    statusReadout.textContent = ok
      ? `WEBXR ${label} SESSION ACTIVE`
      : `WEBXR ${label} UNAVAILABLE`;
  } catch (err) {
    statusReadout.textContent = `WEBXR ${label}: ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    vrBtn.disabled = false;
    mrBtn.disabled = false;
  }
}

vrBtn.addEventListener('click', () => { void enterImmersiveMode('vr'); });
mrBtn.addEventListener('click', () => { void enterImmersiveMode('mr'); });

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

function isMobileViewport(): boolean {
  return window.matchMedia('(max-width: 768px), (pointer: coarse)').matches;
}

paletteBtn.addEventListener('click', () => {
  if (isMobileViewport()) {
    closeDrawers(paletteModalBackdrop);
    const opening = paletteModalBackdrop.classList.contains('hidden');
    paletteModalBackdrop.classList.toggle('hidden', !opening);
    paletteBtn.classList.toggle('btn-primary', opening);
    return;
  }
  const open = stage.togglePalette();
  paletteBtn.classList.toggle('btn-primary', open);
});

grabBtn.addEventListener('click', () => {
  stage.grabMode = !stage.grabMode;
  grabBtn.classList.toggle('btn-primary', stage.grabMode);
  statusReadout.textContent = `MOVE / SNAP: ${stage.grabMode ? 'ON' : 'OFF'}`;
});

lockBtn.addEventListener('click', () => {
  stage.performLock = !stage.performLock;
  lockBtn.classList.toggle('btn-primary', stage.performLock);
  statusReadout.textContent = `PERFORM LOCK: ${stage.performLock ? 'ON' : 'OFF'}`;
});

strafeLeftBtn.addEventListener('pointerdown', () => stage.setStrafeThrust(-1));
strafeLeftBtn.addEventListener('pointerup', () => stage.setStrafeThrust(0));
strafeLeftBtn.addEventListener('pointerleave', () => stage.setStrafeThrust(0));
strafeLeftBtn.addEventListener('pointercancel', () => stage.setStrafeThrust(0));
strafeRightBtn.addEventListener('pointerdown', () => stage.setStrafeThrust(1));
strafeRightBtn.addEventListener('pointerup', () => stage.setStrafeThrust(0));
strafeRightBtn.addEventListener('pointerleave', () => stage.setStrafeThrust(0));
strafeRightBtn.addEventListener('pointercancel', () => stage.setStrafeThrust(0));

ascendBtn.addEventListener('pointerdown', () => stage.setAscendThrust(1));
ascendBtn.addEventListener('pointerup', () => stage.setAscendThrust(0));
ascendBtn.addEventListener('pointerleave', () => stage.setAscendThrust(0));
ascendBtn.addEventListener('pointercancel', () => stage.setAscendThrust(0));
descendBtn.addEventListener('pointerdown', () => stage.setAscendThrust(-1));
descendBtn.addEventListener('pointerup', () => stage.setAscendThrust(0));
descendBtn.addEventListener('pointerleave', () => stage.setAscendThrust(0));
descendBtn.addEventListener('pointercancel', () => stage.setAscendThrust(0));

function closeDrawers(except?: HTMLElement): void {
  for (const el of [paletteModalBackdrop, sdkDrawer, mxrDrawer, shareDrawer]) {
    if (el !== except) el.classList.add('hidden');
  }
  if (except !== shareDrawer) shareRequest?.abort();
  if (except !== paletteModalBackdrop && isMobileViewport()) {
    paletteBtn.classList.remove('btn-primary');
  }
}

function closePaletteModal(): void {
  paletteModalBackdrop.classList.add('hidden');
  paletteBtn.classList.remove('btn-primary');
}

catalogClose.addEventListener('click', closePaletteModal);
paletteModalBackdrop.addEventListener('click', (e) => {
  if (e.target === paletteModalBackdrop) closePaletteModal();
});
sdkClose.addEventListener('click', () => sdkDrawer.classList.add('hidden'));
mxrClose.addEventListener('click', () => mxrDrawer.classList.add('hidden'));

document.getElementById('share-close')?.addEventListener('click', () => {
  shareRequest?.abort();
  shareDrawer.classList.add('hidden');
  menuBtn.focus();
});

async function openShareDrawer(sc: MxrScene, autoStartAgent = false): Promise<void> {
  shareRequest?.abort();
  const request = new AbortController();
  shareRequest = request;
  shareSnapshot = structuredClone(sc);
  closeDrawers(shareDrawer);
  shareDrawer.classList.remove('hidden');
  updateRoomButtons();
  if (autoStartAgent && !room) {
    shareUrl.value = '';
    shareUrl.hidden = true;
    shareCopy.disabled = true;
    await startLiveRoomForShare(true);
    return;
  }
  shareUrl.value = '';
  shareUrl.hidden = true;
  shareCopy.disabled = true;
  shareStatus.textContent = 'CREATING LINK…';
  try {
    const url = await createSceneLink(shareSnapshot, shareChallenge, request.signal);
    request.signal.throwIfAborted();
    shareUrl.value = url;
    shareUrl.hidden = false;
    shareCopy.disabled = false;
    shareStatus.textContent = '';
  } catch (cause) {
    if (request.signal.aborted) return;
    shareStatus.textContent = cause instanceof Error ? cause.message : 'Could not create a link.';
  }
}

shareCopy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(shareUrl.value);
    shareStatus.textContent = 'LINK COPIED';
  } catch {
    shareUrl.focus();
    shareUrl.select();
    shareStatus.textContent = 'SELECTED. COPY THE LINK TO SHARE IT.';
  }
});

shareExport.addEventListener('click', () => {
  if (!shareSnapshot) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(shareSnapshot, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'ModularXR.mxr';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
});

async function copyTextWithFallback(text: string, successMessage: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    shareStatus.textContent = successMessage;
  } catch {
    shareUrl.value = text;
    shareUrl.hidden = false;
    shareCopy.disabled = false;
    shareUrl.focus();
    shareUrl.select();
    shareStatus.textContent = 'SELECTED. COPY FROM INPUT FIELD.';
  }
}

function buildAgentPrompt(live: LiveRoom): string {
  let mcpUrl = 'https://modularxr-edge-sync.appsoul.workers.dev/mcp';
  try {
    mcpUrl = getRemoteMcpUrl();
  } catch {
    // Fallback to production endpoint when running dev without VITE_EDGE_SYNC_URL
  }
  return [
    `Attach to my ModularXR live room with attach_room using invite: ${live.inviteUrl.href}`,
    `Room code: ${live.compactInviteCode}`,
    `Remote MCP URL: ${mcpUrl}`,
    'Inspect the current scene with get_scene_summary, then wait for my instructions.'
  ].join('\n');
}

function buildLocalMcpConfig(live?: LiveRoom): string {
  const env: Record<string, string> = {};
  if (live) env.MXR_ROOM = live.compactInviteCode;
  return JSON.stringify(
    {
      mcpServers: {
        modularxr: {
          command: 'npx',
          args: ['-y', '@modularxr/mcp-server'],
          ...(Object.keys(env).length > 0 ? { env } : {})
        }
      }
    },
    null,
    2
  );
}

async function startLiveRoomForShare(forAgent: boolean): Promise<void> {
  if (room || roomCreate.disabled) return;
  shareRequest?.abort();
  const request = new AbortController();
  shareRequest = request;
  roomCreate.disabled = true;
  agentConnectBtn.disabled = true;
  shareStatus.textContent = forAgent ? 'STARTING AGENT ROOM…' : 'CREATING ROOM…';
  try {
    const invite = await createLiveRoom(structuredClone(scene), shareChallenge, request.signal);
    request.signal.throwIfAborted();
    history.replaceState(null, '', invite);
    connectRoom(invite);
    shareStatus.textContent = forAgent
      ? 'AGENT ROOM READY. COPY PROMPT OR MCP URL.'
      : 'ROOM CREATED. COPY INVITE TO SHARE.';
  } catch (cause) {
    if (!request.signal.aborted) shareStatus.textContent = cause instanceof Error ? cause.message : 'Could not create a room.';
  } finally {
    updateRoomButtons();
  }
}

roomCreate.addEventListener('click', () => { void startLiveRoomForShare(false); });
agentConnectBtn.addEventListener('click', () => { void startLiveRoomForShare(true); });

roomInvite.addEventListener('click', () => {
  if (!room) return;
  void copyTextWithFallback(room.inviteUrl.href, 'INVITE COPIED');
});

roomLeave.addEventListener('click', () => leaveRoom(true));

agentCopyPromptBtn.addEventListener('click', () => {
  if (!room) return;
  void copyTextWithFallback(buildAgentPrompt(room), 'AGENT PROMPT COPIED');
});

agentCopyMcpBtn.addEventListener('click', () => {
  if (!room) return;
  try {
    void copyTextWithFallback(getRemoteMcpUrl(room.inviteUrl), 'MCP URL COPIED');
  } catch {
    void copyTextWithFallback('https://modularxr-edge-sync.appsoul.workers.dev/mcp', 'MCP URL COPIED');
  }
});

agentCopyLocalBtn.addEventListener('click', () => {
  void copyTextWithFallback(buildLocalMcpConfig(room), 'LOCAL MCP CONFIG COPIED');
});

function toggleAgentLock(): void {
  if (!room) {
    statusReadout.textContent = 'START A LIVE ROOM TO USE AGENT LOCK';
    return;
  }
  const next = !room.agentLocked;
  room.setAgentLocked(next);
  statusReadout.textContent = next ? 'AGENT LOCK: ON (READ-ONLY)' : 'AGENT LOCK: OFF (WRITABLE)';
  if (!shareDrawer.classList.contains('hidden')) shareStatus.textContent = statusReadout.textContent;
}

async function triggerAgentUndo(): Promise<void> {
  if (!room || !room.canUndoAgent) return;
  const ok = await room.undoAgentTurn();
  if (!ok) {
    statusReadout.textContent = 'AGENT UNDO FAILED';
  }
}

agentLockBtn.addEventListener('click', () => toggleAgentLock());
agentUndoBtn.addEventListener('click', () => { void triggerAgentUndo(); });

function updateAgentUiState(): void {
  const connected = !!room;
  const locked = room?.agentLocked ?? false;
  const peerCount = room?.peerCount ?? 1;
  const undoDepth = room?.agentUndoDepth ?? 0;

  agentPanel.hidden = !connected;
  agentRoomBadge.textContent = `${peerCount > 1 ? `COLLAB (${peerCount})` : 'SOLO'} · ${locked ? 'LOCKED' : 'OPEN'}`;
  agentRoomBadge.className = locked ? 'badge badge-info' : 'badge badge-ok';
  agentLockBtn.textContent = locked ? 'AGENT LOCK: ON' : 'AGENT LOCK: OFF';
  agentUndoBtn.textContent = undoDepth > 0 ? `UNDO AGENT (${undoDepth})` : 'UNDO AGENT';
  agentUndoBtn.disabled = !(room?.canUndoAgent ?? false);

  stage.setAgentBridgeState({ connected, locked, peerCount, undoDepth });
  updateRoomHistoryButtons();
}

function updateRoomButtons(): void {
  roomCreate.hidden = !!room;
  roomCreate.disabled = false;
  agentConnectBtn.hidden = !!room;
  agentConnectBtn.disabled = false;
  roomInvite.hidden = !room;
  roomLeave.hidden = !room;
  updateAgentUiState();
}

function updateRoomHistoryButtons(): void {
  undoBtn.disabled = !(room ? room.canUndo : stage.history.canUndo);
  redoBtn.disabled = !(room ? room.canRedo : stage.history.canRedo);
}

function leaveRoom(clearInvite: boolean): void {
  room?.close();
  room = undefined;
  updateRoomButtons();
  if (clearInvite && location.hash.startsWith('#room=')) {
    const current = new URL(location.href);
    current.hash = '';
    history.replaceState(null, '', current);
    statusReadout.textContent = 'LEFT LIVE ROOM';
  }
}

function connectRoom(invite: URL): void {
  leaveRoom(false);
  statusReadout.textContent = 'CONNECTING TO LIVE ROOM…';
  room = new LiveRoom(invite, {
    onScene: (nextScene, first) => {
      applyRoomScene(nextScene, first);
      updateRoomHistoryButtons();
      if (first) statusReadout.textContent = 'LIVE ROOM CONNECTED';
    },
    onAgentControl: () => {
      updateAgentUiState();
    },
    onAgentEdit: (meta) => {
      const msg = `${meta.agentName}: ${meta.summary}`;
      statusReadout.textContent = msg;
      if (!shareDrawer.classList.contains('hidden')) shareStatus.textContent = msg;
    },
    onEnd: (message) => {
      leaveRoom(false);
      statusReadout.textContent = message;
      if (!shareDrawer.classList.contains('hidden')) shareStatus.textContent = message;
    }
  });
  updateRoomButtons();
}

function publishRoomEdit(): void {
  try {
    room?.publish(scene);
    if (room) updateRoomHistoryButtons();
  } catch (cause) {
    statusReadout.textContent = cause instanceof Error ? cause.message : 'Could not share this edit.';
  }
}

function applyRoomScene(nextScene: MxrScene, first: boolean): void {
  const shape = (value: MxrScene) => JSON.stringify({
    ...value,
    modules: value.modules.map(({ params, seqCells, ...node }) => ({
      ...node,
      paramIds: Object.keys(params).sort(),
      seqLengths: seqCells?.map((row) => row.length)
    }))
  });
  if (first || shape(scene) !== shape(nextScene)) {
    stage.loadScene(nextScene, first);
    scene = nextScene;
    host.loadScene(scene);
    hydrateSceneSamplers(scene);
    return;
  }
  const nodes = new Map(scene.modules.map((node) => [node.id, node]));
  for (const next of nextScene.modules) {
    const previous = nodes.get(next.id);
    if (!previous) continue;
    for (const [param, value] of Object.entries(next.params)) {
      if (previous.params[param] !== value) host.setParam(next.id, param, value);
    }
    for (const [row, cells] of (next.seqCells ?? []).entries()) {
      for (const [step, value] of cells.entries()) {
        if (previous.seqCells?.[row]?.[step] !== value) host.setSeqStep(next.id, row, step, value);
      }
    }
  }
  Object.assign(scene, nextScene);
  stage.syncControlsFromScene();
}

mxrExportBtn.addEventListener('click', async () => {
  mxrTextarea.value = host.running
    ? (await host.exportMxrJson()) || JSON.stringify(scene, null, 2)
    : JSON.stringify(scene, null, 2);
});

mxrApplyBtn.addEventListener('click', () => {
  try {
    const parsed = room ? parseSharedScene(mxrTextarea.value) : JSON.parse(mxrTextarea.value) as MxrScene;
    const check = validateMxrScene(parsed);
    if (!check.valid) throw new Error(check.errors.join('\n'));
    applyScene(parsed);
  } catch (cause) {
    alert(cause instanceof Error ? cause.message : 'Invalid scene.');
  }
});

function applyScene(nextScene: MxrScene): void {
  stage.loadScene(nextScene, true);
  scene = nextScene;
  host.loadScene(scene);
  publishRoomEdit();
}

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

function renderCatalog(): void {
  catalogList.innerHTML = '';

  const rackBtnItem = document.createElement('button');
  rackBtnItem.type = 'button';
  rackBtnItem.className = 'cat-item';
  rackBtnItem.innerHTML = '<strong>+ 7U RACK CASE</strong><span class="cat-meta">120HP MOVABLE BOAT</span>';
  rackBtnItem.addEventListener('click', () => {
    stage.spawnRackInFront();
    closePaletteModal();
  });
  catalogList.appendChild(rackBtnItem);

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
      closePaletteModal();
    });
    catalogList.appendChild(btn);
  }
}

renderCatalog();
const stageReady = stage.init(`${BASE}assets/kit`).then(() => stage.loadScene(scene, true));

async function restoreSharedScene(): Promise<void> {
  loadRequest?.abort();
  const request = new AbortController();
  loadRequest = request;
  await stageReady;
  if (request.signal.aborted) return;
  try {
    if (location.hash.startsWith('#room=')) {
      connectRoom(new URL(location.href));
      return;
    }
    if (room) leaveRoom(false);
    const restored = await loadSceneLink(location.hash, request.signal);
    request.signal.throwIfAborted();
    if (!restored) return;
    applyScene(restored);
    statusReadout.textContent = 'SHARED SCENE LOADED';
  } catch (cause) {
    if (request.signal.aborted) return;
    statusReadout.textContent = cause instanceof Error ? cause.message : 'Could not open the scene link.';
  }
}

window.addEventListener('hashchange', () => { void restoreSharedScene(); });
void restoreSharedScene();
