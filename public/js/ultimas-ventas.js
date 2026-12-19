// Panel "Últimas ventas": lo vendido hoy, para volver a imprimir un ticket sin salir de la venta. Lo abre cualquier botón con data-ultimas.
(function () {
  'use strict';
  const plata = (n) => `$${Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;
  document.body.insertAdjacentHTML('beforeend', `
    <div class="offcanvas offcanvas-end ultimas" tabindex="-1" id="ultimasVentas" aria-labelledby="ultimasTitulo">
      <div class="offcanvas-header"><h5 class="offcanvas-title" id="ultimasTitulo">Ventas de hoy</h5><button type="button" class="btn-close" data-bs-dismiss="offcanvas" aria-label="Cerrar"></button></div>
      <div class="offcanvas-body pt-0">
        <input type="search" class="form-control mb-2" id="ultimasBuscar" placeholder="Número de pedido, cliente o cajero" aria-label="Buscar venta">
        <div id="ultimasLista"></div>
        <a class="btn w-100 mt-3" href="/ventas">Ver todo en Ventas</a>
      </div>
    </div>`);
  const panel = new bootstrap.Offcanvas('#ultimasVentas');
  const lista = document.getElementById('ultimasLista');
  const buscar = document.getElementById('ultimasBuscar');
  let espera;

  async function cargar() {
    const q = buscar.value.trim();
    const guardadas = Conexion.pendientes().filter((x) => !q || x.numero.toLowerCase().includes(q.toLowerCase())).reverse().map((x) => `
        <div class="uv">
          <div class="d-flex justify-content-between align-items-baseline"><strong class="fs-5">${escapeHtml(x.numero)}</strong><strong class="fs-5">${plata(x.total)}</strong></div>
          <div class="text-muted">${new Date(x.al).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })}, ${escapeHtml(x.vendedor)} <span class="badge text-bg-warning">Sin subir</span></div>
          <div class="d-flex gap-2 mt-2"><button type="button" class="btn btn-sm flex-fill" data-uv-local="cliente" data-clave="${x.clave}"><i class="bi bi-printer me-2"></i>Ticket cliente</button>
            <button type="button" class="btn btn-sm flex-fill" data-uv-local="cocina" data-clave="${x.clave}"><i class="bi bi-printer me-2"></i>Ticket cocina</button></div>
        </div>`).join('');
    try {
      const d = await Conexion.pedir(`/ventas/datos?q=${encodeURIComponent(q)}`);
      lista.innerHTML = guardadas + (d.filas.length ? d.filas.map((f) => `
        <div class="uv ${f.anulada_at ? 'uv-anulada' : ''}">
          <div class="d-flex justify-content-between align-items-baseline"><strong class="fs-5">${escapeHtml(f.referencia || `N° ${f.id}`)}</strong><strong class="fs-5">${plata(f.total)}</strong></div>
          <div class="text-muted">${new Date(f.fecha.replace(' ', 'T')).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })}, ${escapeHtml(f.creado_por || '')}${f.cliente !== 'Consumidor Final' ? `, para ${escapeHtml(f.cliente)}` : ''}${f.anulada_at ? ' <span class="badge text-bg-danger">Anulada</span>' : ''}</div>
          ${f.anulada_at ? '' : `<div class="d-flex gap-2 mt-2"><button type="button" class="btn btn-sm flex-fill" data-uv="/api/facturas/${f.id}/imprimir?embed=1&auto_print=1"><i class="bi bi-printer me-2"></i>Ticket cliente</button>
            ${f.pedido_id ? `<button type="button" class="btn btn-sm flex-fill" data-uv="/mesas/pedidos/${f.pedido_id}/tickets?cliente=0&cocina=1&auto_print=1"><i class="bi bi-printer me-2"></i>Ticket cocina</button>` : ''}</div>`}
        </div>`).join('') : guardadas ? '' : `<div class="vacio-guia">${buscar.value ? 'Ninguna venta de hoy coincide.' : '<strong>Todavía no hay ventas hoy</strong>Cuando cobres, aparecen acá.'}</div>`);
    } catch (e) { lista.innerHTML = guardadas + `<div class="vacio-guia ${e.sinRed ? '' : 'text-danger'}">${e.sinRed ? 'Las demás ventas aparecen cuando vuelva internet.' : escapeHtml(e.message)}</div>`; }
  }
  document.addEventListener('click', (e) => { if (e.target.closest('[data-ultimas]')) { buscar.value = ''; cargar(); panel.show(); } });
  buscar.addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(cargar, 250); });
  lista.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-uv], [data-uv-local]');
    if (!b) return;
    b.disabled = true;
    if (b.dataset.uvLocal) await Conexion.imprimir(b.dataset.clave, b.dataset.uvLocal);
    else await imprimirOculto(b.dataset.uv);
    b.disabled = false;
  });
})();
