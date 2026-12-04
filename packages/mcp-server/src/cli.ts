#!/usr/bin/env node
import { createLocalModularXrMcpServer, runStdioMcpLoop } from './server.js';

function readFlag(args: readonly string[], name: string): string | undefined {
  const idx = args.indexOf(name);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  const prefix = `${name}=`;
  const inline = args.find((a) => a.startsWith(prefix));
  return inline ? inline.slice(prefix.length) : undefined;
}

const argv = process.argv.slice(2);
const initialRoom = readFlag(argv, '--room') ?? process.env.MXR_ROOM;
const edgeSyncUrl = readFlag(argv, '--edge-url') ?? process.env.MXR_EDGE_SYNC_URL;
const webSceneUrl = readFlag(argv, '--web-url') ?? process.env.MXR_WEB_SCENE_URL;
const cwd = readFlag(argv, '--cwd') ?? process.cwd();

const server = createLocalModularXrMcpServer({
  cwd,
  ...(initialRoom ? { initialRoom } : {}),
  ...(edgeSyncUrl ? { edgeSyncUrl } : {}),
  ...(webSceneUrl ? { webSceneUrl } : {})
});

runStdioMcpLoop(server, process.stdin, process.stdout).catch((err) => {
  process.stderr.write(`modularxr-mcp fatal error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
