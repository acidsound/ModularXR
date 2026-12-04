import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { createInterface } from 'node:readline';
import {
  applyPatchOps,
  createModularXrMcpRouter,
  createSceneFromSpec,
  encodeInlineSceneUrl,
  parseRoomInviteInput,
  summarizeScene,
  type ExtraMcpTool,
  type JsonRpcRequest,
  type ModularXrRoomAdapter,
  type PatchOp
} from '@modularxr/agent-core';
import { parseSharedScene, type MxrScene } from '@modularxr/scene-schema';
import { EdgeSyncRoomAdapter } from './roomClient.js';
import { verifySceneAudio } from './verifyAudio.js';

export interface LocalMcpServerOptions {
  cwd?: string;
  edgeSyncUrl?: string;
  initialRoom?: string;
  webSceneUrl?: string;
  roomAdapter?: ModularXrRoomAdapter;
  fetchImpl?: typeof fetch;
}

function resolveSafeFilePath(cwd: string, rawPath: string): string {
  const base = resolve(cwd);
  const full = resolve(base, rawPath);
  const rel = relative(base, full);
  if (rel.startsWith('..') || rel.includes('../') || rel === '') {
    throw new Error(`File path "${rawPath}" must stay inside the workspace root.`);
  }
  return full;
}

