import {
  INLINE_SCENE_CHARS,
  MAX_SHARED_SCENE_BYTES,
  SHORT_SCENE_ID,
  SharedSceneSizeError,
  TURNSTILE_SCENE_ACTION,
  parseSharedScene,
  readSharedSceneBytes,
  type MxrScene
} from '@modularxr/scene-schema';

const isProductionSite = import.meta.env.PROD && location.origin === 'https://acidsound.github.io';
const apiOrigin = import.meta.env.VITE_EDGE_SYNC_URL?.trim() ||
  (isProductionSite ? 'https://modularxr-edge-sync.appsoul.workers.dev' : undefined);
const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY?.trim() ||
  (isProductionSite ? "0x4AAAAAAGYThByT_IWb_YTl" : undefined);
const decoder = new TextDecoder('utf-8', { fatal: true });

interface Turnstile {
  render(container: HTMLElement, options: {
    sitekey: string;
    action: string;
    appearance: 'interaction-only';
    callback: (token: string) => void;
    'error-callback': () => void;
    'timeout-callback': () => void;
    'expired-callback': () => void;
  }): string;
  remove(id: string): void;
}

let turnstileScript: Promise<Turnstile> | undefined;

function loadTurnstile(): Promise<Turnstile> {
  const windowWithWidget = window as Window & { turnstile?: Turnstile };
  if (windowWithWidget.turnstile) return Promise.resolve(windowWithWidget.turnstile);
  turnstileScript ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    const finish = () => {
      clearTimeout(timeout);
      if (windowWithWidget.turnstile) {
        resolve(windowWithWidget.turnstile);
      } else {
        script.remove();
        reject(new Error('Verification could not load. Try again or export the .mxr scene.'));
      }
    };
    const timeout = window.setTimeout(finish, 15000);
    script.onload = finish;
    script.onerror = finish;
    document.head.appendChild(script);
  }).catch((cause) => {
    turnstileScript = undefined;
    throw cause;
  });
  return turnstileScript;
}

async function getTurnstileToken(container: HTMLElement, signal: AbortSignal): Promise<string> {
  if (!siteKey) throw new Error('Short links are unavailable. Export the .mxr scene instead.');
  const widget = await loadTurnstile();
  signal.throwIfAborted();
  let widgetId: string | undefined;
  let cancel: (() => void) | undefined;
  try {
    return await new Promise<string>((resolve, reject) => {
      const fail = () => reject(new Error('Verification failed. Try again or export the .mxr scene.'));
      cancel = () => reject(signal.reason);
      signal.addEventListener('abort', cancel, { once: true });
      widgetId = widget.render(container, {
        sitekey: siteKey,
        action: TURNSTILE_SCENE_ACTION,
        appearance: 'interaction-only',
        callback: resolve,
        'error-callback': fail,
        'timeout-callback': fail,
        'expired-callback': fail
      });
    });
  } finally {
    if (cancel) signal.removeEventListener('abort', cancel);
    if (widgetId !== undefined) widget.remove(widgetId);
  }
}

function apiUrl(path: string): URL {
  if (!apiOrigin) throw new Error('Short links are unavailable. Export the .mxr scene instead.');
  return new URL(path, apiOrigin);
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decodeInline(payload: string): ReadableStream<Uint8Array> {
  if (payload.length > INLINE_SCENE_CHARS || !/^[A-Za-z0-9_-]+$/.test(payload)) {
    throw new Error('Invalid scene link.');
  }
  const bytes = Uint8Array.from(atob(payload.replaceAll('-', '+').replaceAll('_', '/')), (ch) => ch.charCodeAt(0));
  return new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
}

export async function createSceneLink(scene: MxrScene, challenge: HTMLElement, signal: AbortSignal): Promise<string> {
  const json = JSON.stringify(scene);
  const blob = new Blob([json]);
  if (blob.size > MAX_SHARED_SCENE_BYTES) throw new SharedSceneSizeError();
  parseSharedScene(json);
  const compressed = await new Response(blob.stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer();
  signal.throwIfAborted();
  const payload = encodeBase64Url(new Uint8Array(compressed));
  const url = new URL(location.href);
  if (payload.length <= INLINE_SCENE_CHARS) {
    url.hash = `mxr=${payload}`;
    return url.href;
  }

  const endpoint = apiUrl('/api/scenes');
  const token = await getTurnstileToken(challenge, AbortSignal.any([signal, AbortSignal.timeout(90000)]));
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Turnstile-Token': token },
    body: json,
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)])
  });
  if (response.status !== 201) {
    const body = await response.json().catch(() => null) as { error?: unknown } | null;
    throw new Error(typeof body?.error === 'string' ? body.error : 'Short-link upload failed.');
  }
  const body = await response.json() as { id?: unknown };
  if (typeof body.id !== 'string' || !SHORT_SCENE_ID.test(body.id)) throw new Error('Invalid short-link response.');
  url.hash = `s=${body.id}`;
  return url.href;
}

export async function loadSceneLink(hash: string, signal: AbortSignal): Promise<MxrScene | null> {
  let stream: ReadableStream<Uint8Array> | null;
  if (hash.startsWith('#mxr=')) {
    stream = decodeInline(hash.slice(5));
  } else if (hash.startsWith('#s=')) {
    const id = hash.slice(3);
    if (!SHORT_SCENE_ID.test(id)) throw new Error('Invalid short scene link.');
    const response = await fetch(apiUrl(`/api/scenes/${id}`), {
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)])
    });
    if (response.status === 404) throw new Error('Shared scene not found.');
    if (!response.ok) throw new Error('Shared scene is unavailable. Try again shortly.');
    stream = response.body;
  } else {
    return null;
  }
  const bytes = await readSharedSceneBytes(stream);
  signal.throwIfAborted();
  return parseSharedScene(decoder.decode(bytes));
}
