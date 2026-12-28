// Tablero de pedidos por teléfono y WhatsApp — views/pedidos.ejs, routes/pedidos.js
(function () {
  'use strict';
  const { medios, negocio } = window.__PEDIDOS__;
  const $ = (id) => document.getElementById(id);
  const plata = (n) => `$${Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;
  const cant = (n) => Number(n).toLocaleString('es-AR', { maximumFractionDigits: 2 });
  const nombreMedio = (k) => (medios.find((m) => m.clave === k) || {}).nombre || k || '';
  const hm = (d) => d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
  const ETAPAS = ['cocina', 'listo', 'camino'];
  let pedidos = [];
  let firma = '';

  // WhatsApp necesita el número con código de país: 54 9 + área + número, sin 0 ni 15
  function telWhatsApp(t) {
    let d = String(t || '').replace(/\D/g, '').replace(/^00/, '');
    if (d.length < 8) return null;
    if (d.startsWith('54')) d = d.slice(2);
    d = d.replace(/^9/, '').replace(/^0/, '');
    if (d.length === 12) d = d.replace(/^(\d{2,4})15(\d{6,8})$/, (todo, a, n) => (a.length + n.length === 10 ? a + n : todo));
    if (d.length === 8) d = `11${d}`;
    return `549${d}`;
  }
  function enlaceWhatsApp(p) {
    const n = telWhatsApp(p.contacto_tel);
    if (!n) return null;
    const hola = `Hola ${p.contacto.split(' ')[0]}, te escribimos de ${negocio}. `;
    const pago = p.pagado ? '' : ` Son ${plata(p.total)}.`;
    const texto = p.etapa === 'camino' ? `Tu pedido ${p.numero} ya salió para ${p.direccion}.${pago}`
      : p.etapa === 'listo' && p.entrega === 'retiro' ? `Tu pedido ${p.numero} está listo para retirar.${pago}`
        : `Recibimos tu pedido ${p.numero} y ya lo estamos preparando.${p.hora_prometida ? ` Lo tenés a las ${p.hora_prometida}.` : ''}${pago}`;
    return `https://wa.me/${n}?text=${encodeURIComponent(hola + texto)}`;
  }

  function reloj(p) {
    if (!p.hora_prometida) {
      const m = Math.max(0, Math.floor((Date.now() - p.creado_ms) / 60000));
      return ['', m < 60 ? `hace ${m} min` : `desde las ${hm(new Date(p.creado_ms))}`];
    }
    const h = new Date(p.creado_ms); const [a, b] = p.hora_prometida.split(':').map(Number);
    h.setHours(a, b, 0, 0);
    if (h.getTime() < p.creado_ms - 3600000) h.setDate(h.getDate() + 1);   // pedido de la noche para después de medianoche
    const falta = (h - Date.now()) / 60000;
    return [falta < 0 ? 'tarde' : falta < 15 ? 'pronto' : '', `para ${p.hora_prometida}`];
  }

  function tarjeta(p) {
    const [clase, texto] = reloj(p);
    const wa = enlaceWhatsApp(p);
    const principal = p.etapa === 'cocina' ? '' : p.etapa === 'listo' && p.entrega === 'envio' ? `<button type="button" class="btn btn-primary" data-acc="salio">Salió a entregar</button>`
      : `<button type="button" class="btn btn-success" data-acc="entregar">${p.pagado ? 'Entregado' : 'Cobrar y entregar'}</button>`;
    const vuelto = !p.pagado && p.medio_previsto === 'efectivo' && p.paga_con > p.total ? `<div class="text-muted">Paga con ${plata(p.paga_con)}, llevar ${plata(p.paga_con - p.total)} de vuelto</div>` : '';
    return `<article class="ped" data-id="${p.id}">
      <div class="ped-cab"><span class="ped-num">${p.numero}</span><span class="ped-hora ${clase}">${texto}</span></div>
      <div class="ped-quien">${escapeHtml(p.contacto)}${p.contacto_tel ? `, <a href="tel:${escapeHtml(p.contacto_tel.replace(/[^\d+]/g, ''))}" class="text-reset">${escapeHtml(p.contacto_tel)}</a>` : ''}</div>
      <div class="ped-dir">${p.entrega === 'envio' ? `${escapeHtml(p.direccion)}${p.referencia ? `<small>${escapeHtml(p.referencia)}</small>` : ''}` : '<i class="bi bi-bag-check me-1"></i>Lo pasa a buscar'}</div>
      <div class="ped-items">${p.items.filter((i) => i.estado !== 'rechazado').map((i) => `<div>${cant(i.cantidad)} × ${escapeHtml(i.nombre)}${i.nota ? ` <em>${escapeHtml(i.nota)}</em>` : ''}</div>`).join('')}</div>
      <div class="ped-pago"><strong>${plata(p.total)}</strong><span class="pago ${p.pagado ? 'si' : 'no'}">${p.pagado ? 'Pagado' : `A cobrar, ${escapeHtml(nombreMedio(p.medio_previsto).toLowerCase())}`}</span></div>${vuelto}
      ${principal ? `<div class="ped-acc">${principal}</div>` : ''}
      <div class="ped-acc">
        ${wa ? `<a class="btn btn-sm" href="${escapeHtml(wa)}" target="_blank" rel="noopener"><i class="bi bi-whatsapp me-1"></i>Avisar</a>` : ''}
        ${p.entrega === 'envio' ? `<a class="btn btn-sm mini" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.direccion)}" target="_blank" rel="noopener" title="Ver en el mapa" aria-label="Ver en el mapa"><i class="bi bi-geo-alt"></i></a>` : ''}
        <button type="button" class="btn btn-sm mini" data-acc="imprimir" title="Imprimir ticket" aria-label="Imprimir ticket"><i class="bi bi-printer"></i></button>
        <button type="button" class="btn btn-sm mini" data-acc="editar" title="Corregir o cancelar" aria-label="Corregir o cancelar"><i class="bi bi-pencil"></i></button>
      </div></article>`;
  }

  function dibujar() {
    const VACIO = { cocina: 'No hay pedidos en cocina', listo: 'Nada listo por ahora', camino: 'Nadie en la calle' };
    ETAPAS.forEach((e) => {
      const l = pedidos.filter((p) => p.etapa === e).sort((a, b) => (a.hora_prometida || '99').localeCompare(b.hora_prometida || '99') || a.id - b.id);
      $(`col-${e}`).innerHTML = l.length ? l.map(tarjeta).join('') : `<div class="vacio-guia">${VACIO[e]}</div>`;
      $(`n-${e}`).textContent = l.length;
      document.querySelector(`#etapasPed [data-etapa=${e}] b`).textContent = l.length;
    });
    const curso = pedidos.filter((p) => ETAPAS.includes(p.etapa));
    const deuda = curso.filter((p) => !p.pagado).reduce((a, p) => a + p.total, 0);
    $('resumenPed').textContent = curso.length ? `${curso.length} en curso${deuda ? `, ${plata(deuda)} por cobrar` : ''}` : 'Por teléfono y WhatsApp, para enviar o retirar.';
    const fin = pedidos.filter((p) => !ETAPAS.includes(p.etapa)).reverse();
    $('terminados').innerHTML = fin.length ? fin.map((p) => `<div class="terminado ${p.etapa}" data-id="${p.id}"><strong>${p.numero}</strong><span class="flex-grow-1">${escapeHtml(p.contacto)}${p.direccion ? `, ${escapeHtml(p.direccion)}` : ''}</span><strong>${plata(p.total)}</strong>${p.etapa === 'entregado' ? '<button type="button" class="btn btn-sm" data-acc="imprimir" title="Imprimir ticket" aria-label="Imprimir ticket"><i class="bi bi-printer"></i></button>' : ''}</div>`).join('') : '<div class="vacio-guia">Los pedidos entregados hoy van a aparecer acá.</div>';
  }

  async function cargar() {
    try {
      const r = await fetch('/pedidos/datos', { headers: { Accept: 'application/json' } });
      if (!r.ok) return;
      pedidos = await r.json();
      const f = JSON.stringify(pedidos) + Math.floor(Date.now() / 60000);
      if (f !== firma) { firma = f; dibujar(); }
    } catch (_) { /* sin conexión por un momento: se reintenta solo */ }
  }
  async function accion(id, que, cuerpo, metodo) {
    const r = await fetch(`/pedidos/${id}${que ? `/${que}` : ''}`, { method: metodo || 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(cuerpo || {}) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'No se pudo completar');
    return d;
  }

  // Pago mixto: una parte con un medio y el resto con otro
  async function cobroMixto(p) {
    const pm = PagoMixto({ medios, total: () => p.total });
    const r = await Swal.fire({
      title: `Cobrar ${plata(p.total)} en dos partes`, html: '<div id="cobroMixto" class="text-start"></div>',
      showCancelButton: true, confirmButtonText: 'Cobrar', cancelButtonText: 'Volver',
      didOpen: (el) => { pm.montar(el.querySelector('#cobroMixto')); pm.enfocar(); },
      preConfirm: () => { try { return pm.pagos(); } catch (e) { Swal.showValidationMessage(e.message); return false; } },
    });
    return r.isConfirmed ? r.value : null;
  }

  async function entregar(p) {
    let formaPago = null, pagos;
    if (!p.pagado) {
      const r = await Swal.fire({
        title: `Cobrar ${plata(p.total)}`,
        html: `<p class="text-muted">Pedido ${p.numero} de ${escapeHtml(p.contacto)}. ¿Con qué pagó?</p><div class="d-grid gap-2" id="cobroMedios">${medios.map((m) => `<button type="button" class="btn btn-lg ${m.clave === p.medio_previsto ? 'btn-primary' : ''}" data-m="${escapeHtml(m.clave)}"><i class="bi ${escapeHtml(m.icono)} me-2"></i>${escapeHtml(m.nombre)}</button>`).join('')}${medios.length > 1 ? '<button type="button" class="btn btn-lg" data-m="mixto"><i class="bi bi-intersect me-2"></i>Mixto (dos medios)</button>' : ''}</div>`,
        showConfirmButton: false, showCancelButton: true,
        didOpen: (el) => el.querySelector('#cobroMedios').addEventListener('click', (e) => { const b = e.target.closest('[data-m]'); if (b) { formaPago = b.dataset.m; Swal.close(); } }),
      });
      if (!formaPago) return r;
      if (formaPago === 'mixto' && !(pagos = await cobroMixto(p))) return null;
      if (!await CajaTurno.antesDeCobrar()) return null;
    }
    await accion(p.id, 'entregar', { forma_pago: formaPago, pagos });
    Swal.fire({ toast: true, position: 'top', icon: 'success', title: `${p.numero} ${formaPago ? 'cobrado y entregado' : 'entregado'}`, showConfirmButton: false, timer: 1900 });
    return null;
  }

  const modal = new bootstrap.Modal('#modalEditar');
  const datos = PedidoDatos($('formEditar'));
  let editando = null;
  $('formEditar').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await accion(editando.id, '', datos.leer(), 'PUT'); modal.hide(); await cargar(); } catch (err) { Swal.fire({ icon: 'error', title: err.message }); }
  });
  $('btnCancelarPedido').addEventListener('click', async () => {
    const p = editando;
    modal.hide();
    if (p.pagado) { Swal.fire({ icon: 'info', title: 'Ya está cobrado', text: 'Para cancelarlo, el administrador tiene que anular la venta desde Ventas.' }); return; }
    const r = await Swal.fire({ icon: 'warning', title: `¿Cancelar el pedido ${p.numero}?`, text: 'Deja de verse en cocina.', input: 'text', inputPlaceholder: 'Motivo', inputAttributes: { maxlength: 200 }, showCancelButton: true, confirmButtonText: 'Cancelar el pedido', cancelButtonText: 'Volver', inputValidator: (v) => (String(v || '').trim() ? null : 'Escribí el motivo') });
    if (!r.isConfirmed) return;
    try { await accion(p.id, 'cancelar', { motivo: r.value }); } catch (err) { Swal.fire({ icon: 'error', title: err.message }); }
    cargar();
  });

  document.querySelector('main').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-acc]');
    if (!b) return;
    const p = pedidos.find((x) => x.id === Number(b.closest('[data-id]').dataset.id));
    if (!p) return;
    b.disabled = true;
    try {
      if (b.dataset.acc === 'salio') await accion(p.id, 'salio');
      if (b.dataset.acc === 'entregar') await entregar(p);
      if (b.dataset.acc === 'imprimir') await imprimirOculto(`/mesas/pedidos/${p.id}/tickets?cliente=1&cocina=0&auto_print=1`);
      if (b.dataset.acc === 'editar') { editando = p; datos.llenar(p); modal.show(); }
    } catch (err) { Swal.fire({ icon: 'error', title: err.message }); }
    b.disabled = false;
    cargar();
  });

  $('etapasPed').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    document.querySelectorAll('#etapasPed button').forEach((x) => x.classList.toggle('on', x === b));
    $('tableroPed').dataset.etapa = b.dataset.etapa;
  });
  cargar();
  setInterval(() => { if (!document.hidden) cargar(); }, 7000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) cargar(); });
})();
