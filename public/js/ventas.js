// Historial de ventas — views/ventas.ejs, routes/ventas.js
(function () {
  'use strict';
  const { esAdmin } = window.__VENTAS__;
  const $ = (id) => document.getElementById(id);
  const plata = (n) => `$${Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;
  const fecha = (s) => { const d = new Date(String(s).replace(' ', 'T')); return `${d.toLocaleDateString('es-AR')} ${d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })}`; };
  const nombreMetodo = (clave, mapa) => (mapa && mapa[clave]) || clave;
  // Con la sesión vencida responde un error claro (no la página de login)
  const pedirJson = (url, opciones = {}) => fetch(url, { ...opciones, headers: { Accept: 'application/json', ...(opciones.headers || {}) } });
  let pagina = 1;
  let cajerosCargados = false;
  const nombresMedios = {};
  document.querySelectorAll('#fMetodo option').forEach((o) => { if (o.value) nombresMedios[o.value] = o.textContent; });

  function consulta(p) {
    const q = new URLSearchParams({ pagina: String(p) });
    const campos = { q: 'fBuscar', estado: 'fEstado', metodo: 'fMetodo', hora_desde: 'fHoraDesde', hora_hasta: 'fHoraHasta' };
    if (esAdmin) Object.assign(campos, { desde: 'fDesde', hasta: 'fHasta', cajero: 'fCajero' });
    for (const [k, id] of Object.entries(campos)) { const v = $(id) && $(id).value; if (v) q.set(k, v); }
    return q;
  }

  async function cargar(p) {
    pagina = p || 1;
    const q = consulta(pagina);
    if (esAdmin) $('btnExcel').href = `/ventas/export?${['desde', 'hasta', 'q', 'hora_desde', 'hora_hasta'].filter((k) => q.get(k)).map((k) => `${k}=${encodeURIComponent(q.get(k))}`).join('&')}`;
    try {
      const r = await pedirJson(`/ventas/datos?${q}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudo cargar');
      dibujar(d);
    } catch (e) {
      $('filas').innerHTML = `<tr><td colspan="8" class="text-center text-danger py-4">${escapeHtml(e.message)}</td></tr>`;
    }
  }

  function dibujar(d) {
    const dma = (f) => String(f).split('-').reverse().join('/');
    const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
    const nombreDia = (f) => `${DIAS[new Date(`${f}T12:00:00`).getDay()]} ${dma(f).slice(0, 5)}`;
    const franja = d.franja ? ` · de ${d.franja.desde || '06:00'} a ${d.franja.hasta || '05:59'} hs` : '';
    // Cada día del local va de las 6 de la mañana a las 6 de la mañana siguiente: la noche se ve entera
    $('periodo').textContent = d.desde === d.hasta ? `${nombreDia(d.desde)} · ${franja ? `solo${franja.slice(2)}` : 'la noche entera, aunque pase las 12'}` : `Del ${dma(d.desde)} al ${dma(d.hasta)}${franja || ' · cada día de 6 a 6'}`;
    if (esAdmin && !cajerosCargados) {
      cajerosCargados = true;
      $('fCajero').innerHTML = '<option value="">Todos</option>' + d.cajeros.map((n) => `<option>${escapeHtml(n)}</option>`).join('');
    }
    const r = d.resumen;
    const kpi = (clase, titulo, valor, sub) => `<div class="col-6 col-lg-3"><div class="kpi ${clase}"><div class="t">${titulo}</div><div class="n">${valor}</div><div class="s">${sub}</div></div></div>`;
    $('resumen').innerHTML =
      kpi('t-verde', 'Vendido', plata(r.total_validas), `${r.validas} ${r.validas === 1 ? 'venta' : 'ventas'}`) +
      kpi('rojo', 'Anuladas', plata(r.total_anuladas), `${r.anuladas} ${r.anuladas === 1 ? 'venta' : 'ventas'} (no suman)`) +
      kpi('', 'Ticket promedio', plata(r.validas ? r.total_validas / r.validas : 0), 'por venta válida') +
      (r.descuentos > 0 ? kpi('', 'Descuentos dados', plata(r.descuentos), 'en las ventas válidas') : '') +
      (r.propinas > 0 ? kpi('', 'Propinas', plata(r.propinas), 'aparte de lo vendido') : '');
    const totalNoche = new Map((d.noches || []).map((n) => [n.dia, n]));
    let diaAnterior = null;
    const titulo = (dia) => {
      const n = totalNoche.get(dia) || { ventas: 0, total: 0 };
      return `<tr class="fila-noche"><td colspan="8"><div class="noche-cab"><b>${nombreDia(dia)}</b><span>${n.ventas} ${n.ventas === 1 ? 'venta' : 'ventas'} · ${plata(n.total)}</span></div></td></tr>`;
    };
    $('filas').innerHTML = d.filas.length ? d.filas.map((f) => `${f.dia !== diaAnterior ? titulo(diaAnterior = f.dia) : ''}
      <tr data-id="${f.id}" class="${f.anulada_at ? 'anulada' : ''}">
        <td><strong>${escapeHtml(f.referencia || '—')}</strong></td>
        <td>${String(f.id).padStart(6, '0')}</td>
        <td>${fecha(f.fecha)}</td>
        <td>${escapeHtml(f.creado_por || '')}</td>
        <td>${escapeHtml(f.cliente)}</td>
        <td>${escapeHtml(nombreMetodo(f.forma_pago, { ...nombresMedios, mixto: 'Mixto' }))}</td>
        <td class="text-end">${plata(f.total)}</td>
        <td class="estado">${f.anulada_at ? '<span class="insignia-anulada">Anulada</span>' : '<span class="insignia-ok">Válida</span>'}</td>
      </tr>`).join('') : '<tr><td colspan="8" class="text-center text-muted py-4">No hay ventas con esos filtros.</td></tr>';
    $('infoPagina').textContent = `Página ${d.pagina} de ${d.paginas} · ${r.cantidad} ${r.cantidad === 1 ? 'venta' : 'ventas'}`;
    $('btnAnterior').disabled = d.pagina <= 1;
    $('btnSiguiente').disabled = d.pagina >= d.paginas;
  }

  // ------------------------------------------------------------ Detalle de una venta
  const modal = new bootstrap.Modal($('modalVenta'));

  async function abrir(id) {
    const r = await pedirJson(`/ventas/${id}`);
    const d = await r.json();
    if (!r.ok) { Swal.fire({ icon: 'warning', title: d.error || 'No se pudo abrir la venta' }); return; }
    const f = d.factura;
    $('ventaTitulo').textContent = `${f.referencia ? `${f.referencia} · ` : ''}Comprobante ${String(f.id).padStart(6, '0')}`;
    const lineas = d.detalles.map((i) => `<tr><td>${Number(i.cantidad).toLocaleString('es-AR')}×</td><td>${escapeHtml(i.nombre)}</td><td class="text-end">${plata(i.subtotal)}</td></tr>`).join('');
    const pagos = d.pagos.map((p) => `<div class="d-flex justify-content-between"><span>${escapeHtml(nombreMetodo(p.metodo, d.medios))}${p.referencia ? ` <span class="text-muted">(${escapeHtml(p.referencia)})</span>` : ''}</span><strong>${plata(p.monto)}</strong></div>`).join('');
    const subtotal = f.total + f.descuento - (f.envio || 0);
    $('ventaCuerpo').innerHTML = `
      ${f.anulada_at ? `<div class="alert alert-danger py-2"><strong>VENTA ANULADA</strong><br><span class="small">${escapeHtml(f.anulada_por || '')} · ${fecha(f.anulada_at)}<br>Motivo: ${escapeHtml(f.anulada_motivo || '')}</span></div>` : ''}
      <div class="small text-muted mb-2">${fecha(f.fecha)} · Atendió ${escapeHtml(f.creado_por || '—')} · Cliente ${escapeHtml(f.cliente_nombre)}${f.caja_id ? ` · Caja N° ${f.caja_id}` : ''}</div>
      <table class="table table-sm"><tbody>${lineas}</tbody></table>
      ${f.descuento > 0 ? `<div class="d-flex justify-content-between"><span>Subtotal</span><span>${plata(subtotal)}</span></div><div class="d-flex justify-content-between text-success"><span>Descuento ${escapeHtml(f.descuento_detalle || '')}</span><span>− ${plata(f.descuento)}</span></div>` : ''}
      ${f.envio > 0 ? `<div class="d-flex justify-content-between"><span>Envío</span><span>${plata(f.envio)}</span></div>` : ''}
      <div class="d-flex justify-content-between fs-5 fw-bold border-top pt-1 mt-1"><span>Total</span><span>${plata(f.total)}</span></div>
      <div class="mt-2">${pagos}</div>
      ${f.propina > 0 ? `<div class="d-flex justify-content-between mt-1 text-muted"><span>Propina (${escapeHtml(nombreMetodo(f.propina_metodo, d.medios))})</span><span>${plata(f.propina)}</span></div>` : ''}`;
    $('ventaPie').innerHTML = `
      <button class="btn btn-outline-dark" id="btnReimprimir" type="button"><i class="bi bi-printer me-1"></i>Ticket cliente</button>
      ${f.pedido_id ? '<button class="btn" id="btnReimprimirCocina" type="button">Ticket cocina</button>' : ''}
      ${esAdmin && !f.anulada_at ? '<button class="btn btn-danger" id="btnAnular" type="button"><i class="bi bi-x-octagon me-1"></i>Anular venta</button>' : ''}
      <button class="btn btn-secondary" type="button" data-bs-dismiss="modal">Cerrar</button>`;
    $('btnReimprimir').addEventListener('click', () => imprimirOculto(`/api/facturas/${f.id}/imprimir?embed=1&auto_print=1`));
    if ($('btnReimprimirCocina')) $('btnReimprimirCocina').addEventListener('click', () => imprimirOculto(`/mesas/pedidos/${f.pedido_id}/tickets?cliente=0&cocina=1&auto_print=1`));
    const anular = $('btnAnular');
    if (anular) anular.addEventListener('click', () => anularVenta(f));
    modal.show();
  }

  async function anularVenta(f) {
    const r = await Swal.fire({
      icon: 'warning', title: `¿Anular la venta ${String(f.id).padStart(6, '0')}?`, html: `Por <strong>${plata(f.total)}</strong>. Sale de todos los reportes, vuelve el stock y deja de aparecer en cocina. <b>No se puede deshacer.</b>`,
      input: 'text', inputPlaceholder: 'Motivo (obligatorio)', inputAttributes: { maxlength: 200 },
      showCancelButton: true, confirmButtonText: 'Sí, anular', cancelButtonText: 'No', confirmButtonColor: '#C62828',
      inputValidator: (v) => (String(v || '').trim() ? null : 'Escribí el motivo de la anulación'),
    });
    if (!r.isConfirmed) return;
    const resp = await pedirJson(`/ventas/${f.id}/anular`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ motivo: r.value }) });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) { Swal.fire({ icon: 'error', title: data.error || 'No se pudo anular' }); return; }
    modal.hide();
    Swal.fire({ toast: true, position: 'top', icon: 'success', title: 'Venta anulada', showConfirmButton: false, timer: 2200 });
    cargar(pagina);
  }

  $('filas').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) abrir(tr.dataset.id); });
  $('filtros').addEventListener('submit', (e) => { e.preventDefault(); cargar(1); });
  ['fEstado', 'fMetodo', 'fCajero'].forEach((id) => { if ($(id)) $(id).addEventListener('change', () => cargar(1)); });
  $('btnAnterior').addEventListener('click', () => cargar(pagina - 1));
  $('btnSiguiente').addEventListener('click', () => cargar(pagina + 1));
  cargar(1);
})();
