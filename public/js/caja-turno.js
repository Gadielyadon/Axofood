// Turno de caja desde cualquier pantalla de venta: abrir, anotar retiros y cerrar, con ventanas que aparecen solas cuando hacen falta.
// Lo usan Caja, Pedidos y Mesas (el cobro avisa y ofrece abrir la caja). La pantalla completa es "Cierre de caja".
window.CajaTurno = (function () {
  'use strict';
  const plata = (n) => `$${Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;
  const hora = (s) => new Date(String(s).replace(' ', 'T')).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
  const dia = (s) => new Date(String(s).replace(' ', 'T')).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'numeric' });
  let situacion = null;
  const oyentes = [];

  const api = (url, cuerpo) => Conexion.pedir(url, cuerpo);
  // Si no hay internet, se sigue con lo último que se supo de la caja
  async function actualizar() {
    try {
      situacion = { ...await api('/cierre/estado'), al: Date.now() };
      try { localStorage.setItem('axo.turno', JSON.stringify(situacion)); } catch (_) { /* sin lugar */ }
    } catch (e) {
      if (!e.sinRed) throw e;
      if (!situacion) { try { situacion = JSON.parse(localStorage.getItem('axo.turno')); } catch (_) { /* nada guardado */ } }
      situacion = { medios: {}, ...situacion, sinRed: true };
    }
    oyentes.forEach((f) => f(situacion));
    return situacion;
  }

  const avisoSinRed = (que) => Swal.fire({ icon: 'info', title: 'Sin internet', text: `Para ${que} hace falta conexión. Cobrar, podés cobrar igual: las ventas se guardan en este equipo y suben solas.` });

  // Devuelve true si la caja quedó abierta; 'seguir' si eligió vender sin abrirla; false si canceló
  async function abrir({ porVenta = false } = {}) {
    const s = situacion && !situacion.sinRed ? situacion : await actualizar();
    if (s.sinRed) { await avisoSinRed('abrir la caja'); return false; }
    if (s.abierta) return true;
    const r = await Swal.fire({
      title: porVenta ? 'La caja está cerrada. ¿La abrimos?' : 'Abrir la caja',
      html: `<div class="text-start"><label class="form-label" for="ctFondo">¿Con cuánto efectivo empezás?</label>
        <div class="input-group input-group-lg"><span class="input-group-text">$</span><input type="number" min="0" step="any" inputmode="decimal" class="form-control" id="ctFondo" value="${Number(s.fondo_sugerido) || 0}"></div>
        <div class="form-text">Es el cambio que ya hay en el cajón. Las ventas que hagas desde ahora quedan en este turno.</div></div>`,
      confirmButtonText: 'Abrir caja', showCancelButton: true, cancelButtonText: porVenta ? 'Ahora no' : 'Cancelar',
      showDenyButton: porVenta === 'cobro' && !s.exigir, denyButtonText: 'Cobrar sin abrir', reverseButtons: false,
      didOpen: () => { const i = document.getElementById('ctFondo'); i.focus(); i.select(); i.addEventListener('keydown', (e) => { if (e.key === 'Enter') Swal.clickConfirm(); }); },
      preConfirm: async () => {
        try { return await api('/cierre/abrir', { fondo: document.getElementById('ctFondo').value || 0 }); } catch (e) { Swal.showValidationMessage(e.message); return false; }
      },
    });
    if (r.isDenied) return 'seguir';
    await actualizar();
    if (!r.isConfirmed) return false;
    Swal.fire({ toast: true, position: 'top', icon: 'success', title: 'Caja abierta', showConfirmButton: false, timer: 1800 });
    return true;
  }

  async function movimiento() {
    const r = await Swal.fire({
      title: 'Retiro o ingreso de efectivo',
      html: `<div class="text-start">
        <div class="seg w-100 mb-3" id="ctTipo"><button type="button" class="on flex-fill justify-content-center" data-t="egreso">Sale plata</button><button type="button" class="flex-fill justify-content-center" data-t="ingreso">Entra plata</button></div>
        <label class="form-label" for="ctMonto">Monto</label><div class="input-group mb-3"><span class="input-group-text">$</span><input type="number" min="0" step="any" inputmode="decimal" class="form-control" id="ctMonto"></div>
        <label class="form-label" for="ctConcepto">¿Por qué?</label><input class="form-control" id="ctConcepto" maxlength="120" placeholder="Ej: pago al panadero"></div>`,
      confirmButtonText: 'Anotar', showCancelButton: true, focusConfirm: false,
      didOpen: (p) => { p.querySelectorAll('#ctTipo button').forEach((b) => b.addEventListener('click', () => p.querySelectorAll('#ctTipo button').forEach((x) => x.classList.toggle('on', x === b)))); document.getElementById('ctMonto').focus(); },
      preConfirm: async () => {
        try {
          return await api('/cierre/movimientos', { tipo: document.querySelector('#ctTipo .on').dataset.t, monto: document.getElementById('ctMonto').value, concepto: document.getElementById('ctConcepto').value });
        } catch (e) { Swal.showValidationMessage(e.message); return false; }
      },
    });
    if (r.isConfirmed) { await actualizar(); Swal.fire({ toast: true, position: 'top', icon: 'success', title: 'Anotado', showConfirmButton: false, timer: 1600 }); }
  }

  // Muestra lo vendido, pide contar el efectivo y cierra. Devuelve true si se cerró.
  async function cerrar() {
    if (!await Conexion.subirAntesDeCerrar()) return false;
    const s = await actualizar();
    if (s.sinRed) { await avisoSinRed('cerrar la caja'); return false; }
    if (!s.abierta) return true;
    const t = s.resumen;
    const fila = (a, b, c = '') => `<div class="d-flex justify-content-between align-items-baseline gap-3 py-1 ${c}"><span>${a}</span><strong class="text-nowrap">${b}</strong></div>`;
    const metodos = Object.keys(t.porMetodo).filter((k) => t.porMetodo[k]).map((k) => fila(escapeHtml(s.medios[k] || k), plata(t.porMetodo[k]), 'text-muted')).join('');
    const r = await Swal.fire({
      title: 'Cerrar la caja',
      html: `<div class="text-start">
        ${s.pedidos_por_cobrar ? `<div class="alert alert-warning py-2">${s.pedidos_por_cobrar === 1 ? 'Queda 1 pedido sin cobrar' : `Quedan ${s.pedidos_por_cobrar} pedidos sin cobrar`}. Si los cobrás después, entran en el próximo turno.</div>` : ''}
        ${s.mesas_abiertas ? `<div class="alert alert-warning py-2">${s.mesas_abiertas === 1 ? 'Hay 1 mesa abierta' : `Hay ${s.mesas_abiertas} mesas abiertas`}. Lo que se cobre después entra en el próximo turno.${s.efectivo_mesas_a_medias ? ` Ojo: ya hay ${plata(s.efectivo_mesas_a_medias)} en efectivo de mesas que pagaron una parte; está en la caja pero no figura acá.` : ''}</div>` : ''}
        ${fila(`Vendido (${t.ventas.cantidad})`, plata(t.ventas.total))}${metodos}
        <hr class="my-2">${fila('Efectivo que tiene que haber', plata(t.efectivoEsperado), 'fs-5')}
        <label class="form-label mt-3" for="ctContado">¿Cuánto efectivo contaste?</label>
        <div class="input-group input-group-lg"><span class="input-group-text">$</span><input type="number" min="0" step="any" inputmode="decimal" class="form-control" id="ctContado"></div>
        <div class="fw-bold mt-2" id="ctDif" style="min-height:1.5em" role="status"></div>
        <input class="form-control mt-1" id="ctObs" maxlength="300" placeholder="Observaciones (opcional)"></div>`,
      confirmButtonText: 'Cerrar caja', showCancelButton: true, focusConfirm: false,
      didOpen: () => {
        const c = document.getElementById('ctContado'), dif = document.getElementById('ctDif');
        c.focus();
        c.addEventListener('input', () => {
          if (c.value === '') { dif.textContent = ''; return; }
          const d = Math.round((Number(c.value) - t.efectivoEsperado) * 100) / 100;
          dif.textContent = d === 0 ? 'Coincide justo' : d > 0 ? `Sobran ${plata(d)}` : `Faltan ${plata(-d)}`;
          dif.className = `fw-bold mt-2 ${d === 0 ? 'text-success' : d < 0 ? 'text-danger' : ''}`;
        });
      },
      preConfirm: async () => {
        const v = document.getElementById('ctContado').value;
        if (v === '') { Swal.showValidationMessage('Escribí cuánto efectivo contaste'); return false; }
        try { return await api('/cierre/cerrar', { contado: v, observaciones: document.getElementById('ctObs').value }); } catch (e) { Swal.showValidationMessage(e.message); return false; }
      },
    });
    if (!r.isConfirmed) return false;
    const c = r.value;
    await actualizar();
    const fin = await Swal.fire({ icon: 'success', title: 'Caja cerrada', text: c.diferencia === 0 ? 'El efectivo coincide justo.' : c.diferencia > 0 ? `Sobran ${plata(c.diferencia)}.` : `Faltan ${plata(-c.diferencia)}.`, confirmButtonText: 'Listo', showDenyButton: true, denyButtonText: 'Imprimir cierre' });
    if (fin.isDenied) await imprimirOculto(`/cierre/${c.id}/imprimir?auto_print=1`);
    return true;
  }

  // Antes de cobrar: true = se puede seguir
  async function antesDeCobrar() {
    // Con la caja abierta no hace falta volver a preguntar en cada venta (una consulta menos por internet)
    if (situacion?.abierta && !situacion.sinRed && Date.now() - situacion.al < 10 * 60000) return true;
    if (!Conexion.hay()) return true;
    const s = await actualizar();
    if (s.sinRed || s.abierta) return true;
    return (await abrir({ porVenta: 'cobro' })) !== false;
  }

  // Al entrar a la Caja: ofrece abrirla, o avisa que quedó abierta de otro día
  async function alEntrar() {
    const s = await actualizar();
    if (s.sinRed) return;
    if (!s.abierta) {
      let visto = null;
      try { visto = sessionStorage.getItem('cajaAhoraNo'); } catch (_) { /* sin almacenamiento */ }
      if (visto) return;
      if (await abrir({ porVenta: true }) === false) { try { sessionStorage.setItem('cajaAhoraNo', '1'); } catch (_) { /* sin almacenamiento */ } }
    } else if (s.de_otro_dia) {
      const r = await Swal.fire({ icon: 'warning', title: 'La caja quedó abierta de otro día', text: `Se abrió el ${dia(s.resumen.caja.abierta_at)} a las ${hora(s.resumen.caja.abierta_at)}. Conviene cerrarla y empezar un turno nuevo.`, confirmButtonText: 'Cerrarla ahora', showCancelButton: true, cancelButtonText: 'Seguir con esa' });
      if (r.isConfirmed && await cerrar()) await abrir();
    }
  }

  return { actualizar, abrir, cerrar, movimiento, antesDeCobrar, alEntrar, plata, hora, alCambiar: (f) => oyentes.push(f) };
})();
