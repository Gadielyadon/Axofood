// Pantalla de una mesa: se cargan productos como en la Caja y la cuenta queda abierta hasta que se cobra.
//   · "Pedir" manda a cocina lo nuevo e imprime la comanda de eso solo.
//   · "Cuenta" imprime la cuenta para llevar a la mesa (sin cobrar).
//   · "Cobrar" cobra todo o una parte; cuando se completa, sale el ticket y la mesa queda libre.
// Nada pide confirmación salvo cobrar y quitar algo que ya se pidió. Lo demás se puede deshacer.
(function () {
  'use strict';
  const M = window.__MESA__;
  const ID = M.pedidoId;
  const PRODUCTOS = new Map(M.productos.map((p) => [p.id, p]));
  const plata = (n) => '$' + Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 });
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const hora = (t) => (t ? String(t).slice(11, 16) : '');

  let items = [];          // ítems de la cuenta (vienen del servidor)
  let pagos = [];          // partes ya cobradas
  let nombre = '';
  let ocupado = 0;         // pedidos al servidor en curso: mientras hay, no se refresca solo
  let cola = Promise.resolve();

  // ---------------------------------------------------------------- Servidor
  async function api(url, metodo = 'GET', cuerpo) {
    const r = await fetch(`/api/mesas${url}`, { method: metodo, headers: { Accept: 'application/json', ...(cuerpo ? { 'Content-Type': 'application/json' } : {}) }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) { location.href = '/login'; throw new Error('Se venció la sesión'); }
    if (!r.ok) throw Object.assign(new Error(d.error || 'No se pudo completar'), { status: r.status });
    return d;
  }
  // Los cambios se mandan de a uno, en orden, aunque se toque rápido
  function enCola(fn) {
    ocupado++;
    const p = cola.then(fn).catch((e) => { aviso(e.message, 'error'); return cargar(); }).finally(() => { ocupado--; });
    cola = p;
    return p;
  }
  async function cargar() {
    const d = await api(`/pedidos/${ID}`);
    if (d.pedido.estado !== 'abierto') { location.href = '/mesas'; return; }
    items = d.items.filter((i) => i.estado !== 'rechazado');
    pagos = d.pagos || [];
    if (document.activeElement !== $('#aNombre')) { nombre = d.pedido.nombre || ''; $('#aNombre').value = nombre; }
    pintar();
  }

  // ---------------------------------------------------------------- Avisos cortos (con "Deshacer")
  let avisoEl = null, avisoReloj = null;
  function aviso(texto, tipo = 'ok', accion) {
    if (!avisoEl) { avisoEl = document.createElement('div'); avisoEl.className = 'aviso-mesa'; avisoEl.setAttribute('role', 'status'); document.body.append(avisoEl); }
    avisoEl.className = `aviso-mesa ${tipo}`;
    avisoEl.replaceChildren(Object.assign(document.createElement('span'), { textContent: texto }));
    if (accion) {
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: accion[0] });
      b.addEventListener('click', () => { ocultarAviso(); accion[1](); });
      avisoEl.append(b);
    }
    avisoEl.classList.add('visible');
    clearTimeout(avisoReloj);
    avisoReloj = setTimeout(ocultarAviso, accion ? 6000 : 2600);
  }
  const ocultarAviso = () => avisoEl && avisoEl.classList.remove('visible');

  // ---------------------------------------------------------------- Dibujar la cuenta
  const nuevos = () => items.filter((i) => i.estado === 'pendiente');
  const pedidos = () => items.filter((i) => i.estado !== 'pendiente');
  const envio = () => (M.llevar && M.llevar.entrega === 'envio' ? Number(M.llevar.costo_envio) || 0 : 0);   // pedidos con envío: se suma al total
  const total = () => Math.round((items.reduce((a, i) => a + Number(i.subtotal || 0), 0) + (items.length ? envio() : 0)) * 100) / 100;
  const pagado = () => Math.round(pagos.reduce((a, p) => a + Number(p.monto || 0), 0) * 100) / 100;
  const falta = () => Math.max(0, Math.round((total() - pagado()) * 100) / 100);
  const ESTADO = { enviado: ['En cocina', 'cocina'], preparando: ['Preparando', 'cocina'], listo: ['Listo', 'listo'], servido: ['', ''] };

  const EN_COCINA = ['enviado', 'preparando', 'listo'];
  function fila(it, nuevo) {
    const p = PRODUCTOS.get(it.producto_id);
    const nombreProd = escapeHtml(it.producto_nombre || (p && p.nombre) || 'Producto');
    const nota = it.nota ? `<div class="nota-linea">${escapeHtml(it.nota)}</div>` : '';
    if (nuevo) {
      return `<div class="carrito-item" data-item="${it.id}">
        <div class="nombre"><button type="button" class="editar-nota" data-nota="${it.id}">${nombreProd}</button>${nota}<div class="precio-linea">${plata(it.subtotal)}</div></div>
        <div class="qty-stepper"><button type="button" data-menos="${it.id}" aria-label="Uno menos"><i class="bi bi-dash-lg"></i></button><span>${Number(it.cantidad)}</span><button type="button" data-mas="${it.id}" aria-label="Uno más"><i class="bi bi-plus-lg"></i></button></div>
        <button type="button" class="quitar" data-quitar="${it.id}" aria-label="Quitar ${nombreProd}"><i class="bi bi-x-lg"></i></button>
      </div>`;
    }
    const [txt, cls] = ESTADO[it.estado] || ['', ''];
    return `<div class="carrito-item pedido" data-item="${it.id}">
      <span class="cant">${Number(it.cantidad)}</span>
      <div class="nombre">${nombreProd}${nota}<div class="precio-linea">${hora(it.enviado_at)}${txt ? ` · <span class="est ${cls}">${txt}</span>` : ''}</div></div>
      ${it.estado === 'listo' ? `<button type="button" class="btn btn-sm btn-success" data-entregar="${it.id}">Entregado</button>` : `<span class="monto">${plata(it.subtotal)}</span>`}
      ${M.puedeQuitar ? `<button type="button" class="quitar suave" data-sacar="${it.id}" aria-label="Quitar ${nombreProd}"><i class="bi bi-x-lg"></i></button>`
        : EN_COCINA.includes(it.estado) ? `<button type="button" class="quitar suave" data-cancelar="${it.id}" aria-label="Cancelar ${nombreProd}"><i class="bi bi-x-lg"></i></button>` : ''}
    </div>`;
  }

  function pintar() {
    const n = nuevos(), ya = pedidos();
    let html = '';
    if (!items.length) html = '<div class="carrito-vacio"><i class="bi bi-hand-index"></i>Tocá los productos para cargarlos.</div>';
    if (n.length) html += `<div class="seccion nueva"><div class="seccion-tit">Para pedir <span>${n.length}</span></div>${n.map((i) => fila(i, true)).join('')}</div>`;
    if (ya.length) html += `<div class="seccion"><div class="seccion-tit">Ya pedido</div>${ya.map((i) => fila(i, false)).join('')}</div>`;
    $('#cuentaItems').innerHTML = html;

    const t = total(), pg = pagado();
    $('#pagosParciales').innerHTML = pagos.length ? `${pagos.map((p) => `<div class="pago-parcial"><span><i class="bi bi-check2-circle me-1"></i>Pagó ${escapeHtml(nombreMedio(p.metodo))} ${hora(p.created_at)}</span><span>${plata(p.monto)}<button type="button" data-quitar-pago="${p.id}" aria-label="Quitar este pago"><i class="bi bi-x"></i></button></span></div>`).join('')}
      <div class="pago-parcial total"><span>Total de la cuenta</span><span>${plata(t)}</span></div>` : '';
    $('#rotuloTotal').textContent = pg > 0 ? 'Falta' : 'Total';
    $('#cuentaTotal').textContent = plata(pg > 0 ? falta() : t);
    $('#btnPedir').disabled = !n.length;
    $('#btnPedir').innerHTML = `<i class="bi bi-send me-2"></i>${n.length ? `Pedir (${n.reduce((a, i) => a + Number(i.cantidad), 0)})` : 'Pedir'}`;
    $('#btnCuenta').disabled = !items.length;
    $('#btnCobrar').disabled = !items.length || n.length > 0;
    $('#btnCobrar').textContent = n.length ? 'Primero pedí lo nuevo' : pg > 0 ? `Cobrar ${plata(falta())}` : 'Cobrar';
    $('#barraMovilTotal').textContent = plata(pg > 0 ? falta() : t);
    $('#barraMovilCantidad').textContent = n.length ? `Ver la cuenta · ${n.length} para pedir` : 'Ver la cuenta';
    // Cuántos de cada producto hay en la cuenta
    const cant = {};
    items.forEach((i) => { cant[i.producto_id] = (cant[i.producto_id] || 0) + Number(i.cantidad); });
    $$('.prod-card').forEach((c) => {
      const q = cant[c.dataset.id] || 0;
      c.classList.toggle('en-carrito', q > 0);
      c.querySelector('.qty-badge').textContent = q;
    });
  }
  const MEDIOS = Object.fromEntries($$('#cobroMedios .metodo-btn').map((b) => [b.dataset.metodo, b.textContent.trim()]));
  const nombreMedio = (k) => (MEDIOS[k] || k || '').toLowerCase();

  // ---------------------------------------------------------------- Agregar productos
  function agregar(productoId, { cantidad = 1, nota = '' } = {}) {
    const p = PRODUCTOS.get(productoId);
    if (!p) return;
    const igual = items.find((i) => i.estado === 'pendiente' && i.producto_id === productoId && (i.nota || '') === nota);
    // Se ve al instante; el servidor confirma atrás
    if (igual) {
      igual.cantidad = Number(igual.cantidad) + cantidad;
      igual.subtotal = Math.round(igual.cantidad * igual.precio_unitario * 100) / 100;
      pintar();
      const id = igual.id, nueva = igual.cantidad;
      return enCola(() => api(`/items/${id}`, 'PUT', { cantidad: nueva }));
    }
    const temp = { id: `t${Date.now()}${Math.random()}`, producto_id: productoId, producto_nombre: p.nombre, cantidad, nota, precio_unitario: p.precio, subtotal: Math.round(cantidad * p.precio * 100) / 100, estado: 'pendiente' };
    items.push(temp);
    pintar();
    return enCola(async () => { const r = await api(`/pedidos/${ID}/items`, 'POST', { producto_id: productoId, cantidad, nota }); temp.id = r.id; pintar(); });
  }

  // Aclaraciones y agregados (los mismos de la Caja)
  const modalNota = new bootstrap.Modal($('#modalNota'));
  let notaCtx = null;
  function abrirNota(ctx) {
    notaCtx = ctx;
    const p = PRODUCTOS.get(ctx.productoId);
    const opciones = M.opciones[ctx.productoId] || [];
    const partes = String(ctx.nota || '').split(' / ').map((x) => x.trim()).filter(Boolean);
    const elegidas = partes.filter((x) => opciones.includes(x));
    $('#notaProducto').textContent = p ? p.nombre : '';
    $('#agregados').hidden = !opciones.length;
    $('#agregados').innerHTML = opciones.map((o) => `<button type="button" aria-pressed="${elegidas.includes(o)}">${escapeHtml(o)}</button>`).join('');
    $('#notaTexto').value = partes.filter((x) => !opciones.includes(x)).join(' / ');
    $('#notaCantidad').textContent = ctx.cantidad || 1;
    $('#notaCantidadWrap').hidden = !!ctx.itemId;
    $('#notaAceptar').textContent = ctx.itemId ? 'Guardar' : 'Agregar';
    modalNota.show();
  }
  $('#agregados').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); });
  $('#notaMas').addEventListener('click', () => { $('#notaCantidad').textContent = Number($('#notaCantidad').textContent) + 1; });
  $('#notaMenos').addEventListener('click', () => { $('#notaCantidad').textContent = Math.max(1, Number($('#notaCantidad').textContent) - 1); });
  $('#notaTexto').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#notaAceptar').click(); } });
  $('#notaAceptar').addEventListener('click', () => {
    const nota = [...$$('#agregados [aria-pressed=true]').map((b) => b.textContent), $('#notaTexto').value.trim()].filter(Boolean).join(' / ').slice(0, 300);
    const ctx = notaCtx;
    modalNota.hide();
    if (!ctx) return;
    if (ctx.itemId) {
      const it = items.find((i) => String(i.id) === String(ctx.itemId));
      if (!it) return;
      it.nota = nota; pintar();
      enCola(() => api(`/items/${it.id}`, 'PUT', { nota }));
    } else agregar(ctx.productoId, { cantidad: Number($('#notaCantidad').textContent), nota });
  });
  $('#modalNota').addEventListener('shown.bs.modal', () => { if (!('ontouchstart' in window) || $('#agregados').hidden) $('#notaTexto').focus(); });

  // Tocar un producto: igual que en la Caja, se abre la ventana para la aclaración ("sin mayonesa") y la cantidad.
  // Si no hay nada que aclarar, "Agregar" (o Enter) y listo.
  $('#gridProductos').addEventListener('click', (e) => {
    const c = e.target.closest('.prod-card');
    if (!c) return;
    abrirNota({ productoId: Number(c.dataset.id) });
  });

  // ---------------------------------------------------------------- Búsqueda al instante y categorías
  let categoria = '';
  function filtrar() {
    const q = $('#buscarProducto').value.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    let visibles = 0;
    $$('.prod-card').forEach((c) => {
      const nom = c.dataset.nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const ok = (!q || q.split(/\s+/).every((w) => nom.includes(w))) && (q || !categoria || c.dataset.cat === categoria);
      c.style.display = ok ? '' : 'none';
      if (ok) visibles++;
    });
    $('#sinResultados').style.display = visibles || !$$('.prod-card').length ? 'none' : '';
    $('#limpiarBusqueda').style.visibility = q ? 'visible' : 'hidden';
  }
  $('#buscarProducto').addEventListener('input', filtrar);
  $('#buscarProducto').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const c = $$('.prod-card').find((x) => x.style.display !== 'none'); if (c) { c.click(); e.target.select(); } }
    if (e.key === 'Escape') { e.target.value = ''; filtrar(); }
  });
  $('#limpiarBusqueda').addEventListener('click', () => { $('#buscarProducto').value = ''; filtrar(); $('#buscarProducto').focus(); });
  const cats = $('#categorias');
  if (cats) cats.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    categoria = b.dataset.cat;
    $$('#categorias [data-cat]').forEach((x) => x.classList.toggle('on', x === b));
    filtrar();
  });
  filtrar();

  // ---------------------------------------------------------------- Cambios en la cuenta
  $('#cuentaItems').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const buscar = (k) => items.find((i) => String(i.id) === String(b.dataset[k]));
    if (b.dataset.mas || b.dataset.menos) {
      const it = buscar(b.dataset.mas ? 'mas' : 'menos');
      if (!it) return;
      const nueva = Number(it.cantidad) + (b.dataset.mas ? 1 : -1);
      if (nueva < 1) return quitar(it);
      it.cantidad = nueva; it.subtotal = Math.round(nueva * it.precio_unitario * 100) / 100; pintar();
      enCola(() => api(`/items/${it.id}`, 'PUT', { cantidad: nueva }));
    } else if (b.dataset.quitar) {
      const it = buscar('quitar'); if (it) quitar(it);
    } else if (b.dataset.nota) {
      const it = buscar('nota'); if (it) abrirNota({ itemId: it.id, productoId: it.producto_id, nota: it.nota });
    } else if (b.dataset.cancelar) {
      const it = buscar('cancelar');
      if (!it) return;
      const r = await Swal.fire({ icon: 'warning', title: `¿Cancelar ${it.producto_nombre}?`, text: 'Ya se pidió a la cocina. Avisale que no lo prepare.', showCancelButton: true, confirmButtonText: 'Sí, cancelar', cancelButtonText: 'No', confirmButtonColor: '#CF2F2B' });
      if (!r.isConfirmed) return;
      items = items.filter((i) => i !== it); pintar();
      enCola(() => api(`/items/${it.id}/cancelar`, 'PUT')).then(() => aviso(`${it.producto_nombre} cancelado`));
    } else if (b.dataset.sacar) {
      const it = buscar('sacar'); if (it) sacar(it);
    } else if (b.dataset.entregar) {
      const it = buscar('entregar');
      if (!it) return;
      it.estado = 'servido'; pintar();
      enCola(() => api(`/items/${it.id}/estado`, 'PUT', { estado: 'servido' }));
    }
  });
  // Quitar algo ya pedido o entregado: cuántos y por qué. Queda anotado para el control del dueño.
  const MOTIVOS = ['El cliente lo cambió o no lo quiso', 'Se cargó de más o por error', 'Se cayó o se rompió', 'Otro motivo'];
  async function sacar(it) {
    const total = Number(it.cantidad), entero = Number.isInteger(total);
    let cuantos = 1;
    const r = await Swal.fire({
      title: `Quitar ${escapeHtml(it.producto_nombre)}`,
      html: `<div class="sacar">
        ${total > 1 && entero ? `<div class="sacar-tit">¿Cuántos sacás? <small>(hay ${total})</small></div>
          <div class="qty-stepper grande"><button type="button" id="sMenos" aria-label="Uno menos"><i class="bi bi-dash-lg"></i></button><span id="sCant">1</span><button type="button" id="sMas" aria-label="Uno más"><i class="bi bi-plus-lg"></i></button></div>
          <button type="button" class="sacar-todos" id="sTodos">Sacar los ${total}</button>` : ''}
        <div class="sacar-tit">¿Por qué?</div>
        <div class="sacar-motivos" role="radiogroup">${MOTIVOS.map((m, i) => `<label><input type="radio" name="sMotivo" value="${i}"><span>${m}</span></label>`).join('')}</div>
        <textarea id="sDetalle" class="form-control" rows="2" maxlength="150" placeholder="Contá qué pasó (opcional)"></textarea>
        <p class="sacar-nota"><i class="bi bi-shield-check"></i> Queda anotado quién lo sacó y por qué.</p></div>`,
      showCancelButton: true, confirmButtonText: 'Quitar', cancelButtonText: 'Volver', confirmButtonColor: '#CF2F2B', focusConfirm: false,
      didOpen: () => {
        const pintarCant = () => { $('#sCant').textContent = cuantos; $('#sTodos').classList.toggle('on', cuantos === total); };
        if ($('#sMenos')) {
          $('#sMenos').onclick = () => { cuantos = Math.max(1, cuantos - 1); pintarCant(); };
          $('#sMas').onclick = () => { cuantos = Math.min(total, cuantos + 1); pintarCant(); };
          $('#sTodos').onclick = () => { cuantos = total; pintarCant(); };
        }
        document.querySelectorAll('input[name="sMotivo"]').forEach((x) => x.addEventListener('change', () => {
          $('#sDetalle').placeholder = x.value === '3' ? 'Escribí qué pasó' : 'Contá qué pasó (opcional)';
          if (x.value === '3') $('#sDetalle').focus();
        }));
      },
      preConfirm: () => {
        const sel = document.querySelector('input[name="sMotivo"]:checked');
        const detalle = $('#sDetalle').value.trim();
        if (!sel) return Swal.showValidationMessage('Elegí por qué se quita');
        if (sel.value === '3' && detalle.length < 3) return Swal.showValidationMessage('Escribí qué pasó');
        const motivo = sel.value === '3' ? detalle : MOTIVOS[sel.value] + (detalle ? `: ${detalle}` : '');
        return { cantidad: total > 1 && entero ? cuantos : total, motivo };
      },
    });
    if (!r.isConfirmed) return;
    const { cantidad, motivo } = r.value;
    if (cantidad >= total) items = items.filter((i) => i !== it);
    else { it.cantidad = total - cantidad; it.subtotal = Math.round(it.cantidad * it.precio_unitario * 100) / 100; }
    pintar();
    enCola(() => api(`/items/${it.id}/quitar`, 'PUT', { cantidad, motivo }))
      .then(() => aviso(`Quitaste ${cantidad} × ${it.producto_nombre}`, 'ok'));
  }
  function quitar(it) {
    items = items.filter((i) => i !== it); pintar();
    enCola(() => api(`/items/${it.id}`, 'DELETE'));
    aviso(`Quitaste ${it.producto_nombre}`, 'ok', ['Deshacer', () => agregar(it.producto_id, { cantidad: Number(it.cantidad), nota: it.nota || '' })]);
  }
  $('#pagosParciales').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-quitar-pago]');
    if (!b) return;
    const p = pagos.find((x) => String(x.id) === b.dataset.quitarPago);
    const r = await Swal.fire({ icon: 'question', title: `¿Quitar el pago de ${plata(p.monto)}?`, text: 'Usalo si se anotó por error. La plata vuelve a figurar como que falta.', showCancelButton: true, confirmButtonText: 'Quitar', cancelButtonText: 'No' });
    if (r.isConfirmed) enCola(async () => { await api(`/pedidos/${ID}/pagos/${p.id}`, 'DELETE'); await cargar(); });
  });

  // "A nombre de": se guarda solo al dejar de escribir
  let reloj = null;
  $('#aNombre').addEventListener('input', () => { clearTimeout(reloj); reloj = setTimeout(guardarNombre, 700); });
  $('#aNombre').addEventListener('blur', guardarNombre);
  $('#aNombre').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
  function guardarNombre() {
    clearTimeout(reloj);
    const v = $('#aNombre').value.trim();
    if (v === nombre) return;
    nombre = v;
    enCola(() => api(`/pedidos/${ID}/nombre`, 'PUT', { nombre: v }));
  }

  // ---------------------------------------------------------------- Pedir, cuenta, comanda
  const urlComanda = (q) => `/mesas/pedidos/${ID}/comanda?auto_print=1&${q}`;
  $('#btnPedir').addEventListener('click', async () => {
    const b = $('#btnPedir');
    b.disabled = true;
    guardarNombre();
    await cola;
    try {
      const r = await api(`/pedidos/${ID}/pedir`, 'POST', {});
      await cargar();
      if (r.item_ids.length && r.caja) {   // mozo con el celular: la comanda sale en la caja
        aviso(r.caja === 'sola' ? 'Enviado: la comanda sale en la caja' : 'Enviado a la caja: ahí lo confirman y sale la comanda');
      } else if (r.item_ids.length) {
        aviso(r.directo ? 'Listo: imprimiendo la comanda' : 'Enviado a cocina: imprimiendo la comanda');
        imprimirOculto(urlComanda(`item_ids=${r.item_ids.join(',')}`));
      }
    } catch (e) { aviso(e.message, 'error'); pintar(); }
  });
  window.MesaRecargar = () => cargar().catch(() => {});   // si en la caja rechazan un pedido, se actualiza la cuenta
  $('#btnReimprimir').addEventListener('click', () => {
    if (!pedidos().length) return aviso('Todavía no se pidió nada', 'error');
    imprimirOculto(urlComanda('incluir_impresos=1&marcar_impresos=0'));
  });
  $('#btnCuenta').addEventListener('click', async () => {
    guardarNombre();
    await cola;
    imprimirOculto(`/mesas/pedidos/${ID}/tickets?cliente=1&cocina=0&precuenta=1&marcar_impresos=0&auto_print=1`);
  });

  // ---------------------------------------------------------------- Cobrar (todo o una parte)
  const modalCobro = new bootstrap.Modal($('#modalCobro'));
  let medio = ($('#cobroMedios .metodo-btn.activo') || {}).dataset?.metodo;
  let cliente = null;
  const monto = () => Number($('#cobroMonto').value || 0);
  // Mixto: una parte con un medio y el resto (de lo que falta) con otro
  const pm = PagoMixto({
    medios: $$('#cobroMedios .metodo-btn').filter((b) => b.dataset.metodo !== 'mixto')
      .map((b) => ({ clave: b.dataset.metodo, nombre: b.textContent.trim(), icono: (b.querySelector('i').className || '').replace('bi ', '') })),
    total: () => falta(), alCambiar: () => pintarCobro(),
  });
  pm.montar($('#cobroMixto'));
  function pintarCobro() {
    const f = falta(), m = monto();
    const mixto = medio === 'mixto';
    $('#cobroMixto').hidden = !mixto;
    $('#cobroSimple').hidden = mixto;
    $$('#cobroMedios .metodo-btn').forEach((b) => b.classList.toggle('activo', b.dataset.metodo === medio));
    if (mixto) {
      $('#cobroRotulo').textContent = pagado() > 0 ? `Falta (de ${plata(total())})` : 'Total';
      $('#cobroFalta').textContent = plata(f);
      $('#cobroConfirmar').disabled = !pm.listo();
      $('#cobroConfirmar').textContent = pm.listo() ? `Cobrar ${plata(f)}${M.llevar ? '' : ' y cerrar la mesa'}` : 'Completá el pago mixto';
      return;
    }
    const efectivo = medio === 'efectivo';
    $('#cobroRotulo').textContent = pagado() > 0 ? `Falta (de ${plata(total())})` : 'Total';
    $('#cobroFalta').textContent = plata(f);
    $$('#cobroMedios .metodo-btn').forEach((b) => b.classList.toggle('activo', b.dataset.metodo === medio));
    $('#cobroVuelto').hidden = !efectivo;
    const parte = m > 0 && m < f - 0.009;
    const pagaCon = Number($('#cobroPagaCon').value || 0);
    const vuelto = efectivo ? Math.max(0, (pagaCon || m) - Math.min(m, f)) : 0;
    $('#cobroVueltoRes').hidden = !(efectivo && vuelto > 0);
    $('#cobroVueltoRes strong').textContent = plata(vuelto);
    const chips = [...new Set([Math.ceil(Math.min(m || f, f) / 1000) * 1000, Math.ceil(Math.min(m || f, f) / 5000) * 5000, Math.ceil(Math.min(m || f, f) / 10000) * 10000])].filter((v) => v > 0).slice(0, 3);
    $('#cobroChips').innerHTML = chips.map((v) => `<button type="button" data-paga="${v}">${plata(v)}</button>`).join('');
    const ok = m > 0 && (efectivo || m <= f + 0.009);
    $('#cobroConfirmar').disabled = !ok;
    $('#cobroConfirmar').textContent = !m ? 'Poné cuánto paga' : (!efectivo && m > f + 0.009) ? `No puede ser más de ${plata(f)}` : parte ? `Cobrar parte: ${plata(m)}` : `Cobrar ${plata(f)}${M.llevar ? '' : ' y cerrar la mesa'}`;
    $('#cobroAyuda').textContent = parte ? `Quedan ${plata(f - m)}. La mesa sigue abierta.` : 'Si paga una parte, la mesa sigue abierta con lo que falta.';
  }
  $('#btnCobrar').addEventListener('click', async () => {
    guardarNombre();
    await cola;
    if (M.cobraCaja && window.CajaTurno && !await CajaTurno.antesDeCobrar()) return;
    $('#cobroMonto').value = falta();
    $('#cobroPagaCon').value = '';
    pm.reiniciar();
    pintarCobro();
    modalCobro.show();
  });
  $('#modalCobro').addEventListener('shown.bs.modal', () => { $('#cobroMonto').focus(); $('#cobroMonto').select(); });
  $('#cobroMedios').addEventListener('click', (e) => { const b = e.target.closest('[data-metodo]'); if (b) { medio = b.dataset.metodo; pintarCobro(); if (medio === 'mixto') pm.enfocar(); } });
  $('#cobroMonto').addEventListener('input', pintarCobro);
  $('#cobroPagaCon').addEventListener('input', pintarCobro);
  $('#cobroChips').addEventListener('click', (e) => { const b = e.target.closest('[data-paga]'); if (b) { $('#cobroPagaCon').value = b.dataset.paga; pintarCobro(); } });
  $('.partes').addEventListener('click', (e) => {
    const b = e.target.closest('[data-partes]');
    if (!b) return;
    const n = Number(b.dataset.partes);
    $('#cobroMonto').value = n === 1 ? falta() : Math.ceil(total() / n);
    pintarCobro();
    $('#cobroMonto').focus();
  });
  $('#cobroMonto').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !$('#cobroConfirmar').disabled) $('#cobroConfirmar').click(); });
  // Cliente: opcional (por defecto, Consumidor final)
  $('#cobroAgregarCliente').addEventListener('click', () => { $('#cobroClienteWrap').hidden = false; $('#cobroAgregarCliente').hidden = true; $('#cobroCliente').focus(); });
  let clientes = [];
  $('#cobroCliente').addEventListener('input', async (e) => {
    const q = e.target.value.trim();
    cliente = clientes.find((c) => etiquetaCliente(c) === q) || null;
    if (cliente || q.length < 2) return;
    try {
      const r = await fetch(`/api/clientes/buscar?q=${encodeURIComponent(q)}`, { headers: { Accept: 'application/json' } });
      clientes = r.ok ? await r.json() : [];
      $('#cobroClientes').innerHTML = clientes.map((c) => `<option value="${escapeHtml(etiquetaCliente(c))}"></option>`).join('');
    } catch (_) { /* sin clientes */ }
  });
  const etiquetaCliente = (c) => `${c.nombre}${c.telefono ? ` (${c.telefono})` : ''}`;

  $('#cobroConfirmar').addEventListener('click', async () => {
    const b = $('#cobroConfirmar');
    b.disabled = true;
    try {
      const f = falta(), m = monto();
      let r;
      if (medio === 'mixto') {
        // Primero la parte, después el resto con el otro medio (cierra la mesa). Si el segundo falla, la parte queda anotada y se ve en la cuenta.
        const [p1, p2] = pm.pagos();
        await api(`/pedidos/${ID}/pagos`, 'POST', { metodo: p1.metodo, monto: p1.monto });
        r = await api(`/pedidos/${ID}/pagos`, 'POST', { metodo: p2.metodo, monto: p2.monto, cliente_id: cliente ? cliente.id : null, todo: true });
      } else r = await api(`/pedidos/${ID}/pagos`, 'POST', { metodo: medio, monto: m, cliente_id: cliente ? cliente.id : null, todo: m >= f - 0.009 && medio !== 'efectivo' });
      modalCobro.hide();
      const pagaCon = Number($('#cobroPagaCon').value || 0);
      const vuelto = medio === 'efectivo' ? Math.max(0, (pagaCon || m) - Math.min(m, f)) : 0;
      if (medio === 'mixto') pm.reiniciar();
      if (!r.cerrada) {
        await cargar();
        aviso(`Cobrado ${plata(m)}${vuelto ? ` (vuelto ${plata(vuelto)})` : ''}. Falta ${plata(r.falta)}`);
        return;
      }
      await Swal.fire({ icon: 'success', title: M.llevar ? 'Pedido cobrado' : 'Mesa cobrada', html: vuelto > 0 ? `Vuelto: <b style="font-size:1.6em">${plata(vuelto)}</b>` : M.llevar ? 'Quedó guardado en las ventas.' : 'La mesa quedó libre.', timer: vuelto > 0 ? undefined : 1400, showConfirmButton: vuelto > 0, confirmButtonText: 'Listo' });
      if (M.ajustes.ticketCliente) await imprimirOculto(`/mesas/pedidos/${ID}/tickets?cliente=1&cocina=0&marcar_impresos=0&auto_print=1`);
      location.href = '/mesas';
    } catch (e) {
      b.disabled = false;
      Swal.fire({ icon: 'error', title: e.message });
    }
  });

  // ---------------------------------------------------------------- Mover y liberar
  // Pedido (envío / retira): corregir los datos
  if (M.llevar) $('#btnDatosPedido').addEventListener('click', async () => {
    let entrega = M.llevar.entrega;
    const L = M.llevar;
    const r = await Swal.fire({
      title: 'Datos del pedido',
      html: `<div class="seg-entrega" role="group" aria-label="Tipo de pedido"><button type="button" class="${entrega === 'envio' ? 'on' : ''}" data-entrega="envio"><i class="bi bi-scooter"></i>Envío</button><button type="button" class="${entrega === 'retiro' ? 'on' : ''}" data-entrega="retiro"><i class="bi bi-bag"></i>Retira</button></div>
        <input id="pNombre" class="form-control mt-3" maxlength="60" placeholder="A nombre de… (opcional)" value="${escapeHtml(L.contacto === 'Pedido' ? '' : L.contacto || '')}">
        <div id="pSoloEnvio"${entrega === 'envio' ? '' : ' hidden'}><input id="pDir" class="form-control mt-2" maxlength="200" placeholder="¿Adónde va? (opcional)" value="${escapeHtml(L.direccion || '')}">
        <div class="input-group mt-2"><span class="input-group-text">Envío $</span><input id="pCosto" type="number" min="0" step="any" class="form-control" value="${Number(L.costo_envio) || 0}"></div></div>`,
      showCancelButton: true, confirmButtonText: 'Guardar', cancelButtonText: 'Cancelar', focusConfirm: false,
      didOpen: (el) => el.querySelector('.seg-entrega').addEventListener('click', (e) => {
        const b = e.target.closest('[data-entrega]'); if (!b) return;
        entrega = b.dataset.entrega;
        el.querySelectorAll('[data-entrega]').forEach((x) => x.classList.toggle('on', x === b));
        $('#pSoloEnvio').hidden = entrega !== 'envio';
      }),
      preConfirm: async () => {
        try { await api(`/llevar/${ID}`, 'PUT', { entrega, nombre: $('#pNombre').value.trim(), direccion: $('#pDir').value.trim(), costo_envio: $('#pCosto').value }); return true; } catch (e) { Swal.showValidationMessage(e.message); return false; }
      },
    });
    if (r.isConfirmed) location.reload();
  });
  if (!M.llevar) $('#btnMover').addEventListener('click', async () => {
    const mesas = (await api('/listar')).filter((m) => !m.sistema && m.estado === 'libre' && m.id !== M.mesa.id);
    if (!mesas.length) return Swal.fire({ icon: 'info', title: 'No hay mesas libres' });
    const r = await Swal.fire({ title: 'Pasar a otra mesa', input: 'select', inputOptions: Object.fromEntries(mesas.map((m) => [m.id, `${/^\d+[a-zA-Z]?$/.test(m.numero) ? 'Mesa ' : ''}${m.numero}${m.zona ? ` · ${m.zona}` : ''}`])), inputPlaceholder: 'Elegí la mesa', showCancelButton: true, confirmButtonText: 'Pasar', cancelButtonText: 'Cancelar', inputValidator: (v) => (!v ? 'Elegí una mesa' : undefined) });
    if (!r.isConfirmed) return;
    try { await api(`/pedidos/${ID}/mover`, 'PUT', { mesa_destino_id: Number(r.value) }); location.reload(); } catch (e) { Swal.fire({ icon: 'error', title: e.message }); }
  });
  $('#btnLiberar').addEventListener('click', async () => {
    if (pagos.length) return Swal.fire({ icon: 'info', title: M.llevar ? 'Ya pagó una parte' : 'La mesa ya pagó una parte', text: 'Cobrá lo que falta, o quitá los pagos si fueron por error.' });
    const conAlgo = items.length > 0;
    const r = M.llevar
      ? await Swal.fire({ icon: 'warning', title: '¿Cancelar el pedido?', text: conAlgo ? 'Se cancela todo lo cargado (avisale a la cocina) y no queda ninguna venta.' : '', showCancelButton: true, confirmButtonText: 'Sí, cancelar', cancelButtonText: 'No', confirmButtonColor: '#CF2F2B' })
      : await Swal.fire({ icon: 'warning', title: conAlgo ? '¿Liberar la mesa sin cobrar?' : '¿Liberar la mesa?', text: conAlgo ? 'Se cancela todo lo cargado y no queda ninguna venta. Usalo solo si se fueron sin consumir.' : '', showCancelButton: true, confirmButtonText: 'Liberar', cancelButtonText: 'No', confirmButtonColor: conAlgo ? '#CF2F2B' : undefined });
    if (!r.isConfirmed) return;
    // Si ya se había pedido algo, se anota por qué se cancela (para el control del dueño)
    let motivo = '';
    if (items.some((i) => i.estado !== 'pendiente')) {
      if (!M.puedeQuitar && items.some((i) => i.estado === 'servido')) return Swal.fire({ icon: 'info', title: 'Ya se entregaron productos', text: 'Para sacarlos hace falta el permiso "Quitar lo ya pedido". Pedíselo al encargado.' });
      const m = await Swal.fire({ title: '¿Por qué se cancela?', input: 'text', inputPlaceholder: 'Ej: se fueron sin consumir', showCancelButton: true, confirmButtonText: 'Cancelar todo', cancelButtonText: 'Volver', confirmButtonColor: '#CF2F2B',
        inputValidator: (v) => (!v || v.trim().length < 3 ? 'Escribí por qué' : undefined) });
      if (!m.isConfirmed) return;
      motivo = m.value.trim();
    }
    try {
      await cola;
      for (const it of items) {
        if (it.estado === 'pendiente') await api(`/items/${it.id}`, 'DELETE');
        else if (M.puedeQuitar) await api(`/items/${it.id}/quitar`, 'PUT', { motivo });
        else await api(`/items/${it.id}/cancelar`, 'PUT');
      }
      if (M.llevar) await api(`/llevar/${ID}/cancelar`, 'POST');
      else await api(`/${M.mesa.id}/liberar`, 'PUT');
      location.href = '/mesas';
    } catch (e) { Swal.fire({ icon: 'error', title: e.message }); }
  });

  // ---------------------------------------------------------------- Celular: la cuenta se abre con la barra de abajo
  $('#barraMovil').addEventListener('click', () => document.body.classList.add('cuenta-abierta'));
  $('#cerrarCuenta').addEventListener('click', () => document.body.classList.remove('cuenta-abierta'));

  // Se pone al día sola (cocina marca listo, otro equipo carga algo)
  setInterval(() => { if (!document.hidden && !ocupado && !document.querySelector('.modal.show')) cargar().catch(() => {}); }, 8000);
  cargar().catch((e) => aviso(e.message, 'error'));
})();
