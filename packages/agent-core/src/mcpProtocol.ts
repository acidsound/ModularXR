import {
  MODULE_CATALOG,
  SCENE_PRESETS,
  STAGE_SKINS,
  type MxrScene,
  type SampleCategoryId
} from '@modularxr/scene-schema';
import { createSceneFromSpec } from './createScene.js';
import { DEFAULT_WEB_SCENE_URL, encodeInlineSceneUrl, parseRoomInviteInput, type ParsedRoomInvite } from './inlineLink.js';
import type { PatchOp } from './patchOps.js';
import { searchSamples } from './samples.js';
import { summarizeScene } from './summarize.js';
import { describeParamUnits } from './units.js';

export const MCP_PROTOCOL_VERSION = '2025-03-26';

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpTextResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

export interface RoomBridgeSnapshot {
  scene: MxrScene;
  locked: boolean;
  peerCount: number;
  agentUndoDepth: number;
}

export interface RoomBridgeMutationResult {
  scene: MxrScene;
  summary: string;
  warnings: string[];
  agentUndoDepth: number;
}

export interface ModularXrRoomAdapter {
  getSessionRoom(): Promise<ParsedRoomInvite | null>;
  attachSessionRoom(invite: ParsedRoomInvite, agentName?: string): Promise<void>;
  detachSessionRoom(): Promise<void>;
  readRoom(invite: ParsedRoomInvite): Promise<RoomBridgeSnapshot>;
  applyOps(
    invite: ParsedRoomInvite,
    ops: PatchOp[],
    agentName: string,
    customSummary?: string
  ): Promise<RoomBridgeMutationResult>;
  replaceScene(
    invite: ParsedRoomInvite,
    scene: MxrScene,
    agentName: string,
    summary: string
  ): Promise<RoomBridgeMutationResult>;
  undoAgentTurn(invite: ParsedRoomInvite, agentName: string): Promise<RoomBridgeMutationResult>;
}

export interface ExtraMcpTool {
  definition: McpToolDefinition;
  handler: (args: Record<string, unknown>) => Promise<McpTextResult>;
}

export interface McpRouterOptions {
  serverName: string;
  serverVersion: string;
  webSceneUrl?: string;
  roomAdapter: ModularXrRoomAdapter;
  extraTools?: readonly ExtraMcpTool[];
  fetchImpl?: typeof fetch;
}

