// Cierre de caja — views/cierre.ejs, routes/cierre.js
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const plata = (n) => `$${Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;
  const fecha = (s) => { if (!s) return '—'; const d = new Date(String(s).replace(' ', 'T')); return `${d.toLocaleDateString('es-AR')} ${d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })}`; };
  const modal = new bootstrap.Modal($('modalCierre'));
  const fila = (a, b, extra) => `<div class="fila-resumen${extra ? ` ${extra}` : ''}"><span>${a}</span><strong>${b}</strong></div>`;

  async function api(url, metodo, cuerpo) {
    const r = await fetch(url, { method: metodo || 'GET', headers: { Accept: 'application/json', ...(cuerpo ? { 'Content-Type': 'application/json' } : {}) }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'No se pudo completar la operación');
    return d;
  }
  const salirDespues = new URLSearchParams(location.search).has('salir');   // vino desde "Cerrar sesión"
  const falla = (e) => Swal.fire({ icon: 'warning', title: e.message });

  // Resumen de un turno (abierto o cerrado)
  function htmlResumen(r, medios) {
    const m = (k) => escapeHtml(medios[k] || k);
    const metodos = Object.keys(r.porMetodo).filter((k) => r.porMetodo[k]).map((k) => fila(`&nbsp;&nbsp;${m(k)}`, plata(r.porMetodo[k]))).join('');
    const props = Object.keys(r.propinasPorMetodo).map((k) => fila(`Propinas (${m(k)})`, plata(r.propinasPorMetodo[k]))).join('');
    const movs = r.movimientos.map((x) => fila(`${x.tipo === 'ingreso' ? '+' : '−'} ${escapeHtml(x.concepto)} <span class="text-muted small">${fecha(x.fecha)}</span>`, plata(x.monto))).join('');
    return `
      ${fila(`Ventas (${r.ventas.cantidad})`, plata(r.ventas.total))}${metodos}
      ${r.ventas.descuentos > 0 ? fila('Descuentos dados', plata(r.ventas.descuentos)) : ''}
      ${r.anuladas.cantidad > 0 ? fila(`Anuladas (${r.anuladas.cantidad})`, plata(r.anuladas.total), 'text-danger') : ''}${props}
      <div class="mt-2 small text-muted">Efectivo que debería haber</div>
      ${fila('Fondo inicial', plata(r.caja.fondo_inicial))}
      ${fila('+ Efectivo cobrado', plata(r.efectivoVentas))}
      ${r.propinaEfectivo > 0 ? fila('+ Propinas en efectivo', plata(r.propinaEfectivo)) : ''}${movs}`;
  }

  // ------------------------------------------------------------ Panel del turno actual
  async function panel() {
    const d = await api('/cierre/estado');
    const cont = $('panel');
    if (!d.abierta) {
      cont.innerHTML = `<div class="card shadow-sm"><div class="card-body">
        <h5><i class="bi bi-lock me-1"></i>La caja está cerrada</h5>
        <p class="text-muted mb-3">Abrí la caja con el efectivo con el que empezás el turno (el "fondo"). Todas las ventas desde ese momento quedan en este turno.${d.exigir ? ' <strong>Mientras esté cerrada no se puede vender.</strong>' : ''}</p>
        <div class="row g-2 align-items-end"><div class="col-sm-4"><label class="form-label small mb-0" for="fondo">Efectivo inicial</label><input type="number" min="0" step="0.01" class="form-control" id="fondo" value="0"></div>
        <div class="col-auto"><button class="btn btn-success" id="btnAbrir" type="button"><i class="bi bi-unlock me-1"></i>Abrir caja</button></div></div></div></div>`;
      $('btnAbrir').addEventListener('click', async () => {
        try { await api('/cierre/abrir', 'POST', { fondo: $('fondo').value }); await panel(); } catch (e) { falla(e); }
      });
      return;
    }
    const r = d.resumen;
    cont.innerHTML = `
      <div class="row g-3">
        <div class="col-lg-7"><div class="card shadow-sm h-100"><div class="card-body">
          <div class="d-flex justify-content-between align-items-start"><h5 class="mb-1"><i class="bi bi-unlock text-success me-1"></i>Caja N° ${r.caja.id} abierta</h5><button class="btn btn-sm btn-outline-dark" id="btnActualizar" type="button"><i class="bi bi-arrow-repeat"></i></button></div>
          <div class="small text-muted mb-2">Desde ${fecha(r.caja.abierta_at)} · la abrió ${escapeHtml(r.caja.abierta_por || '')}</div>
          ${htmlResumen(r, d.medios)}
          <div class="d-flex justify-content-between align-items-end mt-3"><span class="text-muted">Efectivo esperado</span><span class="esperado">${plata(r.efectivoEsperado)}</span></div>
        </div></div></div>
        <div class="col-lg-5">
          <div class="card shadow-sm mb-3"><div class="card-body">
            <h6>Ingreso o retiro de efectivo</h6>
            <div class="row g-2"><div class="col-12"><select class="form-select" id="movTipo"><option value="egreso">Retiro (sale efectivo)</option><option value="ingreso">Ingreso (entra efectivo)</option></select></div>
            <div class="col-5"><input type="number" min="0" step="0.01" class="form-control" id="movMonto" placeholder="Monto"></div>
            <div class="col-7"><input type="text" maxlength="120" class="form-control" id="movConcepto" placeholder="Concepto (ej.: pago proveedor)"></div>
            <div class="col-12"><button class="btn btn-outline-dark w-100" id="btnMov" type="button">Anotar</button></div></div>
          </div></div>
          <div class="card shadow-sm"><div class="card-body">
            <h6>Cerrar la caja</h6>
            <label class="form-label small mb-0" for="contado">Contá el efectivo del cajón y escribilo acá</label>
            <input type="number" min="0" step="0.01" class="form-control mb-1" id="contado" placeholder="Efectivo contado">
            <div class="mb-2 fw-bold" id="difPrevia">&nbsp;</div>
            <input type="text" maxlength="300" class="form-control mb-2" id="obs" placeholder="Observaciones (opcional)">
            <button class="btn btn-danger w-100" id="btnCerrar" type="button"><i class="bi bi-lock me-1"></i>Cerrar caja</button>
          </div></div>
        </div>
      </div>`;
    $('btnActualizar').addEventListener('click', panel);
    $('contado').addEventListener('input', () => {
      const v = $('contado').value;
      if (v === '') { $('difPrevia').innerHTML = '&nbsp;'; return; }
      const dif = Math.round((Number(v) - r.efectivoEsperado) * 100) / 100;
      $('difPrevia').className = `mb-2 fw-bold ${dif === 0 ? 'dif-ok' : dif > 0 ? 'dif-sobra' : 'dif-falta'}`;
      $('difPrevia').textContent = dif === 0 ? 'Sin diferencia' : dif > 0 ? `Sobran ${plata(dif)}` : `Faltan ${plata(-dif)}`;
    });
    $('btnMov').addEventListener('click', async () => {
      try { await api('/cierre/movimientos', 'POST', { tipo: $('movTipo').value, monto: $('movMonto').value, concepto: $('movConcepto').value }); await panel(); } catch (e) { falla(e); }
    });
    $('btnCerrar').addEventListener('click', async () => {
      if ($('contado').value === '') { falla(new Error('Escribí cuánto efectivo contaste')); return; }
      const ok = await Swal.fire({ icon: 'question', title: '¿Cerrar la caja?', text: 'Después de cerrarla las ventas nuevas van a otro turno.', showCancelButton: true, confirmButtonText: 'Sí, cerrar', cancelButtonText: 'No' });
      if (!ok.isConfirmed) return;
      try {
        const res = await api('/cierre/cerrar', 'POST', { contado: $('contado').value, observaciones: $('obs').value });
        const dif = res.diferencia;
        const r2 = await Swal.fire({ icon: dif === 0 ? 'success' : 'warning', title: dif === 0 ? 'Caja cerrada sin diferencia' : dif > 0 ? `Caja cerrada: sobran ${plata(dif)}` : `Caja cerrada: faltan ${plata(-dif)}`,
          showCancelButton: true, confirmButtonText: 'Imprimir cierre', cancelButtonText: 'Listo' });
        if (r2.isConfirmed) await imprimirOculto(`/cierre/${res.id}/imprimir?auto_print=1`);
        if (salirDespues) { document.querySelector('form[action="/logout"]').submit(); return; }
        await panel(); await historial();
      } catch (e) { falla(e); }
    });
  }

  // ------------------------------------------------------------ Historial
  async function historial() {
    const d = await api('/cierre/historial');
    $('historial').innerHTML = d.filas.length ? d.filas.map((c) => `
      <tr data-id="${c.id}"><td>${c.id}</td><td>${fecha(c.abierta_at)}</td><td>${fecha(c.cerrada_at)}</td><td>${escapeHtml(c.cerrada_por || '')}</td>
      <td class="text-end">${c.ventas ? plata(c.ventas.total) : '—'}</td><td class="text-end">${plata(c.efectivo_esperado)}</td><td class="text-end">${plata(c.efectivo_contado)}</td>
      <td class="text-end fw-bold ${c.diferencia === 0 ? 'dif-ok' : c.diferencia > 0 ? 'dif-sobra' : 'dif-falta'}">${c.diferencia === 0 ? 'Sin diferencia' : c.diferencia > 0 ? `+${plata(c.diferencia)}` : `−${plata(-c.diferencia)}`}</td></tr>`).join('')
      : '<tr><td colspan="8" class="text-center text-muted py-3">Todavía no hay cierres.</td></tr>';
  }

  $('historial').addEventListener('click', async (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (!tr) return;
    try {
      const d = await api(`/cierre/${tr.dataset.id}`);
      const c = d.resumen.caja;
      $('cierreTitulo').textContent = `Cierre de caja N° ${c.id}`;
      $('cierreCuerpo').innerHTML = `<div class="small text-muted mb-2">${fecha(c.abierta_at)} → ${fecha(c.cerrada_at)} · ${escapeHtml(c.abierta_por || '')} / ${escapeHtml(c.cerrada_por || '')}</div>
        ${htmlResumen(d.resumen, d.medios)}
        <div class="d-flex justify-content-between mt-2"><span>Esperado</span><strong>${plata(c.efectivo_esperado)}</strong></div>
        <div class="d-flex justify-content-between"><span>Contado</span><strong>${plata(c.efectivo_contado)}</strong></div>
        <div class="d-flex justify-content-between"><span>Diferencia</span><strong class="${c.diferencia === 0 ? 'dif-ok' : c.diferencia > 0 ? 'dif-sobra' : 'dif-falta'}">${plata(c.diferencia)}</strong></div>
        ${c.observaciones ? `<div class="small mt-2">Observaciones: ${escapeHtml(c.observaciones)}</div>` : ''}
        ${d.resumen.anuladasDespues > 0 ? `<div class="alert alert-warning py-2 mt-2 small mb-0">Después del cierre se anularon ${d.resumen.anuladasDespues} venta(s) de este turno: los totales de arriba ya las excluyen.</div>` : ''}`;
      $('cierrePie').innerHTML = '<button class="btn btn-outline-dark" id="btnImprimirCierre" type="button"><i class="bi bi-printer me-1"></i>Imprimir</button><button class="btn btn-secondary" data-bs-dismiss="modal" type="button">Cerrar</button>';
      $('btnImprimirCierre').addEventListener('click', () => imprimirOculto(`/cierre/${c.id}/imprimir?auto_print=1`));
      modal.show();
    } catch (err) { falla(err); }
  });

  panel().catch(falla);
  historial().catch(falla);
})();
