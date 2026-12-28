// Internet: avisa cuando se corta, guarda las ventas en el equipo y las sube solas cuando vuelve.
// Cada venta lleva una clave única; el servidor la guarda una sola vez aunque llegue repetida.
window.Conexion = (function () {
  'use strict';
  const { vende, quien } = window.__AXO__ || {};
  const PRE = 'axo.venta.';
  const CAIDO = [502, 503, 504];
  const almacen = {
    leer: (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch (_) { return null; } },
    poner: (k, v) => localStorage.setItem(k, JSON.stringify(v)),   // si no hay lugar, falla: quien guarda una venta tiene que enterarse
  };
  let hayRed = navigator.onLine !== false;
  let traba = null;        // por qué no suben: 'ingresar' | 'caja'
  let subiendo = null;
  let base = null;         // datos del local para armar los tickets acá
  const alSubir = [];

  const plata = (n) => `$${Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;
  const cuantas = (n) => (n === 1 ? '1 venta' : `${n} ventas`);

  // ---------------------------------------------------------------- Pedidos al servidor, con límite de tiempo
  function marcar(si) { if (si !== hayRed) { hayRed = si; pintar(); if (si) subir(); } }

  // Cualquier pedido de cualquier pantalla sirve para saber si hay internet
  const fetchReal = window.fetch.bind(window);
  window.fetch = async (...a) => {
    try {
      const r = await fetchReal(...a);
      marcar(!r.headers.has('x-guardado') && !CAIDO.includes(r.status));
      return r;
    } catch (e) {
      if (e.name !== 'AbortError') marcar(false);
      throw e;
    }
  };
  const sinRed = () => Object.assign(new Error('No hay internet. Probá de nuevo cuando vuelva.'), { sinRed: true });

  async function pedir(url, cuerpo, ms = 8000) {
    const corte = new AbortController();
    const reloj = setTimeout(() => corte.abort(), ms);
    let r, d;
    try {
      r = await fetch(url, { method: cuerpo ? 'POST' : 'GET', signal: corte.signal, headers: { Accept: 'application/json', ...(cuerpo ? { 'Content-Type': 'application/json' } : {}) }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
      if (CAIDO.includes(r.status)) throw sinRed();
      d = await r.text();
    } catch (e) {
      if (e.name === 'AbortError') marcar(false);
      throw sinRed();
    } finally { clearTimeout(reloj); }
    try { d = JSON.parse(d); } catch (_) { d = null; }
    if (!r.ok) throw Object.assign(new Error((d && d.error) || 'No se pudo completar la operación'), { status: r.status });
    if (d === null) throw sinRed();   // contestó otra cosa (por ejemplo, la página de ingreso de un wifi público)
    return d;
  }

  // ---------------------------------------------------------------- Ventas guardadas en el equipo
  const pendientes = () => {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k.startsWith(PRE)) { const x = almacen.leer(k); if (x) out.push(x); }
    }
    return out.sort((a, b) => a.al - b.al);
  };
  const buscar = (clave) => almacen.leer(PRE + clave) || recientes.get(clave);
  const recientes = new Map();   // ya subidas, por si se pide el ticket enseguida

  function claveNueva() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // A1, A2, A3… (la letra es de este equipo; vuelve a 1 cada día)
  function numeroLocal() {
    const dia = new Date().toLocaleDateString('es-AR');
    const letra = almacen.leer('axo.equipo') || 'X' + 'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.floor(Math.random() * 24)];
    almacen.poner('axo.equipo', letra);
    const n = almacen.leer('axo.numero');
    const sigue = n && n.dia === dia ? n.n + 1 : 1;
    almacen.poner('axo.numero', { dia, n: sigue });
    return letra + sigue;
  }

  function guardar(tipo, clave, cuerpo, info) {
    const x = { clave, tipo, cuerpo, ...info, al: Date.now(), numero: numeroLocal(), vendedor: quien };
    almacen.poner(PRE + clave, x);
    pintar();
    const b = base || {};
    return { local: clave, total: x.total, numero_texto: x.numero, tickets: b.tickets || { cliente: true, cocina: true } };
  }

  // Cobra (o carga un pedido). Con internet va derecho al servidor; si no contesta, queda guardada y sube después.
  async function vender(tipo, cuerpo, info) {
    const clave = claveNueva();
    if (!hayRed) return guardar(tipo, clave, cuerpo, info);
    try {
      return await pedir(tipo === 'pedido' ? '/pedidos' : '/mesas/venta-rapida', { ...cuerpo, clave });
    } catch (e) {
      if (e.status === 401) throw new Error('Se venció la sesión. Ingresá de nuevo y volvé a cobrar.');
      if (!e.sinRed) throw e;
      return guardar(tipo, clave, cuerpo, info);
    }
  }

  function subir() {
    if (!vende) return Promise.resolve();
    if (subiendo) return subiendo;
    const tarea = async () => {
      let alguna = false;
      for (const x of pendientes()) {
        try {
          await pedir(x.tipo === 'pedido' ? '/pedidos' : '/mesas/venta-rapida',
            { ...x.cuerpo, clave: x.clave, sin_internet: { hace_ms: Math.max(0, Date.now() - x.al), numero: x.numero, vendedor: x.vendedor } }, 20000);
          recientes.set(x.clave, x);
          localStorage.removeItem(PRE + x.clave);
          alguna = true; traba = null;
          pintar();
        } catch (e) {
          if (e.sinRed) break;
          if (e.status === 401 || e.status === 403) { traba = 'ingresar'; break; }
          if (e.status === 409) { traba = 'caja'; break; }
          if (e.status >= 500) break;   // problema del servidor: se reintenta
          almacen.poner(PRE + x.clave, { ...x, error: e.message });
        }
      }
      if (alguna) alSubir.forEach((f) => f());
    };
    // Con varias pestañas abiertas sube una sola
    const conTurno = navigator.locks ? () => navigator.locks.request('axo-subir', { ifAvailable: true }, (l) => (l ? tarea() : null)) : tarea;
    subiendo = Promise.resolve().then(() => (pendientes().length ? conTurno() : null)).catch(() => {}).finally(() => { subiendo = null; pintar(); });
    pintar();
    return subiendo;
  }

  // ---------------------------------------------------------------- Franja de aviso
  let franja = null;
  function pintar() {
    if (!document.body) return;
    const n = vende ? pendientes() : [];
    const conError = n.filter((x) => x.error).length;
    let texto = '', accion = null, clase = 'aviso', icono = 'bi-wifi-off';
    if (!hayRed) {
      texto = n.length ? `Sin internet. ${cuantas(n.length)} en este equipo: ${n.length === 1 ? 'sube sola' : 'suben solas'} cuando vuelva.`
        : location.pathname === '/caja' ? 'Sin internet. Seguí cobrando: las ventas se guardan acá y suben solas.' : 'Sin internet. Lo que ves puede no estar al día.';
      if (vende && location.pathname !== '/caja') accion = ['Ir a la Caja', () => { location.href = '/caja'; }];
    } else if (n.length && traba === 'ingresar') {
      texto = `Ingresá de nuevo para subir ${cuantas(n.length)}.`; accion = ['Ingresar', () => { location.href = '/login'; }]; icono = 'bi-cloud-arrow-up';
    } else if (n.length && traba === 'caja') {
      texto = `Abrí la caja para subir ${cuantas(n.length)}.`; icono = 'bi-cloud-arrow-up';
      accion = ['Abrir caja', async () => { if (window.CajaTurno) { await CajaTurno.abrir(); subir(); } else location.href = '/cierre'; }];
    } else if (conError && conError === n.length) {
      texto = `${cuantas(conError)} no se ${conError === 1 ? 'pudo' : 'pudieron'} subir.`; accion = ['Ver', verErrores]; clase = 'problema'; icono = 'bi-exclamation-triangle-fill';
    } else if (n.length) { texto = `Subiendo ${cuantas(n.length)}…`; clase = 'subiendo'; icono = 'bi-cloud-arrow-up'; }

    if (!texto) { if (franja) franja.remove(); franja = null; return; }
    if (!franja) {
      franja = document.createElement('div');
      franja.setAttribute('role', 'status');
      (document.querySelector('main') || document.body).prepend(franja);
    }
    franja.className = `conexion ${clase}`;
    const i = document.createElement('i'), s = document.createElement('span');
    i.className = `bi ${icono}`; s.textContent = texto;
    franja.replaceChildren(i, s);
    if (accion) { const b = document.createElement('button'); b.type = 'button'; b.textContent = accion[0]; b.addEventListener('click', accion[1]); franja.append(b); }
  }

  // Ventana de pregunta. Devuelve el valor del botón elegido (o null)
  function preguntar(titulo, texto, botones) {
    return new Promise((listo) => {
      const d = document.createElement('dialog');
      d.className = 'axo-dialogo';
      const h = document.createElement('h5'), p = document.createElement('p');
      h.textContent = titulo; p.textContent = texto; p.style.whiteSpace = 'pre-line';
      d.append(h, p, ...botones.map(([t, v, c]) => { const b = document.createElement('button'); b.type = 'button'; b.className = `btn btn-lg ${c || ''}`; b.textContent = t; b.addEventListener('click', () => { d.returnValue = v; d.close(v); }); return b; }));
      d.addEventListener('close', () => { d.remove(); listo(d.returnValue || null); });
      document.body.append(d);
      d.showModal();
    });
  }

  async function verErrores() {
    const malas = pendientes().filter((x) => x.error);
    if (!malas.length) return;
    const r = await preguntar('Ventas que no subieron', malas.map((x) => `${x.numero}, ${plata(x.total)}: ${x.error}`).join('\n'), [['Probar de nuevo', 'probar', 'btn-primary'], ['Quitarlas de este equipo', 'quitar'], ['Cerrar', 'no']]);
    if (r === 'probar') { await subir(); if (pendientes().some((x) => x.error)) verErrores(); }
    if (r === 'quitar' && await preguntar('¿Quitarlas?', `No van a figurar en ningún reporte: ${plata(malas.reduce((a, x) => a + x.total, 0))} en total. Anotalas antes.`, [['No, dejarlas', 'no', 'btn-primary'], ['Sí, quitarlas', 'si']]) === 'si') {
      malas.forEach((x) => localStorage.removeItem(PRE + x.clave));
      pintar();
    }
  }

  // Antes de cerrar la caja tienen que estar todas las ventas arriba: si no, el efectivo no cierra
  async function subirAntesDeCerrar() {
    if (!pendientes().length) return true;
    await subir();
    const n = pendientes().length;
    if (!n) return true;
    return await preguntar('Faltan subir ventas', `${n === 1 ? 'Queda 1 venta guardada' : `Quedan ${n} ventas guardadas`} en este equipo. Si cerrás ahora, el total no las va a contar.`, [['Esperar', 'no', 'btn-primary'], ['Cerrar igual', 'si']]) === 'si';
  }

  async function puedeSalir() {
    if (pendientes().length) await subir();
    const n = pendientes().length;
    if (!hayRed) {
      await preguntar('Sin internet', 'Si cerrás la sesión ahora no vas a poder volver a entrar hasta que vuelva la conexión. Dejala abierta.', [['Entendido', 'no', 'btn-primary']]);
      return false;
    }
    if (!n) return true;
    return await preguntar('Faltan subir ventas', `${n === 1 ? 'Queda 1 venta' : `Quedan ${n} ventas`} sin subir. Si salís, siguen guardadas en este equipo y suben cuando alguien de la caja vuelva a ingresar acá.`, [['Quedarme', 'no', 'btn-primary'], ['Salir igual', 'si']]) === 'si';
  }

  // ---------------------------------------------------------------- Tickets sin internet
  const fechaTexto = (ms) => { const d = new Date(ms), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
  function armar(x, tipo) {
    const b = base || { config: {}, mostrador: true }, c = x.cuerpo, pedido = x.tipo === 'pedido';
    const entrega = pedido ? { envio: c.entrega === 'envio', contacto: c.contacto, telefono: c.contacto_tel, direccion: c.entrega === 'envio' ? c.direccion : '', referencia: c.entrega === 'envio' ? c.referencia : '', hora: c.hora_prometida, pagado: c.pagado, medio: c.medio_previsto, paga_con: c.pagado ? null : Number(c.paga_con) || null } : null;
    const comun = { config: b.config, numeroTexto: x.numero, tipoTexto: pedido ? (entrega.envio ? 'Envío' : 'Retira') : c.servicio === 'local' ? 'En el local' : 'Para llevar', atendio: x.vendedor, entrega, nombre: c.nombre || '' };
    const items = x.items.map((i) => ({ cantidad: i.cantidad, nota: i.nota, producto_nombre: i.nombre, precio_unitario: i.precio, subtotal: i.precio * i.cantidad }));
    const T = window.TicketsLocales;
    const cuerpo = tipo === 'cocina' ? T.cocina({ ...comun, esLlevar: true, items })
      : T.cliente({ ...comun, mostrador: b.mostrador, detalles: items, pagos: Array.isArray(c.pagos) ? c.pagos : [], factura: { id: null, fecha: fechaTexto(x.al), total: x.total, envio: entrega && entrega.envio ? Number(c.costo_envio) || 0 : 0, descuento: 0, forma_pago: c.forma_pago || c.medio_previsto, cliente_nombre: null } });
    return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>Ticket ${x.numero}</title>${T.estilos({ config: b.config })}</head><body>${cuerpo}</body></html>`;
  }
  function imprimir(clave, tipo) {
    const x = buscar(clave);
    if (!x) return Promise.reject(new Error('No se encontró la venta'));
    return new Promise((listo) => {
      const m = document.createElement('iframe');
      m.setAttribute('aria-hidden', 'true'); m.tabIndex = -1;
      m.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none;';
      const fin = () => { clearTimeout(limite); m.remove(); listo(); };
      const limite = setTimeout(fin, 60000);
      m.srcdoc = armar(x, tipo);
      m.addEventListener('load', () => { const w = m.contentWindow; w.addEventListener('afterprint', fin); w.print(); }, { once: true });
      document.body.append(m);
    });
  }

  // ---------------------------------------------------------------- Arranque
  async function pedirLetra() {
    if (!almacen.leer('axo.equipo')) almacen.poner('axo.equipo', (await pedir('/caja/equipo', {})).letra);
  }
  // La Caja deja listo lo que va a necesitar si se corta: datos del ticket y letra del equipo
  async function prepararCaja() {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});   // que el navegador no borre lo guardado
    try {
      base = almacen.leer('axo.ticket');
      base = await pedir('/caja/ticket-base');
      try { almacen.poner('axo.ticket', base); } catch (_) { /* sin lugar para el logo: igual queda la copia de la página */ }
      await pedirLetra();
    } catch (_) { /* sin internet: se usa lo último guardado */ }
  }

  if (vende && navigator.serviceWorker) {
    navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(async () => {
      // Al ingresar se guardan Caja, Ventas y Pedidos aunque todavía no se hayan abierto
      if (!window.caches) return;
      if (!navigator.serviceWorker.controller) await new Promise((ok) => { navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true }); setTimeout(ok, 5000); });
      // Solo las pantallas que este usuario puede usar (Pedidos puede estar apagado)
      const copia = (window.__AXO__ && window.__AXO__.copia) || ['/caja', '/caja/ticket-base', '/ventas', '/ventas/datos'];
      for (const url of copia) if (!await caches.match(url, { cacheName: 'axo-paginas' })) await fetchReal(url);
      if (location.pathname !== '/caja') await pedirLetra();
    }).catch(() => { /* sin HTTPS no se puede: la Caja sigue cobrando mientras la pantalla quede abierta */ });
  }
  window.addEventListener('online', () => { pedir('/salud').catch(() => {}); });
  window.addEventListener('offline', () => marcar(false));
  window.addEventListener('storage', (e) => { if (e.key && e.key.startsWith(PRE)) pintar(); });
  // Solo consulta cuando hay algo pendiente: con todo en orden no gasta datos
  setInterval(() => {
    if (!hayRed) pedir('/salud', null, 5000).catch(() => {});
    else if (vende && pendientes().length) subir();
  }, 10000);
  document.addEventListener('DOMContentLoaded', () => { pintar(); if (hayRed) subir(); });

  return { pedir, vender, subir, pendientes, imprimir, prepararCaja, puedeSalir, subirAntesDeCerrar, hay: () => hayRed, alSubir: (f) => alSubir.push(f) };
})();
