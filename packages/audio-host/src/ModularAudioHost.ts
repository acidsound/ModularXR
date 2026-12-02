import type { MxPluginManifest } from '@modularxr/plugin-sdk';
import {
  MODULE_CATALOG,
  type MxrScene,
  validateMxrScene
} from '@modularxr/scene-schema';
import type { CompiledFaustModule } from './faustCompiler.js';
import {
  CommandRingWriter,
  TelemetrySharedReader,
  type TelemetryFrame,
  createCommandRingBuffer,
  createTelemetrySharedBuffer
} from './sabRings.js';

export interface ModularAudioHostOptions {
  workletUrl: string;
  wasmUrl: string;
  sampleRate?: number;
}

export class ModularAudioHost {
  private audioCtx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private activeAuditionSource: AudioBufferSourceNode | null = null;
  private activeAuditionGain: GainNode | null = null;
  private cmdWriter: CommandRingWriter | null = null;
  private telemReader: TelemetrySharedReader | null = null;
  private pannerL: PannerNode | null = null;
  private pannerR: PannerNode | null = null;
  private nodeIndexMap = new Map<string, number>();
  private paramIndexMap = new Map<string, { nodeIdx: number; paramIdx: number }>();
  private customManifests = new Map<string, MxPluginManifest>();
  private pendingRegistrations: Array<() => void> = [];
  private exportSeq = 1;
  private pendingExports = new Map<number, (json: string) => void>();
  private feedbackSccs = 0;

  onTopologyChange?: (feedbackSccs: number) => void;
  onPluginRegistered?: (typeId: string, ok: boolean) => void;
  onError?: (message: string) => void;

  get isCrossOriginIsolated(): boolean {
    return typeof globalThis.crossOriginIsolated === 'boolean' && globalThis.crossOriginIsolated;
  }

  get hasSharedArrayBuffer(): boolean {
    return typeof SharedArrayBuffer !== 'undefined';
  }

  get running(): boolean {
    return this.audioCtx?.state === 'running';
  }

  get context(): AudioContext | null {
    return this.audioCtx;
  }

  get feedbackSccCount(): number {
    return this.feedbackSccs;
  }

  private indexSceneParams(scene: MxrScene): void {
    this.nodeIndexMap.clear();
    this.paramIndexMap.clear();
    scene.modules.forEach((mod, nodeIdx) => {
      this.nodeIndexMap.set(mod.id, nodeIdx);
      const catDef = MODULE_CATALOG.find((d) => d.typeId === mod.typeId);
      if (catDef) {
        catDef.params.forEach((param, paramIdx) => {
          this.paramIndexMap.set(`${mod.id}.${param.id}`, { nodeIdx, paramIdx });
        });
        return;
      }
      const extDef = this.customManifests.get(mod.typeId);
      if (extDef) {
        extDef.params.forEach((param, paramIdx) => {
          this.paramIndexMap.set(`${mod.id}.${param.id}`, { nodeIdx, paramIdx });
        });
      }
    });
  }

