import {
  MX_ABI_VERSION,
  validatePluginManifest,
  type MxManifestParam,
  type MxManifestPort,
  type MxPluginManifest
} from '@modularxr/plugin-sdk';
import type {
  FaustDspMetaJson,
  RegisteredFaustParamBinding
} from './pluginHost.js';

export interface CompiledFaustModule {
  manifest: MxPluginManifest;
  compiledModule: WebAssembly.Module;
  wasmBytes: Uint8Array;
  meta: FaustDspMetaJson;
  paramBindings: RegisteredFaustParamBinding[];
}

interface RawFaustUiItem {
  type: string;
  label: string;
  address?: string;
  index?: number;
  init?: number;
  min?: number;
  max?: number;
  items?: RawFaustUiItem[];
}

function flattenFaustUiItems(items: RawFaustUiItem[] | undefined): RawFaustUiItem[] {
  if (!items) return [];
  const out: RawFaustUiItem[] = [];
  for (const item of items) {
    if (item.items && item.items.length > 0) {
      out.push(...flattenFaustUiItems(item.items));
    } else if (typeof item.index === 'number') {
      out.push(item);
    }
  }
  return out;
}

function sanitizeId(raw: string, fallback: string): string {
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || fallback;
}

export function buildManifestFromFaustMeta(
  moduleTypeId: string,
  hpWidth: number,
  meta: FaustDspMetaJson
): { manifest: MxPluginManifest; paramBindings: RegisteredFaustParamBinding[] } {
  const ports: MxManifestPort[] = [];
  const numIn = Math.max(0, meta.inputs);
  const numOut = Math.max(1, meta.outputs);

  for (let i = 0; i < numIn; i++) {
    ports.push({
      id: numIn === 1 ? 'in' : `in_${i + 1}`,
      label: numIn === 1 ? 'IN' : `IN ${i + 1}`,
      direction: 'input',
      signalHint: 'audio',
      panelXMm: 16 + i * 40,
      panelYMm: 30,
      defaultValue: 0
    });
  }
  for (let o = 0; o < numOut; o++) {
    ports.push({
      id: numOut === 1 ? 'out' : `out_${o + 1}`,
      label: numOut === 1 ? 'OUT' : `OUT ${o + 1}`,
      direction: 'output',
      signalHint: 'audio',
      panelXMm: 16 + o * 40,
      panelYMm: 72,
      defaultValue: 0
    });
  }

  const rawParams = flattenFaustUiItems(meta.ui as RawFaustUiItem[] | undefined);
  const params: MxManifestParam[] = [];
  const paramBindings: RegisteredFaustParamBinding[] = [];

  rawParams.forEach((item, idx) => {
    const isButton = item.type === 'button' || item.type === 'checkbox';
    const min = typeof item.min === 'number' ? item.min : 0;
    const max = typeof item.max === 'number' && item.max > min ? item.max : min + 1;
    const init = typeof item.init === 'number' ? item.init : min;
    const normInit = Math.max(0, Math.min(1, (init - min) / (max - min)));
    const isPrimary = idx === 0 && !isButton;
    const col = idx % 2;
    const row = Math.floor(idx / 2);

    params.push({
      id: sanitizeId(item.label, `p_${idx}`),
      label: item.label.trim().toUpperCase().slice(0, 12) || `P${idx + 1}`,
      controlKind: isButton ? 'led_button' : 'dial',
      minValue: 0,
      maxValue: 1,
      defaultValue: isButton ? (init >= 0.5 ? 1 : 0) : normInit,
      ...(isButton ? { stepCount: 2, diameterMm: 22 } : { diameterMm: isPrimary ? 50 : 36, primary: isPrimary }),
      panelXMm: 34 + col * 82,
      panelYMm: 184 - row * 68
    });

    paramBindings.push({
      index: item.index ?? idx,
      min,
      max,
      ...(isButton ? { stepCount: 2 } : {})
    });
  });

  const manifest: MxPluginManifest = {
    abiVersion: MX_ABI_VERSION,
    moduleTypeId,
    hpWidth,
    panelTitle: (meta.name ?? moduleTypeId).trim().toUpperCase().slice(0, 16),
    ports,
    params
  };

  const check = validatePluginManifest(manifest);
  if (!check.valid) {
    throw new Error(`Generated FAUST manifest invalid: ${check.errors.join('; ')}`);
  }

  return { manifest, paramBindings };
}

export class FaustModuleCompiler {
  private compilerPromise: Promise<{
    createMonoDSPFactory(name: string, code: string, args: string): Promise<{
      module: WebAssembly.Module;
      code?: Uint8Array;
      json: string;
    } | null>;
    getErrorMessage(): string;
  }> | null = null;

  constructor(
    private readonly paths?: {
      jsFile: string;
      dataFile: string;
      wasmFile: string;
    }
  ) {}

  private async ensureCompiler() {
    if (!this.compilerPromise) {
      this.compilerPromise = (async () => {
        const faustPkg = (await import(
          '@grame/faustwasm/dist/esm/index.js' as string
        )) as unknown as typeof import('@grame/faustwasm');
        let faustModule;
        if (this.paths) {
          faustModule = await faustPkg.instantiateFaustModuleFromFile(
            this.paths.jsFile,
            this.paths.dataFile,
            this.paths.wasmFile
          );
        } else {
          // Node / Vitest path: locate files next to package in node_modules
          const { createRequire } = await import('node:module');
          const { dirname, resolve } = await import('node:path');
          const req = createRequire(import.meta.url);
          const entry = req.resolve('@grame/faustwasm');
          const root = resolve(dirname(entry), '../..');
          faustModule = await faustPkg.instantiateFaustModuleFromFile(
            resolve(root, 'libfaust-wasm/libfaust-wasm.js'),
            resolve(root, 'libfaust-wasm/libfaust-wasm.data'),
            resolve(root, 'libfaust-wasm/libfaust-wasm.wasm')
          );
        }
        const libFaust = new faustPkg.LibFaust(faustModule);
        return new faustPkg.FaustCompiler(libFaust);
      })();
    }
    return this.compilerPromise;
  }

  async compile(
    dspCode: string,
    moduleTypeId = 'FaustCustomDSP',
    hpWidth = 14
  ): Promise<CompiledFaustModule> {
    const compiler = await this.ensureCompiler();
    const factory = await compiler.createMonoDSPFactory(moduleTypeId, dspCode, '');
    if (!factory) {
      throw new Error(`FAUST compile failed: ${compiler.getErrorMessage()}`);
    }

    const meta = JSON.parse(factory.json) as FaustDspMetaJson;
    const { manifest, paramBindings } = buildManifestFromFaustMeta(
      moduleTypeId,
      hpWidth,
      meta
    );

    const wasmBytes = factory.code ?? new Uint8Array(0);
    return {
      manifest,
      compiledModule: factory.module,
      wasmBytes,
      meta,
      paramBindings
    };
  }
}
