import { copyFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const THIS_DIR = resolve(fileURLToPath(import.meta.url), '..');
const AUDIO_HOST_DIST = resolve(THIS_DIR, '../../packages/audio-host/dist');
const AUDIO_HOST_WASM_DIR = resolve(THIS_DIR, '../../packages/audio-host/wasm');
const KIT_GLB_DIR = resolve(THIS_DIR, '../../packages/xr-engine/assets/kit');

const req = createRequire(import.meta.url);
const faustRoot = resolve(dirname(req.resolve('@grame/faustwasm')), '../..');
const FAUST_WASM_DIR = resolve(faustRoot, 'libfaust-wasm');

const COOP_COEP_HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp'
};

function mimeForExt(ext: string): string {
  switch (ext) {
    case '.wasm':
      return 'application/wasm';
    case '.js':
      return 'application/javascript; charset=utf-8';
    case '.glb':
      return 'model/gltf-binary';
    case '.json':
      return 'application/json; charset=utf-8';
    default:
      return 'application/octet-stream';
  }
}

function serveModularXRStaticAssets(): Plugin {
  const workletFiles = ['workletProcessor.js', 'sabRings.js', 'wasmLoader.js', 'pluginHost.js'];
  const faustFiles = ['libfaust-wasm.js', 'libfaust-wasm.wasm', 'libfaust-wasm.data'];
  const pluginFiles = ['wavefolder.wasm', 'wavefolder.manifest.json'];

  return {
    name: 'modularxr-static-assets',
    configureServer(server) {
      server.middlewares.use(async (reqMsg, res, next) => {
        const cleanUrl = reqMsg.url?.split('?')[0] ?? '';
        let diskPath: string | null = null;

        if (cleanUrl.startsWith('/audio-worklet/')) {
          const fn = cleanUrl.slice('/audio-worklet/'.length);
          if (fn === 'dsp-core.wasm') diskPath = resolve(AUDIO_HOST_WASM_DIR, fn);
          else if (workletFiles.includes(fn)) diskPath = resolve(AUDIO_HOST_DIST, fn);
        } else if (cleanUrl.startsWith('/assets/kit/')) {
          const fn = cleanUrl.slice('/assets/kit/'.length);
          if (fn.endsWith('.glb')) diskPath = resolve(KIT_GLB_DIR, fn);
        } else if (cleanUrl.startsWith('/plugins/wavefolder/')) {
          const fn = cleanUrl.slice('/plugins/wavefolder/'.length);
          const mapped = fn === 'manifest.json' ? 'wavefolder.manifest.json' : fn;
          if (pluginFiles.includes(mapped)) diskPath = resolve(AUDIO_HOST_WASM_DIR, mapped);
        } else if (cleanUrl.startsWith('/faustwasm/')) {
          const fn = cleanUrl.slice('/faustwasm/'.length);
          if (faustFiles.includes(fn)) diskPath = resolve(FAUST_WASM_DIR, fn);
        }

        if (!diskPath) return next();
        try {
          const data = await readFile(diskPath);
          res.setHeader('Content-Type', mimeForExt(extname(cleanUrl)));
          res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
          res.end(data);
        } catch {
          next();
        }
      });
    },
    async writeBundle(options) {
      const outRoot = options.dir ? resolve(options.dir) : resolve(THIS_DIR, 'dist');

      const workletDir = resolve(outRoot, 'audio-worklet');
      await mkdir(workletDir, { recursive: true });
      await copyFile(resolve(AUDIO_HOST_WASM_DIR, 'dsp-core.wasm'), resolve(workletDir, 'dsp-core.wasm'));
      for (const f of workletFiles) {
        await copyFile(resolve(AUDIO_HOST_DIST, f), resolve(workletDir, f));
      }

      const kitOut = resolve(outRoot, 'assets/kit');
      await mkdir(kitOut, { recursive: true });
      for (const glb of await readdir(KIT_GLB_DIR)) {
        if (glb.endsWith('.glb')) await copyFile(resolve(KIT_GLB_DIR, glb), resolve(kitOut, glb));
      }

      const wfOut = resolve(outRoot, 'plugins/wavefolder');
      await mkdir(wfOut, { recursive: true });
      await copyFile(resolve(AUDIO_HOST_WASM_DIR, 'wavefolder.wasm'), resolve(wfOut, 'wavefolder.wasm'));
      await copyFile(resolve(AUDIO_HOST_WASM_DIR, 'wavefolder.manifest.json'), resolve(wfOut, 'manifest.json'));

      const faustOut = resolve(outRoot, 'faustwasm');
      await mkdir(faustOut, { recursive: true });
      for (const ff of faustFiles) {
        await copyFile(resolve(FAUST_WASM_DIR, ff), resolve(faustOut, ff));
      }
    }
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH ?? './',
  resolve: {
    alias: {
      three: resolve(THIS_DIR, '../../packages/xr-engine/node_modules/three')
    }
  },
  plugins: [serveModularXRStaticAssets()],
  server: {
    headers: COOP_COEP_HEADERS,
    port: 5173,
    // Tailscale Serve 프록시(https://spectrum-macbookair.tail50666.ts.net[:8443])가
    // 원래 Host 헤더를 그대로 전달하므로 Vite의 호스트 검사를 통과하려면 필요.
    allowedHosts: ['spectrum-macbookair.tail50666.ts.net']
  },
  preview: {
    headers: COOP_COEP_HEADERS,
    port: 4173
  }
});
