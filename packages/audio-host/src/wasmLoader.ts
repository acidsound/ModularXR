import type { MxPluginManifest } from '@modularxr/plugin-sdk';
import {
  ExternalPluginHostBridge,
  serializeManifestForCore
} from './pluginHost.js';

export interface DspWasmExports {
  memory: WebAssembly.Memory;
  mx_alloc(bytes: number): number;
  mx_free(ptr: number): void;
  mx_graph_create(sampleRate: number): number;
  mx_graph_destroy(graphPtr: number): void;
  mx_graph_load_mxr(graphPtr: number, jsonPtr: number, jsonLen: number): number;
  mx_graph_export_mxr(graphPtr: number, outLenPtr: number): number;
  mx_graph_register_ext_module(
    graphPtr: number,
    typePtr: number,
    hpWidth: number,
    portCsvPtr: number,
    paramCsvPtr: number
  ): number;
  mx_graph_add_node(graphPtr: number, idPtr: number, typePtr: number): number;
  mx_graph_remove_node(graphPtr: number, idPtr: number): number;
  mx_graph_set_master_output(
    graphPtr: number,
    nodeIdPtr: number,
    portLPtr: number,
    portRPtr: number
  ): void;
  mx_graph_connect(
    graphPtr: number,
    cableIdPtr: number,
    fromNodePtr: number,
    fromPortPtr: number,
    toNodePtr: number,
    toPortPtr: number,
    polyChannels: number
  ): number;
  mx_graph_disconnect(graphPtr: number, cableIdPtr: number): number;
  mx_graph_set_param(
    graphPtr: number,
    nodeIdx: number,
    paramIdx: number,
    norm: number,
    immediate: number
  ): number;
  mx_graph_set_param_by_id(
    graphPtr: number,
    nodeIdPtr: number,
    paramIdPtr: number,
    norm: number,
    immediate: number
  ): number;
  mx_graph_load_sample(
    graphPtr: number,
    nodeIdPtr: number,
    pcmPtr: number,
    length: number
  ): number;
  mx_graph_load_sample_slot(
    graphPtr: number,
    nodeIdPtr: number,
    slotIdx: number,
    totalSlots: number,
    pcmPtr: number,
    length: number
  ): number;
  mx_graph_clear_sample(graphPtr: number, nodeIdPtr: number): number;
  mx_graph_set_seq_cell(
    graphPtr: number,
    nodeIdx: number,
    row: number,
    step: number,
    state: number
  ): number;
  mx_graph_set_seq_link(
    graphPtr: number,
    fromNodePtr: number,
    toNodePtr: number,
    mode: number
  ): number;
  mx_graph_morph_1d(graphPtr: number, t: number): void;
  mx_graph_morph_3d(graphPtr: number, x: number, y: number, z: number): void;
  mx_graph_feedback_scc_count(graphPtr: number): number;
  mx_graph_process(graphPtr: number, outLPtr: number, outRPtr: number, numFrames: number): void;
  mx_get_telemetry_ptr(): number;
  mx_get_telemetry_bytes(): number;
}

function encodeUtf8(str: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str);
  }
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    bytes[i] = str.charCodeAt(i) & 0x7f;
  }
  return bytes;
}

function decodeUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder().decode(bytes);
  }
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i]!);
  }
  return out;
}

function readCString(mem: ArrayBuffer, ptr: number): string {
  const u8 = new Uint8Array(mem, ptr);
  let len = 0;
  while (len < 256 && u8[len] !== 0) len++;
  return decodeUtf8(u8.subarray(0, len));
}

export function buildWasmImportObject(
  extBridge?: ExternalPluginHostBridge,
  getMemory?: () => WebAssembly.Memory | null
): WebAssembly.Imports {
  const noop = () => 0;
  return {
    wasi_snapshot_preview1: {
      fd_close: noop,
      fd_write: noop,
      fd_seek: noop,
      fd_read: noop,
      environ_sizes_get: noop,
      environ_get: noop,
      clock_time_get: noop,
      proc_exit: () => {
        throw new Error('WASM proc_exit invoked');
      },
      args_sizes_get: noop,
      args_get: noop
    },
    env: {
      emscripten_notify_memory_growth: () => {},
      mx_host_ext_create: (typePtr: number, sampleRate: number) => {
        const mem = getMemory?.();
        if (!extBridge || !mem) return 0;
        const typeId = readCString(mem.buffer, typePtr);
        return extBridge.createInstance(typeId, sampleRate);
      },
      mx_host_ext_destroy: (extId: number) => {
        extBridge?.destroyInstance(extId);
      },
      mx_host_ext_reset: (extId: number) => {
        extBridge?.resetInstance(extId);
      },
      mx_host_ext_set_param: (extId: number, paramIdx: number, norm: number) => {
        extBridge?.setParam(extId, paramIdx, norm);
      },
      mx_host_ext_process: (
        extId: number,
        inPtr: number,
        outPtr: number,
        numIn: number,
        numOut: number,
        numFrames: number
      ) => {
        const mem = getMemory?.();
        if (!extBridge || !mem) return;
        const buf = mem.buffer;
        const flatIn = new Float32Array(buf, inPtr, Math.max(1, numIn) * numFrames);
        const flatOut = new Float32Array(buf, outPtr, Math.max(1, numOut) * numFrames);
        extBridge.process(extId, flatIn, flatOut, numIn, numOut, numFrames);
      }
    }
  };
}

