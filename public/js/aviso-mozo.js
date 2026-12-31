// Pedidos que mandan los mozos desde el celular (Configuración → Forma de trabajo → "Comanda de los mozos").
// En la caja (quien tiene el permiso "Caja"), en cualquier pantalla:
//   "aceptar": suena un aviso y una voz dice "Pedido del mozo. Mesa 5." Se acepta en Mesas y sale la comanda.
//              Si nadie lo acepta, vuelve a avisar cada minuto.
//   "sola":    la comanda se imprime sola en esta impresora apenas llega (si hay varias cajas abiertas, la imprime una sola).
// En el celular del mozo: si en la caja le rechazan un pedido, le aparece el motivo.
(function () {
  'use strict';
  const C = window.__AVISO_MOZO__ || {};
  if (!C.modo) return;
  const CADA = 6000, REPETIR = 60000;
  const enMesas = location.pathname === '/mesas';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nombreMesa = (c) => (c.llevar ? 'Pedido' : /^\d+[a-zA-Z]?$/.test(String(c.mesa).trim()) ? `Mesa ${c.mesa}` : String(c.mesa));
  const activo = () => !navigator.userActivation || navigator.userActivation.hasBeenActive;
  let pendientes = [];

  function ding(grave) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      (grave ? [[523, 0], [392, 0.2]] : [[660, 0], [990, 0.16]]).forEach(([f, t]) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
        g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.4, ctx.currentTime + t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.35);
        o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.4);
      });
      setTimeout(() => ctx.close().catch(() => {}), 900);
    } catch (_) { /* sin sonido */ }
  }
  function hablar(texto) {
    if (!window.speechSynthesis) return;
    const voces = speechSynthesis.getVoices();
    const v = ['es-AR', 'es-419', 'es-MX', 'es-US', 'es-ES'].map((l) => voces.find((x) => (x.lang || '').replace('_', '-').toLowerCase() === l.toLowerCase())).find(Boolean)
      || voces.find((x) => /^es/i.test(x.lang || ''));
    const u = new SpeechSynthesisUtterance(texto);
    if (v) u.voice = v;
    u.lang = v ? v.lang : 'es-AR'; u.rate = 0.95;
    speechSynthesis.speak(u);
  }
  if (window.speechSynthesis) speechSynthesis.getVoices();
  function avisar(texto, grave) {
    if (!activo()) { pendientes.push([texto, grave]); mostrarDesbloqueo(); return; }
    ding(grave);
    setTimeout(() => hablar(texto), 650);
  }
  function mostrarDesbloqueo() {
    if (document.getElementById('activarSonido')) return;
    const b = document.createElement('button');
    b.id = 'activarSonido'; b.type = 'button'; b.className = 'activar-sonido';
    b.innerHTML = '<i class="bi bi-volume-up"></i>Tocá para activar el sonido';
    document.body.appendChild(b);
  }
  document.addEventListener('pointerdown', () => {
    const b = document.getElementById('activarSonido'); if (b) b.remove();
    if (pendientes.length) { const l = pendientes; pendientes = []; setTimeout(() => l.forEach(([t, g]) => avisar(t, g)), 50); }
  }, true);

  // Imprime en un marco invisible (igual que imprimirOculto de util.js, que no está en todas las pantallas)
  function imprimir(url) {
    if (typeof window.imprimirOculto === 'function') return window.imprimirOculto(url);
    const marco = document.createElement('iframe');
    marco.setAttribute('aria-hidden', 'true');
    marco.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none;';
    const fin = () => { window.removeEventListener('message', msj); marco.remove(); };
    function msj(e) { if (e.source === marco.contentWindow && e.data && e.data.axoImpreso) fin(); }
    window.addEventListener('message', msj);
    setTimeout(fin, 60000);
    marco.src = url;
    document.body.appendChild(marco);
    return Promise.resolve();
  }

  // ---------------------------------------------------------------- En la caja
  const CLAVE = 'axo.aviso.mozo';
  const leer = () => { try { return JSON.parse(sessionStorage.getItem(CLAVE) || '{}'); } catch (_) { return {}; } };
  const guardar = (o) => { try { sessionStorage.setItem(CLAVE, JSON.stringify(o)); } catch (_) { /* sin memoria */ } };

  function cartel(lista) {
    let el = document.getElementById('avisoMozo');
    if (enMesas || C.modo !== 'aceptar' || !lista.length) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement('a');
      el.id = 'avisoMozo'; el.className = 'aviso-carta aviso-mozo'; el.href = '/mesas#mozoPed';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    const c = lista[0];
    el.innerHTML = `<i class="bi bi-person-badge"></i><span><b>${lista.length === 1 ? 'Pedido del mozo' : `${lista.length} pedidos de los mozos`}</b>
      ${esc(nombreMesa(c))}${c.mesero ? ` · ${esc(c.mesero)}` : ''}${lista.length > 1 ? ` y ${lista.length - 1} más` : ''}</span><span class="ver">Ver</span>`;
  }
  const frase = (l, repite) => (l.length === 1
    ? `${repite ? 'Sigue esperando el pedido del mozo' : 'Pedido del mozo'}. ${nombreMesa(l[0])}.`
    : `${repite ? 'Siguen esperando' : 'Llegaron'} ${l.length} pedidos de los mozos: ${l.map(nombreMesa).join(', ')}.`);

  async function revisarCaja() {
    let lista;
    try {
      const r = await fetch('/api/mesas/mozo', { headers: { Accept: 'application/json' } });
      if (!r.ok) return;
      lista = await r.json();
    } catch (_) { return; }
    const visto = leer(), ahora = Date.now();
    if (C.modo === 'sola') {   // se imprime sola: la caja que llega primero se la queda
      for (const c of lista) {
        try {
          const r = await fetch(`/api/mesas/mozo/${c.id}/aceptar`, { method: 'POST', headers: { Accept: 'application/json' } });
          if (!r.ok) continue;   // otra caja ya la imprimió
          const d = await r.json();
          if (d.item_ids && d.item_ids.length) {
            avisar(`Comanda del mozo. ${nombreMesa(c)}.`);
            await imprimir(`/mesas/pedidos/${d.pedido_id}/comanda?auto_print=1&item_ids=${d.item_ids.join(',')}`);
          }
        } catch (_) { /* se reintenta en la próxima vuelta */ }
      }
      if (lista.length && window.MesasRecargar) window.MesasRecargar();
      return;
    }
    cartel(lista);
    const nuevos = lista.filter((c) => !visto[c.id]);
    const viejos = lista.filter((c) => visto[c.id] && ahora - visto[c.id] >= REPETIR);
    const sigue = {};
    lista.forEach((c) => { sigue[c.id] = visto[c.id] || ahora; });
    [...nuevos, ...viejos].forEach((c) => { sigue[c.id] = ahora; });
    guardar(sigue);
    if (nuevos.length) { avisar(frase(nuevos, false)); if (window.MesasRecargar) window.MesasRecargar(); }
    else if (viejos.length) avisar(frase(viejos, true));
  }

  // ---------------------------------------------------------------- En el celular del mozo
  async function revisarMozo() {
    if (document.hidden) return;
    let lista;
    try {
      const r = await fetch('/api/mesas/mozo/rechazos', { headers: { Accept: 'application/json' } });
      if (!r.ok) return;
      lista = await r.json();
    } catch (_) { return; }
    if (!lista.length) return;
    avisar(lista.length === 1 ? `Rechazaron el pedido de la ${nombreMesa(lista[0])}.` : `Rechazaron ${lista.length} pedidos.`, true);
    const texto = lista.map((c) => `<p style="margin:0 0 8px"><b>${esc(nombreMesa(c))}${c.nombre ? ` (${esc(c.nombre)})` : ''}</b><br>${esc(c.motivo || '')}${c.por ? `<br><small>Lo rechazó ${esc(c.por)}</small>` : ''}</p>`).join('');
    if (window.Swal) window.Swal.fire({ icon: 'warning', title: lista.length === 1 ? 'Rechazaron un pedido' : 'Rechazaron pedidos', html: texto, confirmButtonText: 'Entendido' });
    else alert(lista.map((c) => `${nombreMesa(c)}: ${c.motivo}`).join('\n'));
    if (window.MesaRecargar) window.MesaRecargar();
  }

  const revisar = C.caja ? revisarCaja : revisarMozo;
  revisar();
  setInterval(revisar, C.caja ? CADA : 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) revisar(); });
  window.AvisoMozo = { revisar };
})();
