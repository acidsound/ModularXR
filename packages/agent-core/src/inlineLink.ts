import {
  INLINE_SCENE_CHARS,
  MAX_SHARED_SCENE_BYTES,
  parseSharedScene,
  readSharedSceneBytes,
  type MxrScene
} from '@modularxr/scene-schema';

export const DEFAULT_WEB_SCENE_URL = 'https://acidsound.github.io/ModularXR/';
const ROOM_ID_PATTERN = /^[a-f0-9]{16}$/;
const ROOM_KEY_PATTERN = /^[a-f0-9]{32}$/;

export interface ParsedRoomInvite {
  roomId: string;
  key: string;
  compact: string;
}

/**
 * Accepts a full ModularXR invite URL (`https://.../#room=<id>.<key>`),
 * a hash (`#room=<id>.<key>`), or a bare `<id>.<key>` string.
 */
export function parseRoomInviteInput(raw: string): ParsedRoomInvite {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Room invite cannot be empty.');
  let candidate = trimmed;

  const hashMatch = /#room=([a-f0-9]{16}\.[a-f0-9]{32})/i.exec(trimmed);
  if (hashMatch) {
    candidate = hashMatch[1]!.toLowerCase();
  } else {
    const queryMatch = /[?&]room=([a-f0-9]{16}\.[a-f0-9]{32})/i.exec(trimmed);
    if (queryMatch) {
      candidate = queryMatch[1]!.toLowerCase();
    } else {
      candidate = trimmed.replace(/^#?room=/i, '').toLowerCase();
    }
  }

  const [roomId, key, extra] = candidate.split('.');
  if (!roomId || !key || extra !== undefined || !ROOM_ID_PATTERN.test(roomId) || !ROOM_KEY_PATTERN.test(key)) {
    throw new Error('Invalid room invite. Expected a ModularXR invite URL or "<16-hex-roomId>.<32-hex-key>".');
  }
  return { roomId, key, compact: `${roomId}.${key}` };
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decodeBase64Url(payload: string): Uint8Array<ArrayBuffer> {
  const padded = payload.replaceAll('-', '+').replaceAll('_', '/');
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export interface InlineSceneUrlResult {
  url?: string;
  payloadLength: number;
  withinInlineLimit: boolean;
  sceneBytes: number;
}

/**
 * Encodes an `.mxr` scene into an offline zero-upload `#mxr=<deflate-raw-base64url>` link
 * using Web standard CompressionStream (compatible with both Node.js 22+ and Cloudflare Workers).
 */
export async function encodeInlineSceneUrl(
  scene: MxrScene,
  webBaseUrl = DEFAULT_WEB_SCENE_URL
): Promise<InlineSceneUrlResult> {
  const json = JSON.stringify(parseSharedScene(JSON.stringify(scene)));
  const bytes = new TextEncoder().encode(json);
  if (bytes.byteLength > MAX_SHARED_SCENE_BYTES) {
    throw new Error('Scene exceeds the 512 KB sharing limit.');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  const payload = encodeBase64Url(compressed);
  if (payload.length > INLINE_SCENE_CHARS) {
    return {
      payloadLength: payload.length,
      withinInlineLimit: false,
      sceneBytes: bytes.byteLength
    };
  }
  const url = new URL(webBaseUrl);
  url.hash = `mxr=${payload}`;
  return {
    url: url.href,
    payloadLength: payload.length,
    withinInlineLimit: true,
    sceneBytes: bytes.byteLength
  };
}

export async function decodeInlineSceneUrl(input: string): Promise<MxrScene> {
  const hashIdx = input.indexOf('#mxr=');
  const payload = hashIdx >= 0 ? input.slice(hashIdx + 5) : input.replace(/^#?mxr=/, '');
  if (!payload || payload.length > INLINE_SCENE_CHARS || !/^[A-Za-z0-9_-]+$/.test(payload)) {
    throw new Error('Invalid inline #mxr= scene link.');
  }
  const compressed = decodeBase64Url(payload);
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const raw = await readSharedSceneBytes(stream);
  return parseSharedScene(new TextDecoder('utf-8', { fatal: true }).decode(raw));
}
