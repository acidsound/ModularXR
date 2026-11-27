import type {
  MxManifestParam,
  MxPluginManifest
} from '@modularxr/plugin-sdk';

// AudioWorklet modules run unbundled in browser AudioWorkletGlobalScope:
// keep runtime constants self-contained (zero bare-specifier runtime imports).
const MX_AUDIO_NOMINAL_V = 5.0;

export interface StandalonePluginWasmExports {
  memory: WebAssembly.Memory;
  mx_plugin_abi_version(): number;
  mx_plugin_create(sampleRate: number): number;
  mx_plugin_destroy(instancePtr: number): void;
  mx_plugin_reset?(instancePtr: number): void;
  mx_plugin_set_param(instancePtr: number, paramIdx: number, norm: number): void;
  mx_plugin_process(
    instancePtr: number,
    flatInputsPtr: number,
    flatOutputsPtr: number,
    numInputs: number,
    numOutputs: number,
    numFrames: number
  ): void;
  mx_alloc?(bytes: number): number;
  mx_free?(ptr: number): void;
  malloc?(bytes: number): number;
  free?(ptr: number): void;
}

export interface FaustDspMetaJson {
  name?: string;
  size: number;
  inputs: number;
  outputs: number;
  compile_options?: string;
  ui?: unknown[];
}

export interface RegisteredFaustParamBinding {
  index: number;
  min: number;
  max: number;
  stepCount?: number;
}

interface ExtRuntimeInstance {
  destroy(): void;
  reset(): void;
  setParam(paramIdx: number, norm: number): void;
  process(
    flatInputs: Float32Array,
    flatOutputs: Float32Array,
    numInputs: number,
    numOutputs: number,
    numFrames: number
  ): void;
}

type ExtFactory = (sampleRate: number) => ExtRuntimeInstance;

function align16(n: number): number {
  return (n + 15) & ~15;
}

function buildStandalonePluginImports(): WebAssembly.Imports {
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
      proc_exit: noop
    },
    env: {
      emscripten_notify_memory_growth: () => {}
    }
  };
}

function buildFaustMathImports(memory: WebAssembly.Memory): WebAssembly.Imports {
  return {
    env: {
      memory,
      memoryBase: 0,
      tableBase: 0,
      _abs: Math.abs,
      _acosf: Math.acos,
      _asinf: Math.asin,
      _atanf: Math.atan,
      _atan2f: Math.atan2,
      _ceilf: Math.ceil,
      _cosf: Math.cos,
      _expf: Math.exp,
      _floorf: Math.floor,
      _fmodf: (x: number, y: number) => x % y,
      _logf: Math.log,
      _log10f: Math.log10,
      _max_f: Math.max,
      _min_f: Math.min,
      _remainderf: (x: number, y: number) => x - Math.round(x / y) * y,
      _powf: Math.pow,
      _roundf: Math.round,
      _sinf: Math.sin,
      _sqrtf: Math.sqrt,
      _tanf: Math.tan,
      _acoshf: Math.acosh,
      _asinhf: Math.asinh,
      _atanhf: Math.atanh,
      _coshf: Math.cosh,
      _sinhf: Math.sinh,
      _tanhf: Math.tanh,
      _isnanf: Number.isNaN,
      _isinff: (x: number) => !Number.isFinite(x),
      _copysignf: (x: number, y: number) => (Math.sign(x) === Math.sign(y) ? x : -x),
      _acos: Math.acos,
      _asin: Math.asin,
      _atan: Math.atan,
      _atan2: Math.atan2,
      _ceil: Math.ceil,
      _cos: Math.cos,
      _exp: Math.exp,
      _floor: Math.floor,
      _fmod: (x: number, y: number) => x % y,
      _log: Math.log,
      _log10: Math.log10,
      _max_: Math.max,
      _min_: Math.min,
      _remainder: (x: number, y: number) => x - Math.round(x / y) * y,
      _pow: Math.pow,
      _round: Math.round,
      _sin: Math.sin,
      _sqrt: Math.sqrt,
      _tan: Math.tan,
      _acosh: Math.acosh,
      _asinh: Math.asinh,
      _atanh: Math.atanh,
      _cosh: Math.cosh,
      _sinh: Math.sinh,
      _tanh: Math.tanh,
      _isnan: Number.isNaN,
      _isinf: (x: number) => !Number.isFinite(x),
      _copysign: (x: number, y: number) => (Math.sign(x) === Math.sign(y) ? x : -x),
      table: new WebAssembly.Table({ initial: 0, element: 'anyfunc' })
    }
  };
}

