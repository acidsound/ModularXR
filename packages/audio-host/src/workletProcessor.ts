import type { MxPluginManifest } from '@modularxr/plugin-sdk';
import type {
  FaustDspMetaJson,
  RegisteredFaustParamBinding
} from './pluginHost.js';
import {
  CMD_OP_MORPH_1D,
  CMD_OP_MORPH_3D,
  CMD_OP_SET_PARAM,
  CMD_OP_SET_SEQ_STEP,
  CommandRingReader,
  TelemetrySharedWriter
} from './sabRings.js';
import { DspWasmInstance, instantiateDspWasm } from './wasmLoader.js';

declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor();
  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>
  ): boolean;
}

declare function registerProcessor(
  name: string,
  processorCtor: new () => AudioWorkletProcessor
): void;

declare const sampleRate: number;

type WorkletInboundMessage =
  | {
      type: 'INIT';
      wasmBytes: ArrayBuffer;
      cmdSab: SharedArrayBuffer;
      telemSab: SharedArrayBuffer;
      initialMxrJson: string;
    }
  | {
      type: 'LOAD_MXR';
      mxrJson: string;
    }
  | {
      type: 'REGISTER_WASM_PLUGIN';
      manifest: MxPluginManifest;
      wasmBytes: ArrayBuffer;
    }
  | {
      type: 'REGISTER_FAUST_PLUGIN';
      manifest: MxPluginManifest;
      wasmBytes: ArrayBuffer;
      compiledModule?: WebAssembly.Module;
      meta: FaustDspMetaJson;
      paramBindings: RegisteredFaustParamBinding[];
    }
  | {
      type: 'ADD_NODE';
      id: string;
      typeId: string;
    }
  | {
      type: 'REMOVE_NODE';
      id: string;
    }
  | {
      type: 'CONNECT';
      cableId: string;
      fromNode: string;
      fromPort: string;
      toNode: string;
      toPort: string;
      polyChannels: number;
    }
  | {
      type: 'DISCONNECT';
      cableId: string;
    }
  | {
      type: 'SET_MASTER';
      nodeId: string;
      portL: string;
      portR: string;
    }
  | {
      type: 'SET_SEQ_LINK';
      fromNode: string;
      toNode: string;
      mode: 0 | 1 | 2;
    }
  | {
      type: 'LOAD_SAMPLE';
      nodeId: string;
      samples: Float32Array;
    }
  | {
      type: 'LOAD_SAMPLE_SLOT';
      nodeId: string;
      slotIndex: number;
      totalSlots: number;
      samples: Float32Array;
    }
  | {
      type: 'CLEAR_SAMPLE';
      nodeId: string;
    }
  | {
      type: 'EXPORT_MXR';
      requestId: number;
    };