export class DspWasmInstance {
  readonly exports: DspWasmExports;
  readonly graphPtr: number;
  readonly extBridge: ExternalPluginHostBridge;
  private outLPtr: number;
  private outRPtr: number;
  private maxFrames: number;

  constructor(
    instance: WebAssembly.Instance,
    extBridge: ExternalPluginHostBridge,
    sampleRate = 48000,
    maxFrames = 512
  ) {
    this.exports = instance.exports as unknown as DspWasmExports;
    this.extBridge = extBridge;
    this.graphPtr = this.exports.mx_graph_create(sampleRate);
    this.maxFrames = maxFrames;
    this.outLPtr = this.exports.mx_alloc(maxFrames * 4);
    this.outRPtr = this.exports.mx_alloc(maxFrames * 4);
  }

  private withCString<T>(text: string, fn: (ptr: number, len: number) => T): T {
    const encoded = encodeUtf8(text);
    const ptr = this.exports.mx_alloc(encoded.length + 1);
    const u8 = new Uint8Array(this.exports.memory.buffer);
    u8.set(encoded, ptr);
    u8[ptr + encoded.length] = 0;
    try {
      return fn(ptr, encoded.length);
    } finally {
      this.exports.mx_free(ptr);
    }
  }

  loadMxrJson(json: string): boolean {
    return this.withCString(
      json,
      (ptr, len) => this.exports.mx_graph_load_mxr(this.graphPtr, ptr, len) !== 0
    );
  }

  exportMxrJson(): string {
    const lenPtr = this.exports.mx_alloc(4);
    try {
      const strPtr = this.exports.mx_graph_export_mxr(this.graphPtr, lenPtr);
      if (!strPtr) return '';
      const len = new Uint32Array(this.exports.memory.buffer, lenPtr, 1)[0] ?? 0;
      const bytes = new Uint8Array(this.exports.memory.buffer, strPtr, len);
      return decodeUtf8(bytes);
    } finally {
      this.exports.mx_free(lenPtr);
    }
  }

  registerExternalModule(manifest: MxPluginManifest): boolean {
    const { portCsv, paramCsv } = serializeManifestForCore(manifest);
    return this.withCString(manifest.moduleTypeId, (tPtr) =>
      this.withCString(portCsv, (ptPtr) =>
        this.withCString(paramCsv, (prPtr) =>
          this.exports.mx_graph_register_ext_module(
            this.graphPtr,
            tPtr,
            manifest.hpWidth,
            ptPtr,
            prPtr
          ) !== 0
        )
      )
    );
  }

  addNode(id: string, typeId: string): number {
    return this.withCString(id, (idPtr) =>
      this.withCString(typeId, (tPtr) =>
        this.exports.mx_graph_add_node(this.graphPtr, idPtr, tPtr)
      )
    );
  }

  removeNode(id: string): boolean {
    return this.withCString(
      id,
      (idPtr) => this.exports.mx_graph_remove_node(this.graphPtr, idPtr) !== 0
    );
  }

  setMasterOutput(nodeId: string, portL: string, portR: string): void {
    this.withCString(nodeId, (nPtr) =>
      this.withCString(portL, (lPtr) =>
        this.withCString(portR, (rPtr) => {
          this.exports.mx_graph_set_master_output(this.graphPtr, nPtr, lPtr, rPtr);
        })
      )
    );
  }

  connect(
    cableId: string,
    fromNode: string,
    fromPort: string,
    toNode: string,
    toPort: string,
    polyChannels = 1
  ): boolean {
    return this.withCString(cableId, (cPtr) =>
      this.withCString(fromNode, (fnPtr) =>
        this.withCString(fromPort, (fpPtr) =>
          this.withCString(toNode, (tnPtr) =>
            this.withCString(toPort, (tpPtr) =>
              this.exports.mx_graph_connect(
                this.graphPtr,
                cPtr,
                fnPtr,
                fpPtr,
                tnPtr,
                tpPtr,
                polyChannels
              ) !== 0
            )
          )
        )
      )
    );
  }

  disconnect(cableId: string): boolean {
    return this.withCString(
      cableId,
      (cPtr) => this.exports.mx_graph_disconnect(this.graphPtr, cPtr) !== 0
    );
  }