export class ExternalPluginHostBridge {
  private readonly factories = new Map<string, ExtFactory>();
  private readonly instances = new Map<number, ExtRuntimeInstance>();
  private nextId = 1;

  registerStandaloneWasm(
    manifest: MxPluginManifest,
    compiledModule: WebAssembly.Module
  ): void {
    const mod = compiledModule;
    this.factories.set(manifest.moduleTypeId, (sampleRate: number) => {
      const wasmInst = new WebAssembly.Instance(mod, buildStandalonePluginImports());
      const exp = wasmInst.exports as unknown as StandalonePluginWasmExports;
      const ptr = exp.mx_plugin_create(sampleRate);

      // Reserve deterministic scratch buffers above initial heap for flat audio transfers
      let scratchInPtr = 0;
      let scratchOutPtr = 0;
      let scratchCapFloats = 0;

      const ensureScratch = (floatsIn: number, floatsOut: number) => {
        const needed = Math.max(floatsIn, floatsOut, 256);
        if (needed <= scratchCapFloats && scratchInPtr !== 0) return;
        const alloc = exp.mx_alloc ?? exp.malloc;
        const free = exp.mx_free ?? exp.free;
        if (alloc) {
          if (free && scratchInPtr) free(scratchInPtr);
          if (free && scratchOutPtr) free(scratchOutPtr);
          scratchInPtr = alloc(needed * 4);
          scratchOutPtr = alloc(needed * 4);
        } else {
          // Place scratch at top of memory page 2+ safely after growing memory
          const curPages = exp.memory.buffer.byteLength / 65536;
          if (curPages < 4) exp.memory.grow(4 - curPages);
          scratchInPtr = 196608;
          scratchOutPtr = 196608 + needed * 4;
        }
        scratchCapFloats = needed;
      };

      return {
        destroy: () => exp.mx_plugin_destroy(ptr),
        reset: () => exp.mx_plugin_reset?.(ptr),
        setParam: (paramIdx, norm) => exp.mx_plugin_set_param(ptr, paramIdx, norm),
        process: (flatIn, flatOut, numIn, numOut, numFrames) => {
          ensureScratch(numIn * numFrames, numOut * numFrames);
          const f32 = new Float32Array(exp.memory.buffer);
          if (numIn > 0) {
            f32.set(flatIn.subarray(0, numIn * numFrames), scratchInPtr >>> 2);
          }
          exp.mx_plugin_process(ptr, scratchInPtr, scratchOutPtr, numIn, numOut, numFrames);
          const f32After = new Float32Array(exp.memory.buffer);
          if (numOut > 0) {
            flatOut.set(
              f32After.subarray(scratchOutPtr >>> 2, (scratchOutPtr >>> 2) + numOut * numFrames)
            );
          }
        }
      };
    });
  }

