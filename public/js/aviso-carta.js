// Aviso de pedidos que llegan desde la carta (QR), en cualquier pantalla del personal.
// Suena un "ding" y, si está activado, una voz dice: "Nuevo pedido de la carta. Mesa 5, a nombre de Tan."
// Fuera de Mesas aparece además un cartelito arriba que lleva a aceptarlo.
// Si nadie lo acepta, vuelve a avisar cada minuto (Carta digital → "Repetir el aviso").
// Los navegadores no dejan sonar ni hablar hasta que se toca la página una vez: si hay un aviso guardado,
// se muestra "Tocá para activar el sonido" y suena en cuanto se toca cualquier cosa.
(function () {
  'use strict';
  const C = window.__AVISO_CARTA__ || {};
  const CADA = 8000, REPETIR = 60000;
  const enMesas = location.pathname === '/mesas';
  const CLAVE = 'axo.aviso.carta';   // id → última vez que se avisó (sobrevive al cambiar de pantalla)
  const leer = () => { try { return JSON.parse(sessionStorage.getItem(CLAVE) || '{}'); } catch (_) { return {}; } };
  const guardar = (o) => { try { sessionStorage.setItem(CLAVE, JSON.stringify(o)); } catch (_) { /* sin memoria */ } };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nombreMesa = (n) => (/^\d+[a-zA-Z]?$/.test(String(n).trim()) ? `Mesa ${n}` : String(n));
  let pendientes = [];      // lo que falta decir (si todavía no se puede sonar)
  let primera = true;

  const activo = () => !navigator.userActivation || navigator.userActivation.hasBeenActive;

  function ding() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [[880, 0], [1320, 0.16]].forEach(([f, t]) => {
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

  function voz() {
    const voces = window.speechSynthesis ? speechSynthesis.getVoices() : [];
    const pref = ['es-AR', 'es-419', 'es-MX', 'es-US', 'es-ES'];
    for (const l of pref) { const v = voces.find((x) => x.lang && x.lang.replace('_', '-').toLowerCase() === l.toLowerCase()); if (v) return v; }
    return voces.find((x) => /^es/i.test(x.lang || '')) || null;
  }
  function hablar(texto) {
    if (!C.voz || !window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(texto);
    const v = voz();
    if (v) u.voice = v;
    u.lang = v ? v.lang : 'es-AR';
    u.rate = 0.95;
    speechSynthesis.speak(u);
  }
  if (window.speechSynthesis) speechSynthesis.getVoices();   // las voces se cargan de a poco: se piden de entrada

  function frase(lista, repite) {
    if (lista.length === 1) {
      const c = lista[0];
      return `${repite ? 'Sigue esperando el pedido de la carta' : 'Nuevo pedido de la carta'}. ${nombreMesa(c.mesa)}${c.nombre ? `, a nombre de ${c.nombre}` : ''}.`;
    }
    return `${repite ? 'Siguen esperando' : 'Llegaron'} ${lista.length} pedidos de la carta: ${lista.map((c) => nombreMesa(c.mesa)).join(', ')}.`;
  }

  function avisar(lista, repite) {
    if (!lista.length) return;
    if (!activo()) { pendientes = lista; mostrarDesbloqueo(); return; }
    ding();
    setTimeout(() => hablar(frase(lista, repite)), 650);
  }

  // ---- Cartelito arriba (fuera de Mesas) ----
  function cartel(lista) {
    let el = document.getElementById('avisoCarta');
    if (enMesas || !lista.length) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement('a');
      el.id = 'avisoCarta'; el.className = 'aviso-carta'; el.href = '/mesas#cartaPed';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    const c = lista[0];
    el.innerHTML = `<i class="bi bi-qr-code-scan"></i><span><b>${lista.length === 1 ? 'Pedido de la carta' : `${lista.length} pedidos de la carta`}</b>
      ${esc(nombreMesa(c.mesa))}${c.nombre ? ` · ${esc(c.nombre)}` : ''}${lista.length > 1 ? ` y ${lista.length - 1} más` : ''}</span><span class="ver">Ver</span>`;
  }

  function mostrarDesbloqueo() {
    if (document.getElementById('activarSonido')) return;
    const b = document.createElement('button');
    b.id = 'activarSonido'; b.type = 'button'; b.className = 'activar-sonido';
    b.innerHTML = '<i class="bi bi-volume-up"></i>Tocá para activar el sonido';
    document.body.appendChild(b);
  }
  // Con el primer toque en la página, suena lo que había quedado guardado
  document.addEventListener('pointerdown', () => {
    const b = document.getElementById('activarSonido'); if (b) b.remove();
    if (pendientes.length) { const l = pendientes; pendientes = []; setTimeout(() => avisar(l, false), 50); }
  }, true);

  async function revisar() {
    if (document.hidden && !primera) return;
    let lista;
    try {
      const r = await fetch('/api/mesas/carta', { headers: { Accept: 'application/json' } });
      if (!r.ok) return;
      lista = await r.json();
    } catch (_) { return; }
    cartel(lista);
    const visto = leer(), ahora = Date.now();
    const nuevos = lista.filter((c) => !visto[c.id]);
    const viejos = C.repetir ? lista.filter((c) => visto[c.id] && ahora - visto[c.id] >= REPETIR) : [];
    const sigue = {};
    lista.forEach((c) => { sigue[c.id] = visto[c.id] || ahora; });
    [...nuevos, ...viejos].forEach((c) => { sigue[c.id] = ahora; });
    guardar(sigue);   // los que ya se aceptaron o rechazaron se olvidan solos
    if (nuevos.length) avisar(nuevos, false);
    else if (viejos.length) avisar(viejos, true);
    primera = false;
  }
  revisar();
  setInterval(revisar, CADA);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) revisar(); });
  window.AvisoCarta = { revisar };   // Mesas lo llama apenas acepta o rechaza
})();
