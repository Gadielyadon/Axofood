// Pago mixto: una parte con un medio y el resto con otro (por ejemplo $10.000 en efectivo y el resto con QR).
// Lo usan la Caja, Pedidos y la pantalla de la mesa. Se puede montar en más de un lugar a la vez (PC y celular):
// todos muestran el mismo estado.
//
//   const pm = PagoMixto({ medios: [{ clave, nombre, icono }], total: () => 1234, alCambiar })
//   pm.montar(elemento)        dibuja el panel adentro del elemento
//   pm.pagos()                 [{ metodo, monto }, { metodo, monto }] o tira Error con el motivo
//   pm.reiniciar()             vuelve a empezar (después de cobrar)
(function () {
  'use strict';
  const plata = (n) => '$' + Math.round(Number(n) || 0).toLocaleString('es-AR');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const redondear = (n) => Math.round(Number(n) * 100) / 100;

  window.PagoMixto = function ({ medios, total, alCambiar }) {
    const lista = (medios || []).filter((m) => m && m.clave && m.clave !== 'mixto');
    const lugares = [];
    let a = lista.some((m) => m.clave === 'efectivo') ? 'efectivo' : (lista[0] || {}).clave;
    let b = (lista.find((m) => m.clave !== a) || {}).clave;
    let monto = '';

    const chips = (sel, attr, saltear) => lista.filter((m) => m.clave !== saltear).map((m) =>
      `<button type="button" class="pm-chip${m.clave === sel ? ' on' : ''}" data-${attr}="${esc(m.clave)}"><i class="bi ${esc(m.icono || 'bi-wallet2')}"></i>${esc(m.nombre)}</button>`).join('');

    function resto() { return redondear(Math.max(0, Number(total()) - (Number(monto) || 0))); }

    function dibujar(el) {
      el.innerHTML = `<div class="pm">
        <div class="pm-paso"><span class="pm-rot">Primero paga con</span><div class="pm-chips" data-fila="a">${chips(a, 'pm-a')}</div>
          <input type="number" class="form-control pm-monto" min="0" step="any" inputmode="decimal" placeholder="¿Cuánto paga así?" aria-label="Cuánto paga con el primer medio" value="${esc(monto)}"></div>
        <div class="pm-paso"><span class="pm-rot">Y el resto, <strong class="pm-resto">${plata(resto())}</strong>, con</span><div class="pm-chips" data-fila="b">${chips(b, 'pm-b', a)}</div></div>
        <div class="pm-error" hidden></div>
      </div>`;
    }
    // Al escribir el monto no se redibuja (perdería el cursor): solo se actualizan el resto y el aviso
    function refrescar(origen) {
      for (const el of lugares) {
        if (!el.isConnected) continue;
        const inp = el.querySelector('.pm-monto');
        if (inp && inp !== origen) inp.value = monto;
        const r = el.querySelector('.pm-resto'); if (r) r.textContent = plata(resto());
        const err = el.querySelector('.pm-error');
        if (err) { const e = problema(); err.hidden = !e || monto === ''; err.textContent = e || ''; }
      }
      if (alCambiar) alCambiar();
    }
    function redibujar() { lugares.forEach((el) => el.isConnected && dibujar(el)); refrescar(); }

    function problema() {
      const m = Number(monto), t = Number(total());
      if (monto === '' || !(m > 0)) return 'Poné cuánto paga con el primer medio';
      if (m >= t) return `Tiene que ser menos que ${plata(t)}. Si paga todo junto, elegí un solo medio.`;
      if (!a || !b || a === b) return 'Elegí dos medios distintos';
      return null;
    }

    return {
      montar(el) {
        if (!el) return;
        lugares.push(el);
        dibujar(el);
        el.addEventListener('click', (e) => {
          const x = e.target.closest('[data-pm-a]'), y = e.target.closest('[data-pm-b]');
          if (x) { a = x.dataset.pmA; if (b === a) b = (lista.find((m) => m.clave !== a) || {}).clave; redibujar(); }
          if (y) { b = y.dataset.pmB; redibujar(); }
        });
        el.addEventListener('input', (e) => { if (e.target.classList.contains('pm-monto')) { monto = e.target.value; refrescar(e.target); } });
      },
      listo: () => !problema(),
      problema,
      pagos() {
        const e = problema();
        if (e) throw new Error(e);
        return [{ metodo: a, monto: redondear(monto) }, { metodo: b, monto: resto() }];
      },
      enfocar() { const el = lugares.find((x) => x.isConnected && x.offsetParent); const i = el && el.querySelector('.pm-monto'); if (i) i.focus(); },
      reiniciar() { monto = ''; redibujar(); },
      actualizar: () => refrescar(),
    };
  };
})();