export const SHARED_MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'list_module_catalog',
    description:
      'List all 19 built-in ModularXR Eurorack & spatial modules with their exact port IDs, parameter IDs, musical units, and HP widths.',
    inputSchema: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          enum: ['core', 'spatial', 'stage'],
          description: 'Optional category filter.'
        }
      }
    }
  },
  {
    name: 'search_samples',
    description:
      'Search built-in procedural drum/chord banks and Strudel Dirt-Samples for OneshotSampler. Returns sourceUri values ready for set_sample.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keyword such as "808", "kick", "hh", "snare", "amen", "rhodes".' },
        category: {
          type: 'string',
          enum: ['kick', 'snare', 'hat', 'perc', 'bass', 'chord', 'loop', 'fx']
        },
        packUri: {
          type: 'string',
          description: 'Optional Strudel pack URI (default: github:tidalcycles/Dirt-Samples/master).'
        },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 }
      }
    }
  },
  {
    name: 'list_presets',
    description: 'List built-in ModularXR scene presets and stage skins usable as basePreset or stageSkinId.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'attach_room',
    description:
      'Attach this agent session to a live ModularXR room using the invite URL (#room=<id>.<key>) or <id>.<key> code copied from CONNECT AGENT. Returns the current scene summary.',
    inputSchema: {
      type: 'object',
      required: ['invite'],
      properties: {
        invite: { type: 'string', description: 'Live room invite URL or "<roomId>.<key>".' },
        agentName: { type: 'string', description: 'Optional display label shown in HUD toast (e.g. "CLAUDE", "AGENT").' }
      }
    }
  },
  {
    name: 'detach_room',
    description: 'Detach this agent session from the currently attached live ModularXR room.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'get_scene_summary',
    description:
      'Read the live scene from the attached ModularXR room as a compact musical summary (racks, modules with formatted units, cables, sequencer grids, and audio routing diagnostics).',
    inputSchema: {
      type: 'object',
      properties: {
        room: { type: 'string', description: 'Optional room invite override ("<id>.<key>" or URL).' },
        includeRawJson: { type: 'boolean', description: 'Set true to also return raw .mxr JSON.' }
      }
    }
  },
  {
    name: 'apply_patch_ops',
    description:
      'Atomically apply a batch of high-level musical PatchOps to the live ModularXR room as one Undo unit. Automatically lays out modules on 3D racks without overlap. Supports: set_meta, add_rack, resize_rack, remove_rack, add_module, remove_module, connect, disconnect, set_param (accepts musical units {hz,ms,bpm,db,semitones,octaves,percent,label} or norm 0..1), set_seq_pattern ("X...x...X...x..."), set_sample, set_master_output, set_snapshot, set_macro.',
    inputSchema: {
      type: 'object',
      required: ['ops'],
      properties: {
        ops: {
          type: 'array',
          minItems: 1,
          maxItems: 120,
          items: { type: 'object' },
          description: 'Ordered list of PatchOp objects to execute atomically.'
        },
        summary: { type: 'string', description: 'Optional short HUD toast label (e.g. "+Acid Bass Voice").' },
        room: { type: 'string', description: 'Optional room invite override.' },
        agentName: { type: 'string', description: 'Optional agent label shown in HUD toast.' }
      }
    }
  },
  {
    name: 'create_scene',
    description:
      'Build a complete ModularXR .mxr scene from scratch (or from a basePreset) using PatchOps. If pushToRoom is true and a live room is attached, pushes live to the room; otherwise returns a clickable offline #mxr= link and scene summary.',
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string', description: 'Scene title.' },
        bpm: { type: 'number', minimum: 30, maximum: 300 },
        stageSkinId: { type: 'string', enum: STAGE_SKINS.map((s) => s.id) },
        basePreset: { type: 'string', description: 'Optional starting preset ID ("empty", "default", or preset ID from list_presets).' },
        ops: { type: 'array', items: { type: 'object' }, description: 'PatchOps to build the scene.' },
        pushToRoom: { type: 'boolean', description: 'If true and attached to a room, replaces the live room scene atomically (undoable).' },
        includeRawJson: { type: 'boolean', description: 'Include raw .mxr JSON in response.' },
        room: { type: 'string', description: 'Optional room invite override.' },
        agentName: { type: 'string' }
      }
    }
  },
  {
    name: 'undo_agent_turn',
    description: 'Revert the latest agent turn in the live ModularXR room (room keeps up to 20 agent turns).',
    inputSchema: {
      type: 'object',
      properties: {
        room: { type: 'string', description: 'Optional room invite override.' },
        agentName: { type: 'string' }
      }
    }
  }
];

function okJson(data: unknown): McpTextResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function errText(message: string): McpTextResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

function buildCatalogPayload(category?: string) {
  const modules = MODULE_CATALOG.filter((m) => !category || m.category === category).map((m) => ({
    typeId: m.typeId,
    title: m.title,
    category: m.category,
    hp: m.hp,
    isSpatial: m.isSpatial,
    description: m.description,
    inputs: m.ports.filter((p) => p.direction === 'input').map((p) => ({ id: p.id, signal: p.signalHint })),
    outputs: m.ports.filter((p) => p.direction === 'output').map((p) => ({ id: p.id, signal: p.signalHint })),
    params: m.params.map((p) => ({
      id: p.id,
      defaultNorm: p.defaultNorm,
      units: describeParamUnits(m.typeId, p)
    }))
  }));
  return { moduleCount: modules.length, modules };
}