class ModularAudioWorkletProcessor extends AudioWorkletProcessor {
  private dsp: DspWasmInstance | null = null;
  private cmdReader: CommandRingReader | null = null;
  private telemWriter: TelemetrySharedWriter | null = null;

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<WorkletInboundMessage>) => {
      void this.handleMessage(event.data);
    };
  }

  private async handleMessage(msg: WorkletInboundMessage): Promise<void> {
    try {
      if (msg.type === 'INIT') {
        this.cmdReader = new CommandRingReader(msg.cmdSab);
        this.telemWriter = new TelemetrySharedWriter(msg.telemSab);
        this.dsp = await instantiateDspWasm(msg.wasmBytes, sampleRate || 48000);
        const loaded = this.dsp.loadMxrJson(msg.initialMxrJson);
        this.port.postMessage({
          type: 'READY',
          loaded,
          feedbackSccs: this.dsp.feedbackSccCount()
        });
      } else if (msg.type === 'LOAD_MXR' && this.dsp) {
        const loaded = this.dsp.loadMxrJson(msg.mxrJson);
        this.port.postMessage({
          type: 'SCENE_LOADED',
          loaded,
          feedbackSccs: this.dsp.feedbackSccCount()
        });
      } else if (msg.type === 'REGISTER_WASM_PLUGIN' && this.dsp) {
        const mod = await WebAssembly.compile(msg.wasmBytes);
        this.dsp.extBridge.registerStandaloneWasm(msg.manifest, mod);
        const ok = this.dsp.registerExternalModule(msg.manifest);
        this.port.postMessage({
          type: 'PLUGIN_REGISTERED',
          typeId: msg.manifest.moduleTypeId,
          ok
        });
      } else if (msg.type === 'REGISTER_FAUST_PLUGIN' && this.dsp) {
        const mod =
          msg.compiledModule ?? (await WebAssembly.compile(msg.wasmBytes));
        this.dsp.extBridge.registerFaustWasm(
          msg.manifest,
          mod,
          msg.meta,
          msg.paramBindings
        );
        const ok = this.dsp.registerExternalModule(msg.manifest);
        this.port.postMessage({
          type: 'PLUGIN_REGISTERED',
          typeId: msg.manifest.moduleTypeId,
          ok
        });
      } else if (msg.type === 'ADD_NODE' && this.dsp) {
        const idx = this.dsp.addNode(msg.id, msg.typeId);
        this.port.postMessage({
          type: 'TOPOLOGY_CHANGED',
          ok: idx >= 0,
          feedbackSccs: this.dsp.feedbackSccCount()
        });
      } else if (msg.type === 'REMOVE_NODE' && this.dsp) {
        const ok = this.dsp.removeNode(msg.id);
        this.port.postMessage({
          type: 'TOPOLOGY_CHANGED',
          ok,
          feedbackSccs: this.dsp.feedbackSccCount()
        });
      } else if (msg.type === 'CONNECT' && this.dsp) {
        const ok = this.dsp.connect(
          msg.cableId,
          msg.fromNode,
          msg.fromPort,
          msg.toNode,
          msg.toPort,
          msg.polyChannels
        );
        this.port.postMessage({
          type: 'TOPOLOGY_CHANGED',
          ok,
          feedbackSccs: this.dsp.feedbackSccCount()
        });
      } else if (msg.type === 'DISCONNECT' && this.dsp) {
        const ok = this.dsp.disconnect(msg.cableId);
        this.port.postMessage({
          type: 'TOPOLOGY_CHANGED',
          ok,
          feedbackSccs: this.dsp.feedbackSccCount()
        });
      } else if (msg.type === 'SET_MASTER' && this.dsp) {
        this.dsp.setMasterOutput(msg.nodeId, msg.portL, msg.portR);
      } else if (msg.type === 'SET_SEQ_LINK' && this.dsp) {
        this.dsp.setSeqLink(msg.fromNode, msg.toNode, msg.mode);
      } else if (msg.type === 'LOAD_SAMPLE' && this.dsp) {
        this.dsp.loadOneshotSample(msg.nodeId, msg.samples);
      } else if (msg.type === 'LOAD_SAMPLE_SLOT' && this.dsp) {
        this.dsp.loadOneshotSampleSlot(msg.nodeId, msg.slotIndex, msg.totalSlots, msg.samples);
      } else if (msg.type === 'CLEAR_SAMPLE' && this.dsp) {
        this.dsp.clearOneshotSample(msg.nodeId);
      } else if (msg.type === 'EXPORT_MXR' && this.dsp) {
        this.port.postMessage({
          type: 'MXR_EXPORTED',
          requestId: msg.requestId,
          mxrJson: this.dsp.exportMxrJson()
        });
      }
    } catch (err) {
      this.port.postMessage({
        type: 'ERROR',
        message: err instanceof Error ? err.message : String(err)
      });
    }
  }

  override process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const outBus = outputs[0];
    if (!outBus || outBus.length === 0) return true;

    const chL = outBus[0]!;
    const chR = outBus[1] ?? outBus[0]!;

    if (!this.dsp) {
      chL.fill(0);
      if (outBus[1]) chR.fill(0);
      return true;
    }

    if (this.cmdReader) {
      const dsp = this.dsp;
      this.cmdReader.drain((op, u0, u1, f0, f1, f2) => {
        if (op === CMD_OP_SET_PARAM) {
          dsp.setParamByIndex(u0, u1, f0, false);
        } else if (op === CMD_OP_MORPH_1D) {
          dsp.morph1D(f0);
        } else if (op === CMD_OP_MORPH_3D) {
          dsp.morph3D(f0, f1, f2);
        } else if (op === CMD_OP_SET_SEQ_STEP) {
          const row = (u1 >>> 16) & 0xff;
          const step = (u1 >>> 8) & 0xff;
          const state = u1 & 0xff;
          dsp.setSeqCell(u0, row, step, state);
        }
      });
    }

    const numFrames = chL.length;
    const { left, right } = this.dsp.process(numFrames);
    chL.set(left);
    if (outBus[1]) {
      chR.set(right);
    }

    if (this.telemWriter) {
      this.telemWriter.publishFromWasmMemory(
        this.dsp.exports.memory.buffer,
        this.dsp.getTelemetryByteOffset()
      );
    }

    return true;
  }
}

registerProcessor('modularxr-processor', ModularAudioWorkletProcessor);