  async start(scene: MxrScene, opts: ModularAudioHostOptions): Promise<void> {
    if (!this.hasSharedArrayBuffer) {
      throw new Error(
        'SharedArrayBuffer unavailable; ensure Cross-Origin-Opener-Policy and Cross-Origin-Embedder-Policy headers are set.'
      );
    }

    const validation = validateMxrScene(scene);
    if (!validation.valid) {
      throw new Error(`Invalid .mxr scene: ${validation.errors.join('; ')}`);
    }
    this.indexSceneParams(scene);

    if (this.audioCtx) {
      await this.audioCtx.resume();
      return;
    }

    // Create and resume AudioContext synchronously inside user gesture before async fetch/addModule
    const ctx = new AudioContext({ sampleRate: opts.sampleRate ?? 48000, latencyHint: 'interactive' });
    void ctx.resume().catch(() => {});

    const wasmResp = await fetch(opts.wasmUrl);
    if (!wasmResp.ok) {
      await ctx.close().catch(() => {});
      throw new Error(`Failed to fetch dsp-core.wasm (${wasmResp.status})`);
    }
    const wasmBytes = await wasmResp.arrayBuffer();

    await ctx.audioWorklet.addModule(opts.workletUrl);

    const node = new AudioWorkletNode(ctx, 'modularxr-processor', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2]
    });

    // Spatialize stereo master output via L/R HRTF studio monitor panners
    const splitter = ctx.createChannelSplitter(2);
    const makeSpeakerPanner = (pos: [number, number, number]): PannerNode => {
      const p = ctx.createPanner();
      p.panningModel = 'HRTF';
      p.distanceModel = 'inverse';
      p.refDistance = 0.85;
      p.maxDistance = 18;
      p.rolloffFactor = 0.72;
      p.coneInnerAngle = 110;
      p.coneOuterAngle = 210;
      p.coneOuterGain = 0.45;
      p.positionX.value = pos[0];
      p.positionY.value = pos[1];
      p.positionZ.value = pos[2];
      return p;
    };

    const speakers = scene.modules.filter((m) => m.typeId === 'MonitorSpeaker3D');
    const leftInit = speakers[0]?.position ?? [-0.68, 1.36, -0.50];
    const rightInit = speakers[1]?.position ?? [0.68, 1.36, -0.50];
    const pannerL = makeSpeakerPanner(leftInit);
    const pannerR = makeSpeakerPanner(rightInit);
    node.connect(splitter);
    splitter.connect(pannerL, 0);
    splitter.connect(pannerR, 1);
    pannerL.connect(ctx.destination);
    pannerR.connect(ctx.destination);
    this.pannerL = pannerL;
    this.pannerR = pannerR;

    const cmdSab = createCommandRingBuffer();
    const telemSab = createTelemetrySharedBuffer();
    this.cmdWriter = new CommandRingWriter(cmdSab);
    this.telemReader = new TelemetrySharedReader(telemSab);

    await new Promise<void>((resolve, reject) => {
      node.port.onmessage = (event: MessageEvent) => {
        const d = event.data as Record<string, unknown>;
        if (d.type === 'READY') {
          this.feedbackSccs = Number(d.feedbackSccs ?? 0);
          this.onTopologyChange?.(this.feedbackSccs);
          resolve();
        } else if (d.type === 'SCENE_LOADED' || d.type === 'TOPOLOGY_CHANGED') {
          this.feedbackSccs = Number(d.feedbackSccs ?? 0);
          this.onTopologyChange?.(this.feedbackSccs);
        } else if (d.type === 'PLUGIN_REGISTERED') {
          this.onPluginRegistered?.(String(d.typeId ?? ''), Boolean(d.ok));
        } else if (d.type === 'MXR_EXPORTED') {
          const reqId = Number(d.requestId);
          const cb = this.pendingExports.get(reqId);
          if (cb) {
            this.pendingExports.delete(reqId);
            cb(String(d.mxrJson ?? ''));
          }
        } else if (d.type === 'ERROR') {
          const msg = String(d.message ?? 'Unknown worklet error');
          this.onError?.(msg);
          reject(new Error(msg));
        }
      };

      node.port.postMessage(
        {
          type: 'INIT',
          wasmBytes,
          cmdSab,
          telemSab,
          initialMxrJson: JSON.stringify(scene)
        },
        [wasmBytes]
      );
    });

    await ctx.resume();
    this.audioCtx = ctx;
    this.workletNode = node;

    while (this.pendingRegistrations.length > 0) {
      const fn = this.pendingRegistrations.shift();
      fn?.();
    }
  }

  async stop(): Promise<void> {
    if (this.audioCtx && this.audioCtx.state === 'running') {
      await this.audioCtx.suspend();
    }
  }

  registerStandaloneWasmPlugin(manifest: MxPluginManifest, wasmBytes: ArrayBuffer): void {
    this.customManifests.set(manifest.moduleTypeId, manifest);
    const send = () => {
      const copy = wasmBytes.slice(0);
      this.workletNode?.port.postMessage(
        {
          type: 'REGISTER_WASM_PLUGIN',
          manifest,
          wasmBytes: copy
        },
        [copy]
      );
    };
    if (this.workletNode) send();
    else this.pendingRegistrations.push(send);
  }

  registerFaustModule(compiled: CompiledFaustModule): void {
    this.customManifests.set(compiled.manifest.moduleTypeId, compiled.manifest);
    const send = () => {
      const copy = compiled.wasmBytes.buffer.slice(
        compiled.wasmBytes.byteOffset,
        compiled.wasmBytes.byteOffset + compiled.wasmBytes.byteLength
      ) as ArrayBuffer;
      this.workletNode?.port.postMessage(
        {
          type: 'REGISTER_FAUST_PLUGIN',
          manifest: compiled.manifest,
          wasmBytes: copy,
          compiledModule: compiled.compiledModule,
          meta: compiled.meta,
          paramBindings: compiled.paramBindings
        },
        [copy]
      );
    };
    if (this.workletNode) send();
    else this.pendingRegistrations.push(send);
  }

  addNode(scene: MxrScene, id: string, typeId: string): void {
    this.indexSceneParams(scene);
    this.workletNode?.port.postMessage({ type: 'ADD_NODE', id, typeId });
  }

  removeNode(scene: MxrScene, id: string): void {
    this.indexSceneParams(scene);
    this.workletNode?.port.postMessage({ type: 'REMOVE_NODE', id });
  }

  setParam(nodeId: string, paramId: string, normalized: number): void {
    const slot = this.paramIndexMap.get(`${nodeId}.${paramId}`);
    if (!slot || !this.cmdWriter) return;
    this.cmdWriter.pushSetParam(slot.nodeIdx, slot.paramIdx, Math.max(0, Math.min(1, normalized)));
  }

  setSeqStep(nodeId: string, row: number, step: number, state: number): void {
    const nodeIdx = this.nodeIndexMap.get(nodeId);
    if (nodeIdx === undefined || !this.cmdWriter) return;
    this.cmdWriter.pushSetSeqStep(nodeIdx, row, step, state);
  }

  setSeqLink(fromNode: string, toNode: string, mode: 0 | 1 | 2): void {
    this.workletNode?.port.postMessage({
      type: 'SET_SEQ_LINK',
      fromNode,
      toNode,
      mode
    });
  }

  loadOneshotSample(nodeId: string, samples: Float32Array): void {
    const send = () => {
      const copy = new Float32Array(samples);
      this.workletNode?.port.postMessage(
        { type: 'LOAD_SAMPLE', nodeId, samples: copy },
        [copy.buffer]
      );
    };
    if (this.workletNode) send();
    else this.pendingRegistrations.push(send);
  }

  loadOneshotSampleSlot(
    nodeId: string,
    slotIndex: number,
    totalSlots: number,
    samples: Float32Array
  ): void {
    const send = () => {
      const copy = new Float32Array(samples);
      this.workletNode?.port.postMessage(
        { type: 'LOAD_SAMPLE_SLOT', nodeId, slotIndex, totalSlots, samples: copy },
        [copy.buffer]
      );
    };
    if (this.workletNode) send();
    else this.pendingRegistrations.push(send);
  }

  clearOneshotSample(nodeId: string): void {
    const send = () => {
      this.workletNode?.port.postMessage({ type: 'CLEAR_SAMPLE', nodeId });
    };
    if (this.workletNode) send();
    else this.pendingRegistrations.push(send);
  }

  stopAudition(): void {
    const src = this.activeAuditionSource;
    const gain = this.activeAuditionGain;
    this.activeAuditionSource = null;
    this.activeAuditionGain = null;
    if (src) {
      src.onended = null;
      try {
        src.stop();
      } catch {
        // Already stopped
      }
      try {
        src.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    }
    if (gain) {
      try {
        gain.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    }
  }

  auditionSample(samples: Float32Array, sampleRate = 48000): void {
    this.stopAudition();
    const ctx = this.audioCtx ?? (typeof AudioContext !== 'undefined' ? new AudioContext({ sampleRate }) : null);
    if (!ctx) return;
    if (!this.audioCtx) this.audioCtx = ctx;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const buf = ctx.createBuffer(1, samples.length, sampleRate);
    buf.getChannelData(0).set(samples);
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    gain.gain.value = 0.72;
    src.buffer = buf;
    src.connect(gain);
    gain.connect(ctx.destination);
    this.activeAuditionSource = src;
    this.activeAuditionGain = gain;
    src.onended = () => {
      if (this.activeAuditionSource === src) {
        this.activeAuditionSource = null;
        this.activeAuditionGain = null;
      }
      try {
        src.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
    };
    src.start();
  }

  updateSpatialSpeakerPose(
    listenerPos: [number, number, number],
    listenerFwd: [number, number, number],
    listenerUp: [number, number, number],
    speakerLPos?: [number, number, number],
    speakerRPos?: [number, number, number]
  ): void {
    if (!this.audioCtx) return;
    const t = this.audioCtx.currentTime;
    const listener = this.audioCtx.listener;
    if (listener.positionX) {
      listener.positionX.setTargetAtTime(listenerPos[0], t, 0.015);
      listener.positionY.setTargetAtTime(listenerPos[1], t, 0.015);
      listener.positionZ.setTargetAtTime(listenerPos[2], t, 0.015);
      listener.forwardX.setTargetAtTime(listenerFwd[0], t, 0.015);
      listener.forwardY.setTargetAtTime(listenerFwd[1], t, 0.015);
      listener.forwardZ.setTargetAtTime(listenerFwd[2], t, 0.015);
      listener.upX.setTargetAtTime(listenerUp[0], t, 0.015);
      listener.upY.setTargetAtTime(listenerUp[1], t, 0.015);
      listener.upZ.setTargetAtTime(listenerUp[2], t, 0.015);
    }
    if (speakerLPos && this.pannerL) {
      this.pannerL.positionX.setTargetAtTime(speakerLPos[0], t, 0.015);
      this.pannerL.positionY.setTargetAtTime(speakerLPos[1], t, 0.015);
      this.pannerL.positionZ.setTargetAtTime(speakerLPos[2], t, 0.015);
    }
    if (speakerRPos && this.pannerR) {
      this.pannerR.positionX.setTargetAtTime(speakerRPos[0], t, 0.015);
      this.pannerR.positionY.setTargetAtTime(speakerRPos[1], t, 0.015);
      this.pannerR.positionZ.setTargetAtTime(speakerRPos[2], t, 0.015);
    }
  }

  morph1D(t: number): void {
    this.cmdWriter?.pushMorph1D(t);
  }

  morph3D(x: number, y: number, z: number): void {
    this.cmdWriter?.pushMorph3D(x, y, z);
  }

  loadScene(scene: MxrScene): void {
    this.indexSceneParams(scene);
    this.workletNode?.port.postMessage({
      type: 'LOAD_MXR',
      mxrJson: JSON.stringify(scene)
    });
  }

  panic(scene: MxrScene): void {
    // Re-instantiates clean DSP node states & clears delay/reverb/envelope buffers while preserving patch
    this.loadScene(scene);
  }

  connectCable(
    cableId: string,
    fromNode: string,
    fromPort: string,
    toNode: string,
    toPort: string,
    polyChannels = 1
  ): void {
    this.workletNode?.port.postMessage({
      type: 'CONNECT',
      cableId,
      fromNode,
      fromPort,
      toNode,
      toPort,
      polyChannels
    });
  }

  disconnectCable(cableId: string): void {
    this.workletNode?.port.postMessage({
      type: 'DISCONNECT',
      cableId
    });
  }

  setMasterOutput(nodeId: string, portL: string, portR: string): void {
    this.workletNode?.port.postMessage({
      type: 'SET_MASTER',
      nodeId,
      portL,
      portR
    });
  }

  exportMxrJson(): Promise<string> {
    if (!this.workletNode) return Promise.resolve('');
    const requestId = this.exportSeq++;
    return new Promise((resolve) => {
      this.pendingExports.set(requestId, resolve);
      this.workletNode!.port.postMessage({ type: 'EXPORT_MXR', requestId });
    });
  }

  readTelemetry(out: TelemetryFrame): boolean {
    if (!this.running || !this.telemReader) return false;
    return this.telemReader.read(out);
  }
}
