// Agotados en las pantallas de venta (Caja y cada mesa): los botones .prod-card con data-id.
//  · Lo agotado a mano sale con la cinta AGOTADO y no se puede cargar. Lo que no tiene stock dice "Sin stock".
//  · Quien tiene el permiso "Marcar agotados" (cajero, administrador): mantener apretado el producto (o clic derecho)
//    → "Agotado hasta mañana" / "Agotado hasta que lo active" / "Ya hay".
//  · Botón #btnAgotados: la lista de lo agotado, para volver a activarlo con un toque.
// Se actualiza solo cada 20 segundos, así lo que marca la caja aparece en el celular del mozo.
(function () {
  'use strict';
  const C = window.__AGOTADOS__ || {};
  const grid = document.getElementById('gridProductos');
  let mapa = C.mapa || {};
  let etag = null;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const bloqueaStock = () => !!C.bloquearStock;
  const avisar = (t, tipo) => (window.Swal ? Swal.fire({ toast: true, position: 'top', timer: 2200, showConfirmButton: false, icon: tipo || 'info', title: t }) : alert(t));

  function nombreDe(card) { const n = card.querySelector('.nombre'); return n ? n.textContent.trim() : 'Este producto'; }
  const manual = (q) => q && (q.agotado === 'manual' || q.agotado === 'manana');
  const bloqueado = (q) => manual(q) || (q && q.agotado === 'stock' && bloqueaStock());

  // ---- Pintar cada botón
  function pintar() {
    if (!grid) return;
    grid.querySelectorAll('.prod-card[data-id]').forEach((c) => {
      const q = mapa[c.dataset.id];
      const a = manual(q);
      c.classList.toggle('agotado-manual', !!a);
      c.classList.toggle('agotado', !!(q && q.agotado));
      c.setAttribute('aria-disabled', bloqueado(q) ? 'true' : 'false');
      let cinta = c.querySelector('.cinta-agotado');
      if (a && !cinta) { cinta = document.createElement('span'); cinta.className = 'cinta-agotado'; cinta.textContent = 'Agotado'; c.appendChild(cinta); }
      if (!a && cinta) cinta.remove();
      let quedan = c.querySelector('.quedan');
      const conCuenta = q && q.quedan != null;
      if (conCuenta && !quedan) { quedan = document.createElement('span'); quedan.className = 'quedan'; c.insertBefore(quedan, c.querySelector('.info')); }
      if (quedan) {
        quedan.hidden = !conCuenta || a || (q.quedan > 5 && !q.poco);
        quedan.textContent = conCuenta ? (q.quedan > 0 ? `Quedan ${q.quedan}` : 'Sin stock') : '';
      }
    });
    const n = Object.values(mapa).filter((q) => q.agotado).length;
    const b = document.getElementById('btnAgotados');
    if (b) {
      b.hidden = !n && !C.puede;
      const k = b.querySelector('.n'); if (k) { k.textContent = n; k.hidden = !n; }
    }
  }

  async function actualizar() {
    try {
      const r = await fetch('/api/agotados', { headers: { Accept: 'application/json', ...(etag ? { 'If-None-Match': etag } : {}) }, cache: 'no-cache' });
      if (r.status === 304) return;
      if (!r.ok) return;
      etag = r.headers.get('ETag');
      mapa = await r.json();
      pintar();
    } catch (_) { /* sin internet: queda lo último que se sabía */ }
  }

  // ---- Marcar / activar
  async function cambiar(id, accion, nombre) {
    const r = await fetch(`/api/agotados/${id}`, { method: accion === 'activar' ? 'DELETE' : 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: accion === 'activar' ? undefined : JSON.stringify({ hasta: accion }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { avisar(d.message || d.error || 'No se pudo cambiar', 'error'); return; }
    avisar(accion === 'activar' ? `${nombre}: hay de nuevo` : `${nombre}: agotado ${accion === 'manual' ? 'hasta que lo actives' : 'hasta mañana'}`, 'success');
    etag = null;
    await actualizar();
  }
  async function menu(card) {
    if (!C.puede || !window.Swal) return;
    const id = card.dataset.id, nombre = nombreDe(card), q = mapa[id];
    if (manual(q)) {
      const r = await Swal.fire({ title: esc(nombre), html: `Está agotado <b>${q.agotado === 'manual' ? 'hasta que lo actives' : 'hasta mañana'}</b>.`, icon: 'info',
        showCancelButton: true, confirmButtonText: 'Ya hay: activarlo', cancelButtonText: 'Dejarlo agotado' });
      if (r.isConfirmed) cambiar(id, 'activar', nombre);
      return;
    }
    const r = await Swal.fire({
      title: `¿Se terminó ${esc(nombre)}?`,
      html: 'Queda en gris con la cinta <b>AGOTADO</b> en la Caja, en las mesas y en la carta, y no se puede cargar.',
      showDenyButton: true, showCancelButton: true,
      confirmButtonText: 'Agotado hasta mañana', denyButtonText: 'Hasta que lo active', cancelButtonText: 'Cancelar',
      confirmButtonColor: '#CF2F2B', denyButtonColor: '#5B6470', reverseButtons: false,
      footer: '<small>"Hasta mañana" vuelve solo a las 6 de la mañana.</small>',
    });
    if (r.isConfirmed) cambiar(id, 'manana', nombre);
    else if (r.isDenied) cambiar(id, 'manual', nombre);
  }

  // ---- Toque, mantener apretado y clic derecho
  if (grid) {
    let t = null, largo = false, x0 = 0, y0 = 0;
    grid.addEventListener('pointerdown', (e) => {
      const c = e.target.closest('.prod-card[data-id]'); if (!c || !C.puede) return;
      largo = false; x0 = e.clientX; y0 = e.clientY;
      clearTimeout(t);
      t = setTimeout(() => { largo = true; if (navigator.vibrate) try { navigator.vibrate(20); } catch (_) { /* */ } menu(c); }, 550);
    });
    const cortar = () => clearTimeout(t);
    grid.addEventListener('pointerup', cortar);
    grid.addEventListener('pointercancel', cortar);
    grid.addEventListener('pointermove', (e) => { if (Math.abs(e.clientX - x0) > 10 || Math.abs(e.clientY - y0) > 10) cortar(); });
    grid.addEventListener('contextmenu', (e) => {
      const c = e.target.closest('.prod-card[data-id]'); if (!c || !C.puede) return;
      e.preventDefault(); cortar(); largo = true; menu(c);
    });
    // Va antes que el toque normal de la pantalla: si está agotado, no se carga
    grid.addEventListener('click', (e) => {
      const c = e.target.closest('.prod-card[data-id]'); if (!c) return;
      if (largo) { largo = false; e.preventDefault(); e.stopImmediatePropagation(); return; }
      const q = mapa[c.dataset.id];
      if (bloqueado(q)) {
        e.preventDefault(); e.stopImmediatePropagation();
        avisar(manual(q) ? `${nombreDe(c)} está agotado${C.puede ? ' (mantené apretado para activarlo)' : ''}` : `${nombreDe(c)}: no hay stock`, 'warning');
      }
    }, true);
  }

  // ---- Lista de agotados
  async function abrirLista() {
    if (!window.Swal) return;
    const r = await fetch('/api/agotados/lista', { headers: { Accept: 'application/json' } }).catch(() => null);
    const l = r && r.ok ? await r.json() : [];
    const filas = l.map((p) => `<li class="ag-fila"><span><b>${esc(p.nombre)}</b><small>${p.agotado === 'stock' ? 'Sin stock' : p.agotado === 'manual' ? 'Hasta que lo actives' : 'Hasta mañana'}${p.por ? ` · ${esc(p.por)}` : ''}</small></span>
      ${C.puede && p.agotado !== 'stock' ? `<button type="button" class="btn btn-sm btn-success" data-activar="${p.id}" data-nombre="${esc(p.nombre)}">Ya hay</button>` : ''}</li>`).join('');
    Swal.fire({
      title: 'Agotados',
      html: l.length ? `<ul class="ag-lista">${filas}</ul>` : '<p class="text-muted mb-0">No hay nada agotado.</p>',
      footer: C.puede ? '<small>Para marcar uno, mantené apretado el producto.</small>' : '',
      confirmButtonText: 'Listo', showCloseButton: true,
      didOpen: (el) => el.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-activar]'); if (!b) return;
        b.disabled = true;
        await cambiar(b.dataset.activar, 'activar', b.dataset.nombre);
        abrirLista();
      }),
    });
  }
  const btn = document.getElementById('btnAgotados');
  if (btn) btn.addEventListener('click', abrirLista);

  pintar();
  actualizar();
  setInterval(() => { if (!document.hidden) actualizar(); }, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) actualizar(); });
  window.Agotados = { actualizar: () => { etag = null; return actualizar(); }, abrirLista };
})();