const DESIGN_PROMPT_TEXT = [
  'You are designing and patching a live 3D Eurorack modular synthesizer in ModularXR.',
  'Workflow:',
  '1. If the user gave a room invite (#room=<id>.<key>), call attach_room first, then inspect get_scene_summary.',
  '2. Check list_module_catalog for exact port IDs and musical parameter units before patching.',
  '3. Use apply_patch_ops to group each musical step into one atomic turn (1 turn = 1 Undo unit).',
  '4. Audio routing checklist:',
  '   - Empty stages start with spk_l, spk_r (MonitorSpeaker3D) and masterOutput = spk_r.{out_l, out_r}.',
  '   - Connect left audio -> spk_l.in_l and right audio -> spk_r.in_r (spk_l.out_l -> spk_r.in_l is auto-bridged when free).',
  '   - Every input port accepts only ONE cable; use MatrixMixer to combine multiple audio sources.',
  '   - MatrixSeq16x4 rows: kick (row1_trig), snare (row2_trig), hat (row3_trig), bass (row4_gate + row4_voct). Pattern chars: "." off, "x" hit, "X" accent.',
  '   - For multi-bar or layered patterns, use add_module with chainMode: "serial" (32/48/64 steps) or "parallel" (stacked rack sync).',
  '5. When verify_audio is available (local MCP), run it after major edits to verify non-silent, non-clipping 48kHz audio.'
].join('\n');

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export function createModularXrMcpRouter(options: McpRouterOptions) {
  const webSceneUrl = options.webSceneUrl || DEFAULT_WEB_SCENE_URL;
  const extraToolMap = new Map<string, ExtraMcpTool>(
    (options.extraTools ?? []).map((t) => [t.definition.name, t])
  );
  const allTools: McpToolDefinition[] = [
    ...SHARED_MCP_TOOLS,
    ...(options.extraTools ?? []).map((t) => t.definition)
  ];

  async function resolveTargetRoom(rawOverride?: unknown): Promise<ParsedRoomInvite | null> {
    if (typeof rawOverride === 'string' && rawOverride.trim().length > 0) {
      return parseRoomInviteInput(rawOverride);
    }
    return options.roomAdapter.getSessionRoom();
  }

  async function callTool(name: string, args: Record<string, unknown>): Promise<McpTextResult> {
    try {
      const extra = extraToolMap.get(name);
      if (extra) return await extra.handler(args);

      switch (name) {
        case 'list_module_catalog': {
          const category = typeof args.category === 'string' ? args.category : undefined;
          return okJson(buildCatalogPayload(category));
        }

        case 'search_samples': {
          const result = await searchSamples({
            ...(typeof args.query === 'string' ? { query: args.query } : {}),
            ...(typeof args.category === 'string' ? { category: args.category as SampleCategoryId } : {}),
            ...(typeof args.packUri === 'string' ? { packUri: args.packUri } : {}),
            ...(typeof args.limit === 'number' ? { limit: args.limit } : {}),
            ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {})
          });
          return okJson(result);
        }

        case 'list_presets': {
          return okJson({
            baseShortcuts: ['empty', 'default'],
            skins: STAGE_SKINS.map((s) => ({ id: s.id, label: s.label, badge: s.badge })),
            presets: SCENE_PRESETS.map((p) => ({
              id: p.id,
              label: p.label,
              group: p.group,
              category: p.category,
              hint: p.hint
            }))
          });
        }

        case 'attach_room': {
          if (typeof args.invite !== 'string') return errText('Missing required string argument "invite".');
          const invite = parseRoomInviteInput(args.invite);
          const agentName = typeof args.agentName === 'string' && args.agentName.trim() ? args.agentName.trim().slice(0, 24) : 'AGENT';
          const snapshot = await options.roomAdapter.readRoom(invite);
          await options.roomAdapter.attachSessionRoom(invite, agentName);
          return okJson({
            attached: true,
            roomId: invite.roomId,
            locked: snapshot.locked,
            peerCount: snapshot.peerCount,
            mode: snapshot.peerCount <= 1 ? 'solo' : 'collab',
            agentUndoDepth: snapshot.agentUndoDepth,
            scene: summarizeScene(snapshot.scene)
          });
        }

        case 'detach_room': {
          await options.roomAdapter.detachSessionRoom();
          return okJson({ detached: true });
        }

        case 'get_scene_summary': {
          const invite = await resolveTargetRoom(args.room);
          if (!invite) {
            return errText('No live room is attached. Call attach_room with a ModularXR invite code first, or use create_scene to generate an offline #mxr= link.');
          }
          const snapshot = await options.roomAdapter.readRoom(invite);
          return okJson({
            roomId: invite.roomId,
            locked: snapshot.locked,
            peerCount: snapshot.peerCount,
            mode: snapshot.peerCount <= 1 ? 'solo' : 'collab',
            agentUndoDepth: snapshot.agentUndoDepth,
            scene: summarizeScene(snapshot.scene),
            ...(args.includeRawJson === true ? { rawScene: snapshot.scene } : {})
          });
        }

        case 'apply_patch_ops': {
          const invite = await resolveTargetRoom(args.room);
          if (!invite) {
            return errText('No live room is attached. Call attach_room first, or use create_scene for offline #mxr= scene generation.');
          }
          if (!Array.isArray(args.ops)) return errText('Argument "ops" must be an array of PatchOp objects.');
          const agentName = typeof args.agentName === 'string' && args.agentName.trim() ? args.agentName.trim().slice(0, 24) : 'AGENT';
          const customSummary = typeof args.summary === 'string' ? args.summary : undefined;
          const result = await options.roomAdapter.applyOps(invite, args.ops as PatchOp[], agentName, customSummary);
          return okJson({
            applied: true,
            roomId: invite.roomId,
            summary: result.summary,
            warnings: result.warnings,
            agentUndoDepth: result.agentUndoDepth,
            scene: summarizeScene(result.scene)
          });
        }

        case 'create_scene': {
          if (typeof args.title !== 'string' || !args.title.trim()) {
            return errText('Missing required string argument "title".');
          }
          const built = createSceneFromSpec({
            title: args.title.trim(),
            ...(typeof args.bpm === 'number' ? { bpm: args.bpm } : {}),
            ...(typeof args.stageSkinId === 'string' ? { stageSkinId: args.stageSkinId as never } : {}),
            ...(typeof args.basePreset === 'string' ? { basePreset: args.basePreset } : {}),
            ...(Array.isArray(args.ops) ? { ops: args.ops as PatchOp[] } : {})
          });

          const invite = args.pushToRoom === true ? await resolveTargetRoom(args.room) : null;
          if (args.pushToRoom === true && !invite) {
            return errText('pushToRoom is true, but no live room is attached. Call attach_room first or omit pushToRoom to get an offline #mxr= link.');
          }
          if (invite) {
            const agentName = typeof args.agentName === 'string' && args.agentName.trim() ? args.agentName.trim().slice(0, 24) : 'AGENT';
            const pushed = await options.roomAdapter.replaceScene(invite, built.scene, agentName, built.summary);
            return okJson({
              pushedToRoom: true,
              roomId: invite.roomId,
              summary: pushed.summary,
              warnings: built.warnings,
              agentUndoDepth: pushed.agentUndoDepth,
              scene: summarizeScene(pushed.scene)
            });
          }

          const link = await encodeInlineSceneUrl(built.scene, webSceneUrl);
          return okJson({
            pushedToRoom: false,
            ...(link.url ? { openUrl: link.url } : {}),
            withinInlineLimit: link.withinInlineLimit,
            payloadLength: link.payloadLength,
            sceneBytes: link.sceneBytes,
            warnings: built.warnings,
            scene: summarizeScene(built.scene),
            ...(!link.withinInlineLimit || args.includeRawJson === true ? { rawScene: built.scene } : {})
          });
        }

        case 'undo_agent_turn': {
          const invite = await resolveTargetRoom(args.room);
          if (!invite) return errText('No live room is attached. Call attach_room first.');
          const agentName = typeof args.agentName === 'string' && args.agentName.trim() ? args.agentName.trim().slice(0, 24) : 'AGENT';
          const undone = await options.roomAdapter.undoAgentTurn(invite, agentName);
          return okJson({
            undone: true,
            roomId: invite.roomId,
            summary: undone.summary,
            agentUndoDepth: undone.agentUndoDepth,
            scene: summarizeScene(undone.scene)
          });
        }

        default:
          return errText(`Unknown tool "${name}".`);
      }
    } catch (cause) {
      return errText(cause instanceof Error ? cause.message : String(cause));
    }
  }

  async function handleRpc(req: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const id = req.id ?? null;
    // JSON-RPC notifications have no id and expect no response body
    if (req.id === undefined && req.method.startsWith('notifications/')) {
      return null;
    }

    switch (req.method) {
      case 'initialize': {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {
              tools: { listChanged: false },
              resources: { listChanged: false },
              prompts: { listChanged: false }
            },
            serverInfo: {
              name: options.serverName,
              version: options.serverVersion
            }
          }
        };
      }

      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };

      case 'tools/list':
        return { jsonrpc: '2.0', id, result: { tools: allTools } };

      case 'tools/call': {
        const params = req.params ?? {};
        const name = typeof params.name === 'string' ? params.name : '';
        const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};
        if (!name) {
          return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Missing tool name.' } };
        }
        const toolResult = await callTool(name, args);
        return { jsonrpc: '2.0', id, result: toolResult };
      }

      case 'resources/list':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            resources: [
              {
                uri: 'modularxr://catalog/modules',
                name: 'ModularXR 19-Module Catalog',
                description: 'Ports, parameters, musical unit ranges, and HP widths for all 19 built-in modules.',
                mimeType: 'application/json'
              },
              {
                uri: 'modularxr://room/current',
                name: 'Current Live Room Summary',
                description: 'Compact summary and routing diagnostics for the currently attached ModularXR room.',
                mimeType: 'application/json'
              }
            ]
          }
        };

      case 'resources/read': {
        const uri = typeof req.params?.uri === 'string' ? req.params.uri : '';
        if (uri === 'modularxr://catalog/modules') {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              contents: [
                {
                  uri,
                  mimeType: 'application/json',
                  text: JSON.stringify(buildCatalogPayload(), null, 2)
                }
              ]
            }
          };
        }
        if (uri === 'modularxr://room/current') {
          const invite = await options.roomAdapter.getSessionRoom();
          if (!invite) {
            return {
              jsonrpc: '2.0',
              id,
              result: {
                contents: [{ uri, mimeType: 'application/json', text: JSON.stringify({ attached: false }) }]
              }
            };
          }
          const snapshot = await options.roomAdapter.readRoom(invite);
          return {
            jsonrpc: '2.0',
            id,
            result: {
              contents: [
                {
                  uri,
                  mimeType: 'application/json',
                  text: JSON.stringify(
                    {
                      attached: true,
                      roomId: invite.roomId,
                      locked: snapshot.locked,
                      peerCount: snapshot.peerCount,
                      scene: summarizeScene(snapshot.scene)
                    },
                    null,
                    2
                  )
                }
              ]
            }
          };
        }
        return { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown resource URI "${uri}".` } };
      }

      case 'prompts/list':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            prompts: [
              {
                name: 'design_modular_patch',
                description: 'ModularXR patching conventions, signal routing rules, and step sequencer format.'
              }
            ]
          }
        };

      case 'prompts/get': {
        const promptName = typeof req.params?.name === 'string' ? req.params.name : '';
        if (promptName !== 'design_modular_patch') {
          return { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown prompt "${promptName}".` } };
        }
        return {
          jsonrpc: '2.0',
          id,
          result: {
            description: 'ModularXR modular patching conventions',
            messages: [
              {
                role: 'user',
                content: { type: 'text', text: DESIGN_PROMPT_TEXT }
              }
            ]
          }
        };
      }

      default:
        return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method "${req.method}" not found.` } };
    }
  }

  return { handleRpc, callTool, tools: allTools };
}
