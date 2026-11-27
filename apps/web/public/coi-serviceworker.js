/* Cross-Origin Isolation Service Worker for static hosts (e.g. GitHub Pages) */
if (typeof window === 'undefined') {
  self.addEventListener('install', () => {
    self.skipWaiting();
  });

  self.addEventListener('activate', (event) => {
    event.waitUntil(self.clients.claim());
  });

  self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;
    event.respondWith(
      fetch(req).then((resp) => {
        if (!resp || resp.status === 0 || resp.type === 'opaque') return resp;
        const headers = new Headers(resp.headers);
        headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
        headers.set('Cross-Origin-Opener-Policy', 'same-origin');
        headers.set('Cross-Origin-Resource-Policy', 'same-origin');
        return new Response(resp.body, {
          status: resp.status,
          statusText: resp.statusText,
          headers
        });
      })
    );
  });
} else if (!window.crossOriginIsolated && 'serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker
    .register('./coi-serviceworker.js')
    .then((reg) => {
      if (reg.active && !navigator.serviceWorker.controller && !sessionStorage.getItem('coiReloaded')) {
        sessionStorage.setItem('coiReloaded', '1');
        window.location.reload();
      }
      reg.addEventListener('updatefound', () => {
        const sw = reg.installing;
        sw?.addEventListener('statechange', () => {
          if (sw.state === 'activated' && !window.crossOriginIsolated && !sessionStorage.getItem('coiReloaded')) {
            sessionStorage.setItem('coiReloaded', '1');
            window.location.reload();
          }
        });
      });
    })
    .catch(() => {
      // Ignore registration failure on unsupported environments
    });
}