export function createLocalModularXrMcpServer(options: LocalMcpServerOptions = {}) {
  const cwd = options.cwd ?? process.cwd();
  const roomAdapter: ModularXrRoomAdapter =
    options.roomAdapter ??
    new EdgeSyncRoomAdapter({
      ...(options.edgeSyncUrl ? { edgeSyncUrl: options.edgeSyncUrl } : {}),
      ...(options.initialRoom ? { initialRoom: options.initialRoom } : {}),
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {})
    });

  const extraTools: ExtraMcpTool[] = [
    {
      definition: {
        name: 'verify_audio',
        description:
          'Render the current live room scene, a local .mxr file, or inline sceneJson headlessly through dsp-core.wasm at 48 kHz and report RMS, peak dB, silence, clipping, NaN, feedback cycles, rack overlaps, and routing diagnostics.',
        inputSchema: {
          type: 'object',
          properties: {
            room: { type: 'string', description: 'Optional room invite override to verify live room audio.' },
            filePath: { type: 'string', description: 'Optional workspace-relative .mxr file path.' },
            sceneJson: { type: 'string', description: 'Optional raw .mxr JSON string.' },
            durationSec: { type: 'number', minimum: 0.25, maximum: 4.0, default: 1.0 }
          }
        }
      },
      handler: async (args) => {
        let sceneInput: MxrScene | string;
        if (typeof args.sceneJson === 'string' && args.sceneJson.trim()) {
          sceneInput = args.sceneJson;
        } else if (typeof args.filePath === 'string' && args.filePath.trim()) {
          const safe = resolveSafeFilePath(cwd, args.filePath);
          sceneInput = await readFile(safe, 'utf8');
        } else {
          const invite =
            typeof args.room === 'string' && args.room.trim()
              ? parseRoomInviteInput(args.room)
              : await roomAdapter.getSessionRoom();
          if (!invite) {
            return {
              content: [{ type: 'text', text: 'Provide sceneJson, filePath, or attach_room first to verify audio.' }],
              isError: true
            };
          }
          const snap = await roomAdapter.readRoom(invite);
          sceneInput = snap.scene;
        }
        const durationSec = typeof args.durationSec === 'number' ? args.durationSec : 1.0;
        const report = await verifySceneAudio(sceneInput, { durationSec });
        return { content: [{ type: 'text', text: JSON.stringify(report, null, 2) }] };
      }
    },
    {
      definition: {
        name: 'read_mxr_file',
        description: 'Read and summarize a local .mxr scene file inside the workspace.',
        inputSchema: {
          type: 'object',
          required: ['filePath'],
          properties: {
            filePath: { type: 'string', description: 'Workspace-relative path to an .mxr file.' },
            includeRawJson: { type: 'boolean' }
          }
        }
      },
      handler: async (args) => {
        if (typeof args.filePath !== 'string' || !args.filePath.trim()) {
          return { content: [{ type: 'text', text: 'Missing required argument "filePath".' }], isError: true };
        }
        const safe = resolveSafeFilePath(cwd, args.filePath);
        const raw = await readFile(safe, 'utf8');
        const scene = parseSharedScene(raw);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  filePath: args.filePath,
                  scene: summarizeScene(scene),
                  ...(args.includeRawJson === true ? { rawScene: scene } : {})
                },
                null,
                2
              )
            }
          ]
        };
      }
    },
    {
      definition: {
        name: 'write_mxr_file',
        description:
          'Create or patch a local .mxr scene file inside the workspace. Supports patching an existing file with ops, creating a new scene via createFromSpec, or writing validated sceneJson.',
        inputSchema: {
          type: 'object',
          required: ['filePath'],
          properties: {
            filePath: { type: 'string', description: 'Workspace-relative .mxr output path.' },
            ops: { type: 'array', items: { type: 'object' }, description: 'PatchOps to apply to existing file.' },
            createFromSpec: {
              type: 'object',
              description: '{ title, bpm?, basePreset?, stageSkinId?, ops? } to create a new scene.'
            },
            sceneJson: { type: 'string', description: 'Validated raw .mxr JSON to write.' }
          }
        }
      },
      handler: async (args) => {
        if (typeof args.filePath !== 'string' || !args.filePath.trim()) {
          return { content: [{ type: 'text', text: 'Missing required argument "filePath".' }], isError: true };
        }
        const safe = resolveSafeFilePath(cwd, args.filePath);
        let nextScene: MxrScene;
        let warnings: string[] = [];

        if (args.createFromSpec && typeof args.createFromSpec === 'object') {
          const spec = args.createFromSpec as {
            title?: string;
            bpm?: number;
            basePreset?: string;
            stageSkinId?: never;
            ops?: PatchOp[];
          };
          const built = createSceneFromSpec({
            title: spec.title?.trim() || 'Untitled Scene',
            ...(spec.bpm !== undefined ? { bpm: spec.bpm } : {}),
            ...(spec.basePreset !== undefined ? { basePreset: spec.basePreset } : {}),
            ...(spec.stageSkinId !== undefined ? { stageSkinId: spec.stageSkinId } : {}),
            ...(spec.ops !== undefined ? { ops: spec.ops } : {})
          });
          nextScene = built.scene;
          warnings = built.warnings;
        } else if (Array.isArray(args.ops)) {
          const existing = parseSharedScene(await readFile(safe, 'utf8'));
          const patched = applyPatchOps(existing, args.ops as PatchOp[]);
          nextScene = patched.scene;
          warnings = patched.warnings;
        } else if (typeof args.sceneJson === 'string') {
          nextScene = parseSharedScene(args.sceneJson);
        } else {
          return {
            content: [{ type: 'text', text: 'Provide one of ops, createFromSpec, or sceneJson.' }],
            isError: true
          };
        }

        await mkdir(dirname(safe), { recursive: true });
        await writeFile(safe, `${JSON.stringify(nextScene, null, 2)}\n`, 'utf8');
        const link = await encodeInlineSceneUrl(nextScene, options.webSceneUrl);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  written: true,
                  filePath: args.filePath,
                  ...(link.url ? { openUrl: link.url } : {}),
                  warnings,
                  scene: summarizeScene(nextScene)
                },
                null,
                2
              )
            }
          ]
        };
      }
    }
  ];

  return createModularXrMcpRouter({
    serverName: 'modularxr-mcp-server',
    serverVersion: '0.1.0',
    ...(options.webSceneUrl ? { webSceneUrl: options.webSceneUrl } : {}),
    roomAdapter,
    extraTools,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {})
  });
}

export async function runStdioMcpLoop(
  router: ReturnType<typeof createLocalModularXrMcpServer>,
  input: Readable = process.stdin,
  output: Writable = process.stdout
): Promise<void> {
  const rl = createInterface({ input, crlfDelay: Infinity });
  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;
    let parsed: JsonRpcRequest;
    try {
      parsed = JSON.parse(line) as JsonRpcRequest;
    } catch {
      output.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: invalid JSON.' } })}\n`
      );
      continue;
    }
    const response = await router.handleRpc(parsed);
    if (response !== null) {
      output.write(`${JSON.stringify(response)}\n`);
    }
  }
}
