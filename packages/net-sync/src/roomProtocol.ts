import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as sync from 'y-protocols/sync';
import * as Y from 'yjs';

export const ROOM_PROTOCOL = 'mxr-room-v1';
export const ROOM_KEY_PROTOCOL_PREFIX = 'mxr-key.';
export const ROOM_CREATE_ACTION = 'create_room';
export const ROOM_ID = /^[a-f0-9]{16}$/;
export const ROOM_KEY = /^[a-f0-9]{32}$/;
export const MAX_ROOM_STATE_BYTES = 1024 * 1024;
export const MAX_ROOM_UPDATE_BYTES = 128 * 1024;

const SYNC_FRAME = 0;

export function createRoomDocument(): Y.Doc {
  return new Y.Doc();
}

export function documentFromUpdate(update: Uint8Array): Y.Doc {
  const doc = createRoomDocument();
  try {
    applyRoomUpdate(doc, update);
    return doc;
  } catch (cause) {
    doc.destroy();
    throw cause;
  }
}

export function encodeRoomDocument(doc: Y.Doc): Uint8Array {
  return Y.encodeStateAsUpdate(doc);
}

export function applyRoomUpdate(doc: Y.Doc, update: Uint8Array, origin?: unknown): void {
  Y.applyUpdate(doc, update, origin);
  if (doc.store.pendingStructs || doc.store.pendingDs) throw new Error('Room update dependencies are missing.');
}

export function roomSnapshotFrame(doc: Y.Doc): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, SYNC_FRAME);
  sync.writeSyncStep2(encoder, doc);
  return encoding.toUint8Array(encoder);
}

export function roomUpdateFrame(update: Uint8Array): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, SYNC_FRAME);
  sync.writeUpdate(encoder, update);
  return encoding.toUint8Array(encoder);
}

export function decodeRoomFrame(frame: Uint8Array): { kind: 'snapshot' | 'update'; update: Uint8Array } {
  const decoder = decoding.createDecoder(frame);
  if (decoding.readVarUint(decoder) !== SYNC_FRAME) throw new Error('Unsupported room frame.');
  const kind = decoding.readVarUint(decoder);
  if (kind !== sync.messageYjsSyncStep2 && kind !== sync.messageYjsUpdate) {
    throw new Error('Unsupported room sync message.');
  }
  const update = decoding.readVarUint8Array(decoder);
  if (decoding.hasContent(decoder)) throw new Error('Invalid room frame length.');
  return { kind: kind === sync.messageYjsSyncStep2 ? 'snapshot' : 'update', update };
}
