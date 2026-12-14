// Drakareth app helper. It never stores the game, so every launch loads the newest version from the server.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response(
    '<!doctype html><meta name="viewport" content="width=device-width"><body style="background:#07060a;color:#f2c35a;font:18px Georgia;display:grid;place-items:center;height:100vh;margin:0;text-align:center"><div><h1>Drakareth</h1><p style="color:#ddd">You are offline. Connect to the internet and reopen the game.</p></div>',
    { headers: { 'content-type': 'text/html' } })));
});
