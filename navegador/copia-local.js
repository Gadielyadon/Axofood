// Corre en el navegador, aparte de las pantallas (service worker). Con internet no molesta: todo sale del servidor.
// Sin internet (o si tarda demasiado) contesta con la última copia guardada en el equipo.
const ESTATICOS = `axo-archivos-${VERSION}`;
const PAGINAS = 'axo-paginas';
const FOTOS = 'axo-fotos';
const PANTALLAS = ['/caja', '/ventas', '/pedidos'];                                    // se pueden abrir sin internet
const DATOS = ['/caja/ticket-base', '/caja/disponibles', '/ventas/datos', '/pedidos/datos'];
const CAIDO = [502, 503, 504];                                                        // hay internet pero el servidor no contesta

self.addEventListener('install', (e) => e.waitUntil(caches.open(ESTATICOS).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting())));

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const viejos = (await caches.keys()).filter((k) => k.startsWith('axo-archivos-') && k !== ESTATICOS);
  await self.clients.claim();
  if (!viejos.length) return;
  // Se actualizó el sistema: las pantallas guardadas se bajan de nuevo antes de borrar los archivos que usaban
  const paginas = await caches.open(PAGINAS);
  const guardadas = (await paginas.keys()).filter((r) => PANTALLAS.includes(new URL(r.url).pathname));
  const bien = await Promise.all(guardadas.map((r) => fetch(r.url, { cache: 'no-cache' }).then((x) => guardar(r.url, x)).catch(() => false)));
  if (bien.every(Boolean)) await Promise.all(viejos.map((k) => caches.delete(k)));
})()));

// Solo se guardan respuestas buenas. Si la sesión venció, el servidor manda a /login: eso no se guarda.
async function guardar(clave, r) {
  if (!r || r.status !== 200 || r.redirected || r.type !== 'basic') return false;
  const h = new Headers(r.headers);
  h.delete('content-encoding'); h.delete('content-length');
  h.set('x-guardado', String(Date.now()));
  await (await caches.open(PAGINAS)).put(clave, new Response(await r.clone().arrayBuffer(), { status: 200, headers: h }));
  return true;
}

const conLimite = (promesa, ms) => new Promise((ok, mal) => { setTimeout(() => mal(new Error('tarda')), ms); promesa.then(ok, mal); });

// Primero el servidor; si no contesta a tiempo, la copia
async function servidorOCopia(e, clave, ms) {
  const red = fetch(e.request).then(async (r) => {
    if (CAIDO.includes(r.status)) throw new Error('servidor caído');
    e.waitUntil(guardar(clave, r.clone()).catch(() => {}));
    return r;
  });
  const copia = await caches.match(clave, { cacheName: PAGINAS });
  if (!copia) return red;
  e.waitUntil(red.catch(() => {}));
  try { return await conLimite(red, ms); } catch (_) { return copia; }
}

async function archivo(e, url) {
  const c = await caches.match(e.request);
  if (c) return c;
  const r = await fetch(e.request);
  if (r.status === 200 && r.type === 'basic' && /\/imagen$|^\/foto-local$/.test(url.pathname)) {
    const copia = r.clone();
    e.waitUntil((async () => {
      const f = await caches.open(FOTOS);
      await Promise.all((await f.keys()).filter((k) => new URL(k.url).pathname === url.pathname).map((k) => f.delete(k)));   // la foto anterior del mismo producto
      await f.put(e.request, copia);
    })().catch(() => {}));
  }
  return r;
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  const navega = e.request.mode === 'navigate';

  // Al cerrar sesión no queda nada del local guardado en el equipo (las ventas por subir están aparte y no se tocan)
  if (url.pathname === '/logout') {
    if (navega) e.respondWith(fetch(e.request).then(async (r) => { await caches.delete(PAGINAS); return r; }).catch(() => caches.match('/sin-internet')));
    return;
  }
  if (e.request.method !== 'GET') return;

  if (url.searchParams.has('v')) { e.respondWith(archivo(e, url)); return; }
  if (PANTALLAS.includes(url.pathname)) {
    e.respondWith(servidorOCopia(e, url.pathname, 4000).catch((err) => { if (navega) return caches.match('/sin-internet'); throw err; }));
    return;
  }
  if (DATOS.includes(url.pathname)) {
    // Solo se guarda la consulta de hoy, sin búsquedas ni filtros
    const d = new Date(), hoy = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const simple = [...url.searchParams].every(([k, v]) => !v || (k === 'pagina' && v === '1') || ((k === 'desde' || k === 'hasta') && v === hoy));
    if (simple) e.respondWith(servidorOCopia(e, url.pathname, 6000));
    return;
  }
  if (navega) {
    e.respondWith(fetch(e.request).then((r) => { if (CAIDO.includes(r.status)) throw new Error('servidor caído'); return r; }).catch(async () => {
      if (url.pathname === '/' && await caches.match('/caja', { cacheName: PAGINAS })) return Response.redirect('/caja');
      return caches.match('/sin-internet');
    }));
  }
});

// ── Notificaciones al celular (abono del sistema) ──
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data.json(); } catch (_) { /* aviso sin datos */ }
  e.waitUntil(self.registration.showNotification(d.title || 'Mi plan', { body: d.body || '', icon: '/img/icono-192.png', badge: '/img/icono-192.png', tag: d.tag || 'abono', renotify: true, data: { url: d.url || '/mi-plan' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const destino = new URL((e.notification.data && e.notification.data.url) || '/mi-plan', self.location.origin).href;
  e.waitUntil(self.clients.openWindow(destino));
});
