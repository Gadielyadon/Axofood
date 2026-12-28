$(function () {
  // Cada línea es producto + descripción: "Hamburguesa" y "Hamburguesa — sin mayonesa" son líneas distintas.
  let carrito = {}; // { clave: { clave, id, nombre, precio, cantidad, nota } }

  // Forma de pago: arranca en el primer medio activo (los configura el administrador en Configuración → Medios de pago)
  let metodo = $('.metodo-btn').first().data('metodo') || 'efectivo';

  // Para llevar o en el local (sale en el ticket de cocina, en el del cliente y en la pantalla de Cocina)
  let servicio = 'llevar';

  const CFG = window.__CAJA__ || { opciones: {} };
  let pagaCon = null;   // efectivo que entrega el cliente (null = justo)
  // Pago mixto: una parte con un medio y el resto con otro. Se dibuja en el panel de la PC y en el del celular.
  const pm = PagoMixto({
    medios: $('.metodos').first().find('.metodo-btn').toArray().filter((b) => b.dataset.metodo !== 'mixto')
      .map((b) => ({ clave: b.dataset.metodo, nombre: b.textContent.trim(), icono: ($(b).find('i').attr('class') || '').replace('bi ', '') })),
    total: () => totalCarrito(),
  });
  $('.mixto-panel').each(function () { pm.montar(this); });

  const normalizarNota = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const claveLinea = (id, nota) => `${id}|${nota.toLowerCase()}`;

  function formatMoney(n) {
    return '$' + Math.round(Number(n) || 0).toLocaleString('es-AR');
  }

  function totalCarrito() {
    return Object.values(carrito).reduce((acc, it) => acc + it.precio * it.cantidad, 0);
  }

  function cantidadTotalCarrito() {
    return Object.values(carrito).reduce((acc, it) => acc + it.cantidad, 0);
  }

  function renderBadgesCatalogo() {
    $('.prod-card').each(function () {
      const id = String(this.dataset.id);
      // La insignia suma todas las líneas del producto (con o sin descripción)
      const cant = Object.values(carrito).filter((it) => String(it.id) === id).reduce((a, it) => a + it.cantidad, 0);
      const $badge = $(this).find('.qty-badge');
      if (cant > 0) {
        $(this).addClass('en-carrito');
        $badge.text(cant);
      } else {
        $(this).removeClass('en-carrito');
        $badge.text('0');
      }
    });
  }

  function filaCarrito(item) {
    return `
      <div class="carrito-item" data-key="${escapeHtml(item.clave)}">
        <div class="nombre">
          ${escapeHtml(item.nombre)}
          <button type="button" class="btn-nota" data-accion="nota" data-key="${escapeHtml(item.clave)}" title="Agregar o cambiar la descripción" aria-label="Editar descripción"><i class="bi bi-pencil-square"></i></button>
          <div class="precio-linea">${formatMoney(item.precio)} c/u</div>
          ${item.nota ? `<div class="nota-linea"><i class="bi bi-chat-left-text me-1"></i>${escapeHtml(item.nota)}</div>` : ''}
        </div>
        <div class="qty-stepper">
          <button type="button" data-accion="restar" data-key="${escapeHtml(item.clave)}" aria-label="Quitar uno"><i class="bi bi-dash-lg"></i></button>
          <span>${item.cantidad}</span>
          <button type="button" data-accion="sumar" data-key="${escapeHtml(item.clave)}" aria-label="Agregar uno"><i class="bi bi-plus-lg"></i></button>
        </div>
        <div class="fw-bold" style="min-width:64px; text-align:right;">${formatMoney(item.precio * item.cantidad)}</div>
      </div>`;
  }

  function renderCarrito() {
    const items = Object.values(carrito);
    const html = items.length
      ? items.map(filaCarrito).join('')
      : '<div class="carrito-vacio"><i class="bi bi-basket3"></i>Tocá un producto para agregarlo</div>';

    $('#carritoItems, #carritoItemsMovil').html(html);

    const total = totalCarrito();
    $('#carritoTotal, #carritoTotalMovil').text(formatMoney(total));
    $('#barraMovilTotal').text(formatMoney(total));
    const n = cantidadTotalCarrito();
    const cuenta = `${n} ${n === 1 ? 'producto' : 'productos'}`;
    $('#barraMovilCantidad').text(`Ver venta (${n})`);
    $('#cuentaItems').text(n ? cuenta : '');
    $('#barraMovil').toggleClass('con-items', n > 0);
    document.body.classList.toggle('hay-pedido', n > 0);
    $('#btnVaciarCarrito').toggle(n > 0);

    const hayItems = items.length > 0;
    $('#btnCobrar, #btnCobrarMovil').prop('disabled', !hayItems).text(servicio === 'pedido' ? 'Datos del pedido' : 'Cobrar');
    renderVuelto();

    renderBadgesCatalogo();
  }

  function agregarProducto(id, nombre, precio, nota = '', cantidad = 1) {
    nota = normalizarNota(nota);
    const clave = claveLinea(id, nota);
    if (!carrito[clave]) carrito[clave] = { clave, id, nombre, precio: Number(precio), cantidad: 0, nota };
    carrito[clave].cantidad += cantidad;
    renderCarrito();
  }

  function cambiarCantidad(clave, delta) {
    if (!carrito[clave]) return;
    carrito[clave].cantidad += delta;
    if (carrito[clave].cantidad <= 0) delete carrito[clave];
    renderCarrito();
  }

  // Cambia la descripción de una línea; si ya existe otra línea igual, se suman
  function cambiarNota(clave, notaNueva) {
    const it = carrito[clave];
    if (!it) return;
    notaNueva = normalizarNota(notaNueva);
    const nuevaClave = claveLinea(it.id, notaNueva);
    if (nuevaClave === clave) { it.nota = notaNueva; return renderCarrito(); }
    delete carrito[clave];
    if (carrito[nuevaClave]) carrito[nuevaClave].cantidad += it.cantidad;
    else carrito[nuevaClave] = { ...it, clave: nuevaClave, nota: notaNueva };
    renderCarrito();
  }

  // ---- ¿Con cuánto paga? Sugiere los billetes más probables y muestra el vuelto ----
  function renderVuelto() {
    const total = totalCarrito();
    $('.mixto-panel').prop('hidden', metodo !== 'mixto' || servicio === 'pedido' || !(totalCarrito() > 0));
    pm.actualizar();
    const visible = total > 0 && metodo === 'efectivo' && servicio !== 'pedido';
    if (!visible) pagaCon = null;
    const sugeridos = [...new Set([1000, 5000, 10000, 20000, 50000].map((b) => Math.ceil(total / b) * b))].filter((n) => n > total).slice(0, 3);
    $('.vuelto').prop('hidden', !visible).each(function () {
      const $v = $(this);
      $v.find('.vuelto-chips').html(sugeridos.map((n) => `<button type="button" data-paga="${n}" class="${n === pagaCon ? 'on' : ''}">${formatMoney(n)}</button>`).join(''));
      const inp = $v.find('.paga-con')[0];
      if (inp !== document.activeElement) inp.value = pagaCon ?? '';
      const dif = (pagaCon || 0) - total;
      $v.find('.vuelto-res').prop('hidden', pagaCon === null).toggleClass('falta', dif < 0).html(`<span>${dif < 0 ? 'Falta' : 'Vuelto'}</span><strong>${formatMoney(Math.abs(dif))}</strong>`);
    });
  }
  $(document).on('click', '[data-paga]', function () { const n = Number(this.dataset.paga); pagaCon = pagaCon === n ? null : n; document.activeElement.blur(); renderVuelto(); });
  $(document).on('input', '.paga-con', function () { pagaCon = this.value === '' ? null : Number(this.value) || 0; renderVuelto(); });

  // "A nombre de" (opcional): sale en el ticket y en la comanda. Los dos campos (PC y celular) van juntos.
  $(document).on('input', '.a-nombre-caja', function () { $('.a-nombre-caja').not(this).val(this.value); });
  const aNombre = () => String($('.a-nombre-caja').first().val() || '').trim().slice(0, 60);

  function vaciarCarrito() {
    pagaCon = null;
    pm.reiniciar();
    if (metodo === 'mixto') { metodo = $('.metodo-btn').first().data('metodo'); $('.metodo-btn').each(function () { $(this).toggleClass('activo', this.dataset.metodo === metodo); }); }   // la próxima venta arranca con un solo medio
    $('.a-nombre-caja').val('');
    carrito = {};
    renderCarrito();
  }

  // ---- Ventana "descripción del producto" (sin mayonesa, bien cocido, etc.) ----
  const modalNotaEl = document.getElementById('modalNota');
  const modalNota = new bootstrap.Modal(modalNotaEl);
  let notaCtx = null;   // { modo: 'agregar' | 'editar', id, nombre, precio, clave, cantidad }

  // Agregados de un toque (Productos → Opciones). Se guardan en la nota, antes de la aclaración escrita: "Mostaza / Mayonesa / bien cocido"
  function separarNota(id, nota) {
    const opciones = CFG.opciones[id] || [];
    const partes = String(nota || '').split('/').map((x) => x.trim()).filter(Boolean);
    const es = (x) => opciones.find((o) => o.toLowerCase() === x.toLowerCase());
    return { opciones, elegidas: partes.map(es).filter(Boolean), texto: partes.filter((x) => !es(x)).join(' / ') };
  }
  const notaCompleta = () => [...$('#agregados [aria-pressed=true]').map(function () { return $(this).text(); }).get(), $('#notaTexto').val().trim()].filter(Boolean).join(' / ');
  $('#agregados').on('click', 'button', function () { this.setAttribute('aria-pressed', String(this.getAttribute('aria-pressed') !== 'true')); });

  function abrirNota(ctx, notaInicial) {
    const sep = separarNota(ctx.id, notaInicial);
    notaInicial = sep.texto;
    $('#agregados').prop('hidden', !sep.opciones.length).html(sep.opciones.map((o) => `<button type="button" aria-pressed="${sep.elegidas.includes(o)}">${escapeHtml(o)}</button>`).join(''));
    notaCtx = { ...ctx, cantidad: 1 };
    $('#notaProducto').text(ctx.nombre);
    $('#notaTexto').val(notaInicial || '');
    $('#notaCantidad').text('1');
    $('#notaCantidadWrap').toggle(ctx.modo === 'agregar');
    $('#notaAceptarTexto').text(ctx.modo === 'agregar' ? 'Agregar' : 'Guardar');
    modalNota.show();
  }

  function confirmarNota() {
    if (!notaCtx) return;
    const c = notaCtx;
    notaCtx = null;
    const nota = notaCompleta();
    if (c.modo === 'agregar') agregarProducto(c.id, c.nombre, c.precio, nota, c.cantidad);
    else cambiarNota(c.clave, nota);
    modalNota.hide();
  }

  modalNotaEl.addEventListener('shown.bs.modal', () => { if (!('ontouchstart' in window) || $('#agregados').prop('hidden')) $('#notaTexto').trigger('focus').trigger('select'); });   // en el celular, si hay agregados, el teclado no los tapa
  modalNotaEl.addEventListener('hidden.bs.modal', () => { notaCtx = null; });   // Esc o "Cancelar": no se agrega nada
  $('#notaTexto').on('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); confirmarNota(); } });
  $('#notaAceptar').on('click', confirmarNota);
  // Después de tocar + o − el foco vuelve al campo, así Enter sigue confirmando
  $('#notaMas').on('click', () => { if (notaCtx && notaCtx.cantidad < 99) $('#notaCantidad').text(++notaCtx.cantidad); $('#notaTexto').trigger('focus'); });
  $('#notaMenos').on('click', () => { if (notaCtx && notaCtx.cantidad > 1) $('#notaCantidad').text(--notaCtx.cantidad); $('#notaTexto').trigger('focus'); });

  // Tocar una tarjeta de producto abre la ventana para escribir una descripción (opcional) y agregarlo
  $('#gridProductos').on('click', '.prod-card', function () {
    abrirNota({ modo: 'agregar', id: this.dataset.id, nombre: $(this).find('.nombre').text(), precio: this.dataset.precio }, '');
  });

  // Botones +/- y lápiz dentro del carrito (delegado, sirve para el panel de escritorio y el modal mobile)
  $(document).on('click', '[data-accion="sumar"]', function () { cambiarCantidad(this.dataset.key, 1); });
  $(document).on('click', '[data-accion="restar"]', function () { cambiarCantidad(this.dataset.key, -1); });
  $(document).on('click', '[data-accion="nota"]', function () {
    const it = carrito[this.dataset.key];
    if (!it) return;
    const ctx = { modo: 'editar', id: it.id, clave: it.clave, nombre: it.nombre };
    // En el celular el pedido está en una ventana: se cierra primero para que no se superpongan
    const movil = document.getElementById('modalCarritoMovil');
    const abierto = movil && movil.classList.contains('show');
    if (!abierto) return abrirNota(ctx, it.nota);
    movil.addEventListener('hidden.bs.modal', () => abrirNota(ctx, it.nota), { once: true });
    bootstrap.Modal.getInstance(movil).hide();
  });

  $('#btnVaciarCarrito').on('click', function () {
    if (Object.keys(carrito).length === 0) return;
    vaciarCarrito();
  });

  // Buscador del catálogo (filtra en el momento, sin recargar)
  let categoria = '';
  function filtrarCatalogo() {
    const q = $('#buscarProducto').val().trim().toLowerCase();
    let visibles = 0;
    $('.prod-card').each(function () {
      const coincide = this.dataset.nombre.includes(q) && (!!q || !categoria || this.dataset.cat === categoria);   // al escribir se busca en todo. Siempre true/false: con texto, toggle() lo toma como duración y alterna
      $(this).toggle(coincide);
      if (coincide) visibles++;
    });
    $('#sinResultados').toggle(visibles === 0 && $('.prod-card').length > 0);
    $('#limpiarBusqueda').toggle(q.length > 0);
  }
  $('#buscarProducto').on('input', filtrarCatalogo);
  $('#categorias').on('click', 'button', function () {
    categoria = this.dataset.cat;
    $('#buscarProducto').val('');
    $(this).addClass('on').siblings().removeClass('on');
    filtrarCatalogo();
  });
  $('#limpiarBusqueda').on('click', function () { $('#buscarProducto').val('').trigger('focus'); filtrarCatalogo(); });

  // Para llevar / En el local: sincronizado entre el panel de escritorio y el modal móvil
  $(document).on('click', '.servicio-btn', function () {
    servicio = this.dataset.servicio;
    $('.servicio-btn').each(function () { $(this).toggleClass('activo', this.dataset.servicio === servicio); });
    $('.carrito-footer').toggleClass('modo-pedido', servicio === 'pedido');
    renderCarrito();
  });

  // Forma de pago: botones con icono, sincronizados entre el panel de escritorio y el modal móvil
  $(document).on('click', '.metodo-btn', function () {
    metodo = this.dataset.metodo;
    $('.metodo-btn').each(function () { $(this).toggleClass('activo', this.dataset.metodo === metodo); });
    renderVuelto();
  });

  function urlTickets(pedidoId, cliente, cocina) {
    return `/mesas/pedidos/${pedidoId}/tickets?cliente=${cliente ? 1 : 0}&cocina=${cocina ? 1 : 0}&auto_print=1`;
  }

  // Después de cobrar: ventana con las dos opciones. Se cierra con Esc (o la X / tocando afuera) y se puede imprimir uno, otro o ambos.
  async function mostrarResultado(data, pedido) {
    const activos = data.tickets || { cliente: true, cocina: true };   // Configuración → Tickets
    const tipos = {
      cliente: { texto: 'Imprimir ticket cliente', icono: 'bi-receipt', tecla: '1' },
      cocina: { texto: 'Imprimir ticket cocina', icono: 'bi-egg-fried', tecla: '2' },
    };

    async function imprimir(tipo, $btn, $estado) {
      const esCliente = tipo === 'cliente';
      $btn.prop('disabled', true);
      try {
        // Imprime solo ese ticket desde esta misma pantalla (sin abrir otra pestaña)
        $estado.html('<span class="text-muted">Abriendo la impresión…</span>');
        if (data.local) await Conexion.imprimir(data.local, tipo);
        else await imprimirOculto(urlTickets(data.pedido_id, esCliente, !esCliente));
        $estado.html('<span class="text-success"><i class="bi bi-check-circle-fill me-1"></i>Listo</span>');
      } catch (e) {
        $estado.html('<span class="text-danger"><i class="bi bi-exclamation-triangle-fill me-1"></i>No se pudo imprimir</span>');
      }
      $btn.prop('disabled', false);
    }

    const boton = (tipo) => `
      <div class="mb-2">
        <button type="button" class="btn btn-lg w-100" data-imprimir="${tipo}">
          <i class="bi ${tipos[tipo].icono} me-2"></i>${tipos[tipo].texto}
        </button>
        <div class="small mt-1" data-estado="${tipo}" style="min-height:1.2em"></div>
      </div>`;

    let teclas = null;
    await Swal.fire({
      icon: 'success',
      title: `Pedido ${data.numero_texto} ${pedido ? 'cargado' : 'cobrado'}`,
      html: `<div class="fs-5 mb-3">Total: <strong>${formatMoney(data.total)}</strong></div>
             ${data.vuelto > 0 ? `<div class="alert alert-warning fs-4 py-2">Vuelto: <strong>${formatMoney(data.vuelto)}</strong></div>` : ''}
             ${activos.cliente ? boton('cliente') : ''}${activos.cocina ? boton('cocina') : ''}
             ${data.local ? `<div class="alert alert-warning text-start mt-3 mb-0"><strong>Sin internet:</strong> quedó guardado en este equipo y sube solo. La pantalla de Cocina todavía no lo ve: ${activos.cocina ? 'imprimí el ticket de cocina' : 'avisale a la cocina'}.</div>`
               : `<div class="mt-3 text-muted small">Ya está en Cocina para prepararlo.${pedido ? ' Seguilo en <a href="/pedidos">Pedidos</a>.' : ''}</div>`}`,
      showConfirmButton: false,
      showCloseButton: true,
      allowEscapeKey: true,
      allowOutsideClick: true,
      focusConfirm: false,
      stopKeydownPropagation: false,   // para que lleguen los atajos 1 y 2
      didOpen: (popup) => {
        $(popup).on('click', '[data-imprimir]', function () {
          const tipo = this.dataset.imprimir;
          imprimir(tipo, $(this), $(popup).find(`[data-estado="${tipo}"]`));
        });
        // Atajos: 1 = cliente, 2 = cocina
        teclas = (e) => {
          const tipo = e.key === '1' ? 'cliente' : e.key === '2' ? 'cocina' : null;
          if (tipo) $(popup).find(`[data-imprimir="${tipo}"]`).trigger('click');
        };
        document.addEventListener('keydown', teclas);
      },
      willClose: () => { if (teclas) document.removeEventListener('keydown', teclas); },
    });
  }

  async function cobrar($btn) {
    const items = Object.values(carrito).map(it => ({
      producto_id: it.id,
      nombre: it.nombre,
      cantidad: it.cantidad,
      precio: it.precio,
      nota: it.nota || '',
    }));
    if (items.length === 0) return;

    if (servicio === 'pedido') return abrirPedido();
    const formaPago = metodo || 'efectivo';
    const total = totalCarrito();
    let pagos;
    if (formaPago === 'mixto') {
      try { pagos = pm.pagos(); } catch (e) { pm.enfocar(); return Swal.fire({ icon: 'warning', title: 'Pago mixto', text: e.message }); }
    }
    if (pagaCon !== null && pagaCon < total) return Swal.fire({ icon: 'warning', title: `Faltan ${formatMoney(total - pagaCon)}`, text: 'Revisá con cuánto paga, o borralo para cobrar justo.' });
    const vuelto = pagaCon === null ? 0 : pagaCon - total;
    if (!await CajaTurno.antesDeCobrar()) return;
    const textoBoton = 'Cobrar';
    $btn.prop('disabled', true).html('<span class="spinner-border spinner-border-sm"></span>');

    try {
      const data = await Conexion.vender('venta', { items, forma_pago: formaPago, pagos, servicio, nombre: aNombre() || undefined }, { items: items.map((it) => ({ ...it })), total });
      data.vuelto = vuelto;

      // Cerrar el modal de mobile si estaba abierto
      const modalEl = document.getElementById('modalCarritoMovil');
      const modal = window.bootstrap && modalEl ? window.bootstrap.Modal.getInstance(modalEl) : null;
      if (modal) modal.hide();

      // El pedido ya está cobrado: se limpia la caja y recién después se ofrece imprimir
      vaciarCarrito();
      $btn.html(textoBoton);
      refrescar();
      await mostrarResultado(data);
    } catch (err) {
      await Swal.fire({ icon: 'error', title: 'No se pudo cobrar', text: err.message });
    } finally {
      $btn.html(textoBoton);
      renderCarrito();   // reevalúa si el botón debe quedar habilitado
    }
  }

  // ---- Turno de caja: franja de arriba ----
  CajaTurno.alCambiar((s) => {
    $('#turno').prop('hidden', false).toggleClass('abierta', !!s.abierta);
    $('#turnoTitulo').text(s.abierta ? 'Caja abierta' : s.sinRed && s.al === undefined ? 'Caja' : 'Caja cerrada');
    $('#turnoSub').text(s.sinRed ? 'Sin internet: se puede cobrar igual' : s.abierta ? `Desde las ${CajaTurno.hora(s.resumen.caja.abierta_at)}, ${CajaTurno.plata(s.resumen.ventas.total)} vendidos` : 'Abrila para que las ventas queden en un turno');
    $('.solo-abierta').toggle(s.abierta); $('.solo-cerrada').toggle(!s.abierta);
  });
  $('#btnAbrirTurno').on('click', () => CajaTurno.abrir());
  $('#btnCerrarTurno').on('click', () => CajaTurno.cerrar());
  $('#btnMovimiento').on('click', () => CajaTurno.movimiento());

  // Después de vender: total del turno y cuántos quedan de cada producto
  async function refrescar() {
    CajaTurno.actualizar().catch(() => {});
    const disp = await Conexion.pedir('/caja/disponibles').catch(() => null);
    if (!disp) return;
    $('.prod-card').each(function () {
      const q = disp[this.dataset.id];
      $(this).toggleClass('agotado', !!q && q.quedan <= 0).find('.quedan').prop('hidden', !q || (q.quedan > 5 && !q.poco)).text(q ? (q.quedan > 0 ? `Quedan ${q.quedan}` : 'Sin stock') : '');
    });
  }

  // Cuando suben las ventas guardadas, se ponen al día el total del turno y el stock
  Conexion.alSubir(refrescar);
  Conexion.prepararCaja();

  // ---- Pedido por teléfono / WhatsApp: los productos se eligen igual, y acá van los datos ----
  const modalPedido = new bootstrap.Modal('#modalPedido');
  const formPedido = PedidoDatos(document.getElementById('formPedido'));
  function abrirPedido() {
    const movil = document.getElementById('modalCarritoMovil');
    if (movil.classList.contains('show')) { movil.addEventListener('hidden.bs.modal', () => modalPedido.show(), { once: true }); bootstrap.Modal.getInstance(movil).hide(); } else modalPedido.show();
  }
  const totalPedido = () => $('#pTotal').text(formatMoney(totalCarrito() + formPedido.envio()));
  formPedido.alCambiar(totalPedido);
  document.getElementById('modalPedido').addEventListener('show.bs.modal', totalPedido);
  document.getElementById('formPedido').addEventListener('submit', async (e) => {
    e.preventDefault();
    const datos = formPedido.leer();
    if (datos.pagado && !await CajaTurno.antesDeCobrar()) return;
    const $b = $('#pGuardar').prop('disabled', true);
    try {
      const items = Object.values(carrito).map((it) => ({ producto_id: it.id, nombre: it.nombre, precio: it.precio, cantidad: it.cantidad, nota: it.nota || '' }));
      const d = await Conexion.vender('pedido', { ...datos, items }, { items, total: totalCarrito() + formPedido.envio() });
      modalPedido.hide();
      formPedido.limpiar();
      vaciarCarrito();
      $('.servicio-btn[data-servicio="llevar"]').first().trigger('click');
      refrescar();
      await mostrarResultado(d, true);
    } catch (err) { await Swal.fire({ icon: 'error', title: 'No se pudo cargar', text: err.message }); }
    $b.prop('disabled', false);
  });
  if (new URLSearchParams(location.search).has('pedido')) $('.servicio-btn[data-servicio="pedido"]').first().trigger('click');

  $('#btnCobrar').on('click', function () { cobrar($(this)); });
  $('#btnCobrarMovil').on('click', function () { cobrar($(this)); });

  renderCarrito();
  CajaTurno.alEntrar().catch(() => {});
});
