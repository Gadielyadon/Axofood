// Stock: insumos, productos por unidad y qué gasta cada producto — views/stock.ejs, routes/stock.js
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const num = (n) => Number(n).toLocaleString('es-AR', { maximumFractionDigits: 3 });
  let d = { controlados: [], productos: [] };

  async function api(url, metodo, cuerpo) {
    const r = await fetch(url, { method: metodo || 'GET', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    const x = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(x.error || 'No se pudo guardar');
    return x;
  }
  const insumos = () => d.controlados.filter((x) => x.tipo === 'insumo');
  const hecho = (t) => Swal.fire({ toast: true, position: 'top', icon: 'success', title: t, showConfirmButton: false, timer: 1700 });
  // Guarda dentro de una ventana: si hay un error se muestra ahí mismo
  const guardar = (f) => async () => { try { await f(); return true; } catch (e) { Swal.showValidationMessage(e.message); return false; } };
  const v = (id) => $(id).value;

  async function cargar() { d = await api('/stock/datos'); dibujar(); }
  function dibujar() {
    $('listaStock').innerHTML = d.controlados.length ? d.controlados.map((x) => `
      <div class="st ${x.stock <= x.stock_minimo ? 'poco' : ''}" data-id="${x.id}">
        <div class="st-nombre">${escapeHtml(x.nombre)}<small>${x.stock <= 0 ? 'Se terminó' : x.stock <= x.stock_minimo ? 'Queda poco' : x.tipo === 'insumo' ? 'Insumo' : 'Producto'}${x.stock_minimo > 0 ? `, avisar con ${num(x.stock_minimo)}` : ''}</small></div>
        <div class="st-cant">${num(x.stock)}</div>
        <div class="st-acc"><button type="button" class="btn" data-a="ingreso"><i class="bi bi-plus-lg me-1"></i>Entró</button><button type="button" class="btn" data-a="ajuste">Contar</button><button type="button" class="btn" data-a="mas" aria-label="Más opciones de ${escapeHtml(x.nombre)}"><i class="bi bi-three-dots"></i></button></div>
      </div>`).join('') : '<div class="vacio-guia"><strong>Todavía no controlás nada</strong>Empezá con “Nuevo insumo”: pan, salchichas. Las bebidas se activan en “Qué gasta cada producto”.</div>';
    $('listaRecetas').innerHTML = d.productos.length ? d.productos.map((p) => `
      <div class="rec" data-id="${p.id}"><div class="flex-grow-1"><b>${escapeHtml(p.nombre)}</b><div class="gasta">${p.receta.length ? `Se hace con: ${p.receta.map((r) => `${num(r.cantidad)} ${escapeHtml(r.nombre)}`).join(', ')}` : p.controla_stock ? 'Cuento unidades' : 'No cuento (se agota a mano)'}</div></div>
        <button type="button" class="btn btn-sm" data-receta>Cambiar</button></div>`).join('') : '<div class="vacio-guia">Primero cargá productos.</div>';
  }

  $('segStock').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    document.querySelectorAll('#segStock button').forEach((x) => x.classList.toggle('on', x === b));
    document.querySelectorAll('.vista-st').forEach((x) => x.classList.toggle('on', x.id === `v-${b.dataset.v}`));
  });

  $('btnInsumo').addEventListener('click', async () => {
    const r = await Swal.fire({
      title: 'Nuevo insumo', confirmButtonText: 'Agregar', showCancelButton: true, focusConfirm: false,
      html: `<div class="text-start"><label class="form-label" for="iN">¿Qué es?</label><input class="form-control mb-3" id="iN" maxlength="100" placeholder="Ej: Pan de pancho">
        <div class="row g-3"><div class="col-6"><label class="form-label" for="iS">¿Cuántos hay?</label><input type="number" min="0" step="any" inputmode="decimal" class="form-control" id="iS"></div>
        <div class="col-6"><label class="form-label" for="iM">Avisar cuando queden</label><input type="number" min="0" step="any" inputmode="decimal" class="form-control" id="iM"></div></div></div>`,
      didOpen: () => $('iN').focus(),
      preConfirm: guardar(() => api('/stock/insumos', 'POST', { nombre: v('iN'), stock: v('iS'), stock_minimo: v('iM') })),
    });
    if (r.isConfirmed) { await cargar(); hecho('Agregado'); }
  });

  async function mover(x, tipo) {
    const T = { ingreso: ['Entró mercadería', '¿Cuántos entraron?', 'Sumar'], ajuste: ['Contar', '¿Cuántos hay ahora?', 'Guardar'], merma: ['Se perdió o venció', '¿Cuántos?', 'Descontar'] }[tipo];
    const r = await Swal.fire({
      title: `${T[0]}: ${x.nombre}`, confirmButtonText: T[2], showCancelButton: true, focusConfirm: false,
      html: `<div class="text-start"><p class="text-muted">El sistema dice que hay ${num(x.stock)}.</p><label class="form-label" for="mC">${T[1]}</label><input type="number" min="0" step="any" inputmode="decimal" class="form-control form-control-lg mb-3" id="mC"><input class="form-control" id="mM" maxlength="120" placeholder="Nota (opcional)"></div>`,
      didOpen: () => { $('mC').focus(); $('mC').addEventListener('keydown', (e) => { if (e.key === 'Enter') Swal.clickConfirm(); }); },
      preConfirm: guardar(() => { if (v('mC') === '') throw new Error('Escribí la cantidad'); return api(`/stock/${x.id}/mover`, 'POST', { tipo, cantidad: v('mC'), motivo: v('mM') }); }),
    });
    if (r.isConfirmed) { await cargar(); hecho('Guardado'); }
  }

  async function mas(x) {
    const movs = await api(`/stock/${x.id}/movimientos`);
    const N = { ingreso: 'Entró', ajuste: 'Conteo', merma: 'Pérdida', venta: 'Venta', anulacion: 'Anulación' };
    const insumo = x.tipo === 'insumo';
    let luego = null;
    const r = await Swal.fire({
      title: x.nombre, confirmButtonText: 'Guardar', showCancelButton: true, cancelButtonText: 'Cerrar', focusConfirm: false,
      html: `<div class="text-start">${insumo ? `<label class="form-label" for="xN">Nombre</label><input class="form-control mb-3" id="xN" maxlength="100" value="${escapeHtml(x.nombre)}">` : ''}
        <label class="form-label" for="xM">Avisar cuando queden</label><input type="number" min="0" step="any" class="form-control mb-3" id="xM" value="${x.stock_minimo}">
        <div class="d-flex gap-2 mb-3"><button type="button" class="btn btn-sm" data-l="merma">Se perdió o venció</button><button type="button" class="btn btn-sm btn-outline-danger" data-l="quitar">${insumo ? 'Eliminar' : 'Dejar de controlar'}</button></div>
        <div style="max-height:220px;overflow:auto">${movs.map((m) => `<div class="d-flex justify-content-between gap-3 py-1 border-top"><span>${N[m.tipo] || m.tipo}${m.motivo ? `, ${escapeHtml(m.motivo)}` : ''}<small class="text-muted d-block">${new Date(m.fecha.replace(' ', 'T')).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short', hour12: false })} ${escapeHtml(m.usuario || '')}</small></span><strong class="text-nowrap">${m.cantidad > 0 ? '+' : ''}${num(m.cantidad)}</strong></div>`).join('') || '<p class="text-muted">Sin movimientos todavía.</p>'}</div></div>`,
      didOpen: (p) => p.querySelectorAll('[data-l]').forEach((b) => b.addEventListener('click', () => { luego = b.dataset.l; Swal.close(); })),
      preConfirm: guardar(() => api(`/stock/${x.id}`, 'PUT', { stock_minimo: v('xM'), ...(insumo ? { nombre: v('xN') } : {}) })),
    });
    if (luego === 'merma') return mover(x, 'merma');
    if (luego === 'quitar') {
      const s = await Swal.fire({ icon: 'warning', title: insumo ? `¿Eliminar ${x.nombre}?` : `¿Dejar de controlar ${x.nombre}?`, showCancelButton: true, confirmButtonText: 'Sí', cancelButtonText: 'No' });
      if (!s.isConfirmed) return null;
      try { await (insumo ? api(`/stock/${x.id}`, 'DELETE') : api(`/stock/${x.id}`, 'PUT', { controla_stock: 0 })); } catch (e) { return Swal.fire({ icon: 'error', title: e.message }); }
      return cargar();
    }
    if (r.isConfirmed) { await cargar(); hecho('Guardado'); }
    return null;
  }
  $('listaStock').addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const x = d.controlados.find((c) => c.id === Number(b.closest('.st').dataset.id));
    if (b.dataset.a === 'mas') mas(x).catch((er) => Swal.fire({ icon: 'error', title: er.message })); else mover(x, b.dataset.a);
  });

  $('listaRecetas').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-receta]'); if (!b) return;
    const p = d.productos.find((c) => c.id === Number(b.closest('.rec').dataset.id));
    const hermanos = d.productos.filter((x) => x.categoria && x.categoria === p.categoria && x.id !== p.id);
    const r = await Swal.fire({
      title: p.nombre, confirmButtonText: 'Guardar', showCancelButton: true, focusConfirm: false,
      // Una sola forma por producto: no se cuenta, se cuentan unidades, o se hace con insumos
      html: `<div class="text-start">
        <div class="forma-stock" role="radiogroup" aria-label="Cómo se controla">
          <label><input type="radio" name="rForma" value="no" ${!p.receta.length && !p.controla_stock ? 'checked' : ''}><span><b>No cuento</b><small>Sándwich, pancho, hamburguesa. Cuando se termina, se marca "Agotado" a mano.</small></span></label>
          <label><input type="radio" name="rForma" value="unidades" ${!p.receta.length && p.controla_stock ? 'checked' : ''}><span><b>Cuento unidades</b><small>Se vende tal cual, como una gaseosa. Cada venta descuenta 1 y a 0 queda agotado solo.</small></span></label>
          <label><input type="radio" name="rForma" value="insumos" ${p.receta.length ? 'checked' : ''}><span><b>Se hace con insumos</b><small>Gasta pan, salchicha… Queda agotado solo cuando falta alguno.</small></span></label>
        </div>
        <div id="rInsumos" ${p.receta.length ? '' : 'hidden'}>
        <p class="form-label mt-3">Insumos que gasta cada uno</p>
        ${insumos().map((i) => `<div class="d-flex align-items-center gap-3 py-1"><label class="flex-grow-1" for="r${i.id}">${escapeHtml(i.nombre)}</label><input type="number" min="0" step="any" inputmode="decimal" class="form-control" style="width:100px" id="r${i.id}" data-i="${i.id}" placeholder="0" value="${(p.receta.find((x) => x.insumo_id === i.id) || {}).cantidad ?? ''}"></div>`).join('') || '<p class="text-muted">Todavía no cargaste insumos.</p>'}
        ${hermanos.length && insumos().length ? `<details class="mt-3"><summary>Poner los mismos insumos en otros de ${escapeHtml(p.categoria)}</summary><div class="pt-2">${hermanos.map((h) => `<div class="form-check"><input class="form-check-input" type="checkbox" id="h${h.id}" value="${h.id}" data-h><label class="form-check-label" for="h${h.id}">${escapeHtml(h.nombre)}</label></div>`).join('')}</div></details>` : ''}</div></div>`,
      didOpen: (el) => el.querySelectorAll('input[name="rForma"]').forEach((x) => x.addEventListener('change', () => { $('rInsumos').hidden = x.value !== 'insumos'; })),
      preConfirm: guardar(async () => {
        const c = Swal.getPopup();
        const forma = (c.querySelector('input[name="rForma"]:checked') || {}).value || 'no';
        const lineas = forma === 'insumos' ? [...c.querySelectorAll('[data-i]')].filter((x) => Number(x.value) > 0).map((x) => ({ insumo_id: Number(x.dataset.i), cantidad: x.value })) : [];
        if (forma === 'insumos' && !lineas.length) throw new Error('Poné cuánto gasta de al menos un insumo');
        const otros = forma === 'insumos' ? [...c.querySelectorAll('[data-h]:checked')].map((x) => Number(x.value)) : [];
        await api('/stock/receta', 'PUT', { productos: [p.id, ...otros], lineas });
        await api(`/stock/${p.id}`, 'PUT', { controla_stock: forma === 'unidades' ? 1 : 0 });
      }),
    });
    if (r.isConfirmed) { await cargar(); hecho('Guardado'); }
  });
  cargar().catch((e) => Swal.fire({ icon: 'error', title: e.message }));
})();