  setParamByIndex(nodeIdx: number, paramIdx: number, norm: number, immediate = false): boolean {
    return (
      this.exports.mx_graph_set_param(this.graphPtr, nodeIdx, paramIdx, norm, immediate ? 1 : 0) !== 0
    );
  }

  setParamById(nodeId: string, paramId: string, norm: number, immediate = false): boolean {
    return this.withCString(nodeId, (nPtr) =>
      this.withCString(paramId, (pPtr) =>
        this.exports.mx_graph_set_param_by_id(
          this.graphPtr,
          nPtr,
          pPtr,
          norm,
          immediate ? 1 : 0
        ) !== 0
      )
    );
  }

  loadOneshotSample(nodeId: string, samples: Float32Array): boolean {
    const ptr = this.exports.mx_alloc(samples.length * 4);
    new Float32Array(this.exports.memory.buffer, ptr, samples.length).set(samples);
    try {
      return this.withCString(
        nodeId,
        (nPtr) =>
          this.exports.mx_graph_load_sample(this.graphPtr, nPtr, ptr, samples.length) !== 0
      );
    } finally {
      this.exports.mx_free(ptr);
    }
  }

  loadOneshotSampleSlot(
    nodeId: string,
    slotIndex: number,
    totalSlots: number,
    samples: Float32Array
  ): boolean {
    const ptr = samples.length > 0 ? this.exports.mx_alloc(samples.length * 4) : 0;
    if (ptr && samples.length > 0) {
      new Float32Array(this.exports.memory.buffer, ptr, samples.length).set(samples);
    }
    try {
      return this.withCString(
        nodeId,
        (nPtr) =>
          this.exports.mx_graph_load_sample_slot(
            this.graphPtr,
            nPtr,
            slotIndex,
            totalSlots,
            ptr,
            samples.length
          ) !== 0
      );
    } finally {
      if (ptr) this.exports.mx_free(ptr);
    }
  }

  clearOneshotSample(nodeId: string): boolean {
    return this.withCString(
      nodeId,
      (nPtr) => this.exports.mx_graph_clear_sample(this.graphPtr, nPtr) !== 0
    );
  }

  setSeqCell(nodeIdx: number, row: number, step: number, state: number): boolean {
    return this.exports.mx_graph_set_seq_cell(this.graphPtr, nodeIdx, row, step, state) !== 0;
  }

  setSeqLink(fromNode: string, toNode: string, mode: 0 | 1 | 2): boolean {
    return this.withCString(fromNode, (fPtr) =>
      this.withCString(toNode, (tPtr) =>
        this.exports.mx_graph_set_seq_link(this.graphPtr, fPtr, tPtr, mode) !== 0
      )
    );
  }

  morph1D(t: number): void {
    this.exports.mx_graph_morph_1d(this.graphPtr, t);
  }

  morph3D(x: number, y: number, z: number): void {
    this.exports.mx_graph_morph_3d(this.graphPtr, x, y, z);
  }

  feedbackSccCount(): number {
    return this.exports.mx_graph_feedback_scc_count(this.graphPtr);
  }

  process(numFrames: number): { left: Float32Array; right: Float32Array } {
    if (numFrames > this.maxFrames) {
      this.exports.mx_free(this.outLPtr);
      this.exports.mx_free(this.outRPtr);
      this.maxFrames = numFrames;
      this.outLPtr = this.exports.mx_alloc(numFrames * 4);
      this.outRPtr = this.exports.mx_alloc(numFrames * 4);
    }
    this.exports.mx_graph_process(this.graphPtr, this.outLPtr, this.outRPtr, numFrames);
    const buf = this.exports.memory.buffer;
    return {
      left: new Float32Array(buf, this.outLPtr, numFrames),
      right: new Float32Array(buf, this.outRPtr, numFrames)
    };
  }

  getTelemetryByteOffset(): number {
    return this.exports.mx_get_telemetry_ptr();
  }

  getTelemetryByteLength(): number {
    return this.exports.mx_get_telemetry_bytes();
  }

  destroy(): void {
    this.exports.mx_free(this.outLPtr);
    this.exports.mx_free(this.outRPtr);
    this.exports.mx_graph_destroy(this.graphPtr);
  }
}

export async function instantiateDspWasm(
  wasmSource: BufferSource | WebAssembly.Module,
  sampleRate = 48000,
  extBridge = new ExternalPluginHostBridge()
): Promise<DspWasmInstance> {
  let instanceRef: WebAssembly.Instance | null = null;
  const imports = buildWasmImportObject(
    extBridge,
    () => (instanceRef ? (instanceRef.exports as unknown as DspWasmExports).memory : null)
  );
  const instance =
    wasmSource instanceof WebAssembly.Module
      ? await WebAssembly.instantiate(wasmSource, imports)
      : (await WebAssembly.instantiate(wasmSource, imports)).instance;
  instanceRef = instance;
  return new DspWasmInstance(instance, extBridge, sampleRate);
}