  registerFaustWasm(
    manifest: MxPluginManifest,
    compiledModule: WebAssembly.Module,
    meta: FaustDspMetaJson,
    paramBindings: readonly RegisteredFaustParamBinding[]
  ): void {
    const mod = compiledModule;
    this.factories.set(manifest.moduleTypeId, (sampleRate: number) => {
      const maxBlock = 256;
      const inCh = Math.max(0, meta.inputs);
      const outCh = Math.max(1, meta.outputs);
      const dspPtr = 0;
      const inPtrTable = align16(meta.size + 64);
      const outPtrTable = align16(inPtrTable + Math.max(1, inCh) * 4);
      const dataStart = align16(outPtrTable + outCh * 4);
      const totalBytes = dataStart + (inCh + outCh) * maxBlock * 4 + 4096;
      const pages = Math.max(4, Math.ceil(totalBytes / 65536));

      const fallbackMemory = new WebAssembly.Memory({ initial: pages });
      const wasmInst = new WebAssembly.Instance(mod, buildFaustMathImports(fallbackMemory));
      const exp = wasmInst.exports as unknown as {
        memory?: WebAssembly.Memory;
        init(dsp: number, sr: number): void;
        instanceClear?(dsp: number): void;
        setParamValue(dsp: number, index: number, value: number): void;
        compute(dsp: number, count: number, inputsPtr: number, outputsPtr: number): void;
      };

      const activeMemory = exp.memory ?? fallbackMemory;
      const curPages = Math.floor(activeMemory.buffer.byteLength / 65536);
      if (curPages < pages) {
        activeMemory.grow(pages - curPages);
      }

      const i32 = new Int32Array(activeMemory.buffer);
      for (let c = 0; c < inCh; c++) {
        i32[(inPtrTable >>> 2) + c] = dataStart + c * maxBlock * 4;
      }
      for (let c = 0; c < outCh; c++) {
        i32[(outPtrTable >>> 2) + c] = dataStart + (inCh + c) * maxBlock * 4;
      }

      exp.init(dspPtr, sampleRate);

      return {
        destroy: () => {},
        reset: () => exp.instanceClear?.(dspPtr),
        setParam: (paramIdx, norm) => {
          const b = paramBindings[paramIdx];
          if (!b) return;
          const v =
            b.stepCount && b.stepCount >= 2
              ? norm >= 0.5
                ? b.max
                : b.min
              : b.min + (b.max - b.min) * Math.max(0, Math.min(1, norm));
          exp.setParamValue(dspPtr, b.index, v);
        },
        process: (flatIn, flatOut, numIn, numOut, numFrames) => {
          const frames = Math.min(numFrames, maxBlock);
          const f32 = new Float32Array(activeMemory.buffer);
          const copyIn = Math.min(inCh, numIn);
          for (let c = 0; c < copyIn; c++) {
            const dstBase = (dataStart + c * maxBlock * 4) >>> 2;
            const srcBase = c * numFrames;
            for (let f = 0; f < frames; f++) {
              f32[dstBase + f] = flatIn[srcBase + f]! / MX_AUDIO_NOMINAL_V;
            }
          }
          exp.compute(dspPtr, frames, inPtrTable, outPtrTable);
          const copyOut = Math.min(outCh, numOut);
          for (let c = 0; c < copyOut; c++) {
            const srcBase = (dataStart + (inCh + c) * maxBlock * 4) >>> 2;
            const dstBase = c * numFrames;
            for (let f = 0; f < frames; f++) {
              flatOut[dstBase + f] = (f32[srcBase + f] ?? 0) * MX_AUDIO_NOMINAL_V;
            }
          }
        }
      };
    });
  }

  createInstance(typeId: string, sampleRate: number): number {
    const fac = this.factories.get(typeId);
    if (!fac) return 0;
    const id = this.nextId++;
    this.instances.set(id, fac(sampleRate));
    return id;
  }

  destroyInstance(extId: number): void {
    const inst = this.instances.get(extId);
    if (inst) {
      inst.destroy();
      this.instances.delete(extId);
    }
  }

  resetInstance(extId: number): void {
    this.instances.get(extId)?.reset();
  }

  setParam(extId: number, paramIdx: number, norm: number): void {
    this.instances.get(extId)?.setParam(paramIdx, norm);
  }

  process(
    extId: number,
    flatIn: Float32Array,
    flatOut: Float32Array,
    numIn: number,
    numOut: number,
    numFrames: number
  ): void {
    this.instances.get(extId)?.process(flatIn, flatOut, numIn, numOut, numFrames);
  }
}

export function serializeManifestForCore(manifest: MxPluginManifest): {
  portCsv: string;
  paramCsv: string;
} {
  const hintCode: Record<string, number> = {
    audio: 0,
    pitch_1voct: 1,
    bipolar_cv: 2,
    unipolar_cv: 3,
    gate_trigger: 4,
    visual_cv: 5
  };
  const kindCode: Record<MxManifestParam['controlKind'], number> = {
    dial: 0,
    fader: 1,
    led_button: 2
  };
  const portCsv = manifest.ports
    .map(
      (p) =>
        `${p.id}:${p.direction === 'output' ? 1 : 0}:${hintCode[p.signalHint] ?? 0}`
    )
    .join(';');
  const paramCsv = manifest.params
    .map(
      (p) =>
        `${p.id}:${kindCode[p.controlKind] ?? 0}:${p.defaultValue}`
    )
    .join(';');
  return { portCsv, paramCsv };
}
