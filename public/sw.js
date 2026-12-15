// Le service worker du téléphone : seulement les notifications (lib/push.js), aucune page gardée en cache.
// Le serveur réveille le téléphone sans rien dire ; on lui demande ce qu'il y a à montrer, avec la session.
'use strict';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  e.waitUntil((async () => {
    let list = [];
    try {
      const sub = await self.registration.pushManager.getSubscription();
      const r = await fetch('/api/push/pending', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify({ endpoint: sub && sub.endpoint }) });
      if (r.status === 401) list = [{ title: 'Cortex attend ton mot de passe', body: 'Il a redémarré : ouvre-le pour le déverrouiller, sinon mails et agendas restent en pause.', url: '/m.html', tag: 'locked' }];
      else if (r.ok) list = (await r.json()).items || [];
    } catch { /* hors ligne */ }
    if (!list.length) list = [{ title: 'Cortex', body: 'Du nouveau : ouvre Cortex.', url: '/m.html', tag: 'cortex' }];
    for (const m of list.slice(-3)) {
      await self.registration.showNotification(m.title, { body: m.body, tag: m.tag || undefined, icon: '/icon-180.png', badge: '/icon-180.png', data: { url: m.url || '/m.html' } });
    }
  })());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/m.html', self.location.origin).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = all.find((c) => new URL(c.url).origin === self.location.origin);
    if (open) { await open.focus(); return open.navigate ? open.navigate(url).catch(() => {}) : undefined; }
    return self.clients.openWindow(url);
  })());
});
