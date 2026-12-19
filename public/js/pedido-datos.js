// Formulario con los datos de un pedido (views/partials/pedido-datos.ejs): envío o retiro, cliente conocido, pago.
window.PedidoDatos = function (form) {
  'use strict';
  const campo = (n) => form.elements[n];
  const grupo = (n) => form.querySelector(`[data-grupo="${n}"]`);
  const valor = (n) => grupo(n).querySelector('.on').dataset.v;
  const oyentes = [];
  const conocidos = form.querySelector('#pConocidos');
  let espera;

  function elegir(n, v) { grupo(n).querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === v)); }
  function pintar() {
    const envio = valor('entrega') === 'envio';
    form.querySelectorAll('.solo-envio').forEach((x) => { x.hidden = !envio; });
    campo('direccion').required = envio;
    const efectivo = campo('medio_previsto').value === 'efectivo' && !(campo('pagado') && campo('pagado').checked);
    form.querySelectorAll('.solo-efectivo').forEach((x) => { x.hidden = !efectivo; });
    oyentes.forEach((f) => f());
  }
  ['entrega', 'canal'].forEach((n) => grupo(n).addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { elegir(n, b.dataset.v); pintar(); } }));
  form.addEventListener('change', pintar);
  campo('costo_envio').addEventListener('input', pintar);

  // Cliente que ya pidió antes: se completa con un toque
  async function buscarConocidos(q) {
    if (q.replace(/\s/g, '').length < 3) { conocidos.replaceChildren(); return; }
    const r = await fetch(`/pedidos/clientes?q=${encodeURIComponent(q)}`, { headers: { Accept: 'application/json' } }).catch(() => null);
    const lista = r && r.ok ? await r.json() : [];
    conocidos.replaceChildren(...lista.map((c) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn btn-sm w-100 text-start mt-2';
      b.textContent = [c.nombre, c.telefono, c.direccion].filter(Boolean).join(', ');
      b.addEventListener('click', () => {
        campo('contacto').value = c.nombre; campo('contacto_tel').value = c.telefono || '';
        campo('direccion').value = c.direccion || ''; campo('referencia').value = c.referencia || '';
        conocidos.replaceChildren();
      });
      return b;
    }));
  }
  ['contacto', 'contacto_tel'].forEach((n) => campo(n).addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(() => buscarConocidos(campo(n).value), 250); }));
  pintar();

  return {
    alCambiar: (f) => oyentes.push(f),
    envio: () => (valor('entrega') === 'envio' ? Number(campo('costo_envio').value) || 0 : 0),
    leer: () => ({
      entrega: valor('entrega'), canal: valor('canal'), ...Object.fromEntries(['contacto', 'contacto_tel', 'direccion', 'referencia', 'hora_prometida', 'costo_envio', 'medio_previsto', 'paga_con'].map((n) => [n, campo(n).value])),
      pagado: !!(campo('pagado') && campo('pagado').checked),
    }),
    llenar: (p) => {
      elegir('entrega', p.entrega); elegir('canal', p.canal);
      ['contacto', 'contacto_tel', 'direccion', 'referencia', 'hora_prometida', 'costo_envio', 'medio_previsto', 'paga_con'].forEach((n) => { campo(n).value = p[n] ?? ''; });
      conocidos.replaceChildren(); pintar();
    },
    limpiar: () => { form.reset(); conocidos.replaceChildren(); elegir('entrega', 'envio'); elegir('canal', 'telefono'); pintar(); },
  };
};
