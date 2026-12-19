// Pantalla de cocina — views/cocina.ejs, routes/cocina.js
// Tres etapas: Por preparar → Preparando → Listos (y "Entregado" al arrastrar o tocar el botón).
// Cada cartelito es un pedido (en mostrador) o una mesa (en salón). Los tiempos usan marcas en milisegundos
// que manda el servidor, así no dependen de la zona horaria del navegador.
(function () {
  'use strict';

  const CFG = window.__COCINA_CFG__ || {};
  const ROL = window.__USER_ROLE__ || '';
  const SALTEAR = !!CFG.saltearPreparando;                                   // sin la etapa "Preparando"
  const ALERTA = Number(CFG.alertaMin) || 5;                                  // minutos para pasar a ámbar
  const CRITICO = Math.max(ALERTA + 1, Number(CFG.criticoMin) || 10);         // minutos para pasar a rojo

  // Quién puede qué (el servidor vuelve a validarlo siempre)
  const PUEDE_COCINAR = ROL === 'administrador' || ROL === 'cocinero' || (!!CFG.sinPantalla && (ROL === 'mesero' || ROL === 'cajero'));
  const PUEDE_ENTREGAR = ['administrador', 'mesero', 'cajero'].includes(ROL);
  const PUEDE_RECHAZAR = ROL === 'administrador' || ROL === 'cocinero';

  const COLUMNAS = SALTEAR ? ['enviado', 'listo'] : ['enviado', 'preparando', 'listo'];
  const TRANSICIONES = { enviado: ['preparando', 'listo'], preparando: ['enviado', 'listo'], listo: ['preparando', 'enviado'] };

  const $ = (id) => document.getElementById(id);
  const guardado = (clave, valor) => { try { if (valor === undefined) return localStorage.getItem(clave); localStorage.setItem(clave, valor); } catch (_) { /* sin almacenamiento */ } return null; };

  let items = Array.isArray(window.__COCINA_ITEMS__) ? window.__COCINA_ITEMS__ : [];
  let filtro = '';
  let firma = '';
  let primeraCarga = true;
  let arrastrando = false;
  let renderPendiente = false;
  let auto = guardado('cocinaAuto') !== '0';
  let sonido = guardado('cocinaSonido') !== '0';

  // ------------------------------------------------------------ Utilidades
  const pad = (n) => String(n).padStart(3, '0');
  const cant = (n) => Number(n).toLocaleString('es-AR', { maximumFractionDigits: 2 });
  const hora = (ms) => (ms ? new Date(ms).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false }) : '');
  const minutosDesde = (ms) => (ms ? Math.max(0, Math.floor((Date.now() - ms) / 60000)) : 0);
  const textoMinutos = (m) => (m < 1 ? 'Recién' : m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} ${m < 2880 ? 'día' : 'días'}`);
  // Si todavía falta para empezar (pedido con hora), muestra la hora en vez de los minutos
  const textoEspera = (ms) => (ms > Date.now() + 60000 ? `para ${hora(ms + 30 * 60000)}` : textoMinutos(minutosDesde(ms)));
  const semaforo = (m) => (m >= CRITICO ? 'crit' : m >= ALERTA ? 'warn' : 'ok');
  const columnaDe = (estado) => (SALTEAR && estado === 'preparando' ? 'enviado' : estado);   // sin "Preparando", esos productos se ven en "Por preparar"

  function aviso(texto, icono) {
    if (window.Swal) Swal.fire({ toast: true, position: 'top', icon: icono || 'info', title: texto, showConfirmButton: false, timer: 2600, timerProgressBar: true });
  }

  // ------------------------------------------------------------ Sonido de pedido nuevo
  let audio = null;
  function contextoAudio() {
    if (!audio) { try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch (_) { return null; } }
    if (audio.state === 'suspended') audio.resume().catch(() => {});
    return audio;
  }
  function pitido() {
    const ctx = contextoAudio();
    if (!ctx) return;
    [0, 0.22].forEach((delay, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = i ? 988 : 784;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + delay);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + delay + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + delay + 0.2);
      o.connect(g); g.connect(ctx.destination);
      o.start(ctx.currentTime + delay); o.stop(ctx.currentTime + delay + 0.22);
    });
  }
  // Los navegadores solo dejan sonar después de un toque: se habilita con el primero
  document.addEventListener('pointerdown', contextoAudio, { once: true });

  // ------------------------------------------------------------ Agrupar productos en cartelitos
  // Un cartelito = un pedido dentro de una etapa. Si un pedido tiene productos en etapas distintas, aparece en cada una.
  function agrupar(lista) {
    const grupos = new Map();
    for (const it of lista) {
      const col = columnaDe(it.estado);
      const clave = `${it.pedido_id}|${col}`;
      if (!grupos.has(clave)) {
        grupos.set(clave, {
          pedido_id: it.pedido_id, col, items: [], estados: new Set(),
          mesa: it.mesa_numero, numero: it.numero_dia ?? it.pedido_id, local: it.numero_local, servicio: it.servicio, canal: it.canal, entrega: it.entrega, contacto: it.contacto, hora: it.hora_prometida, mesero: it.mesero_nombre,
          refMs: Infinity,
        });
      }
      const g = grupos.get(clave);
      g.items.push(it);
      g.estados.add(it.estado);
      // Tiempo de referencia: lo que lleva esperando (en "Listos", desde que quedó listo)
      const ref = col === 'listo' ? (it.listo_ms || it.enviado_ms) : it.enviado_ms;
      if (ref && ref < g.refMs) g.refMs = ref;
    }
    return [...grupos.values()];
  }
  const esMostrador = (g) => g.mesa === 'Para Llevar';
  const titulo = (g) => (esMostrador(g) ? (g.local || `#${pad(g.numero)}`) : `Mesa ${g.mesa}`);
  function subtitulo(g) {
    const partes = [];
    if (g.canal) return [g.entrega === 'envio' ? 'Envío' : 'Retira', g.contacto, g.hora ? `para las ${g.hora}` : ''].filter(Boolean).join(' · ');
    if (esMostrador(g)) partes.push(g.servicio === 'local' ? 'En el local' : 'Para llevar');
    if (g.mesero) partes.push(esMostrador(g) ? g.mesero : `Atiende ${g.mesero}`);
    return partes.join(' · ');
  }

  function coincide(g, q) {
    if (!q) return true;
    const texto = [titulo(g), g.numero, g.mesa, g.mesero, subtitulo(g), ...g.items.map((i) => `${i.producto_nombre} ${i.nota || ''}`)].join(' ').toLowerCase();
    return texto.includes(q);
  }

  // ------------------------------------------------------------ Dibujo
  function htmlItem(it) {
    const x = PUEDE_RECHAZAR
      ? `<button class="k-x" type="button" data-rechazar="${it.id}" data-nombre="${escapeHtml(it.producto_nombre)}" title="Rechazar este producto" aria-label="Rechazar ${escapeHtml(it.producto_nombre)}"><i class="bi bi-x-lg"></i></button>` : '';
    return `<div class="k-item"><span class="k-cant">${cant(it.cantidad)}</span><div class="k-info"><div class="k-nombre">${escapeHtml(it.producto_nombre)}</div>${
      String(it.nota || '').trim() ? `<span class="k-nota">${escapeHtml(it.nota)}</span>` : ''}</div>${x}</div>`;
  }

  function htmlBoton(g) {
    const desde = escapeHtml([...g.estados].join(','));
    if (g.col === 'enviado' && PUEDE_COCINAR) {
      return SALTEAR
        ? `<button class="k-btn verde" type="button" data-mover="listo" data-desde="${desde}"><i class="bi bi-check2-circle me-1"></i>Marcar listo</button>`
        : `<button class="k-btn" type="button" data-mover="preparando" data-desde="${desde}"><i class="bi bi-play-fill me-1"></i>Empezar a preparar</button>`;
    }
    if (g.col === 'preparando' && PUEDE_COCINAR) return `<button class="k-btn verde" type="button" data-mover="listo" data-desde="${desde}"><i class="bi bi-check2-circle me-1"></i>Marcar listo</button>`;
    if (g.col === 'listo' && g.canal && (ROL === 'administrador' || ROL === 'cajero')) return '<a class="k-btn linea text-decoration-none d-flex align-items-center justify-content-center" href="/pedidos">Seguir en Pedidos</a>';
    if (g.col === 'listo' && g.canal) return '';
    if (g.col === 'listo' && PUEDE_ENTREGAR) return `<button class="k-btn linea" type="button" data-mover="servido" data-desde="listo"><i class="bi bi-bag-check me-1"></i>Entregado</button>`;
    return '';
  }

  function puedeArrastrar(g) {
    return COLUMNAS.some((c) => permitidoMover(g.col, c)) || permitidoMover(g.col, 'servido');
  }

  function htmlCartel(g) {
    const m = minutosDesde(g.refMs);
    const base = `data-pedido="${g.pedido_id}" data-col="${g.col}" data-desde="${escapeHtml([...g.estados].join(','))}" data-ref="${g.refMs}" data-drag="${puedeArrastrar(g) && !(g.canal && g.col === 'listo') ? 1 : 0}"`;
    const sub = subtitulo(g);
    if (g.col === 'listo') {
      const resumen = g.items.map((i) => `${cant(i.cantidad)}× ${escapeHtml(i.producto_nombre)}`).join(', ');
      return `<article class="k-card k-tile ${semaforo(m)}" ${base}>
        <div class="k-cab"><span class="k-titulo">${escapeHtml(titulo(g))}</span></div>
        ${sub ? `<div class="k-sub">${escapeHtml(sub)}</div>` : ''}
        <div class="k-espera">Esperando hace <span class="k-tiempo-txt">${textoMinutos(m)}</span></div>
        <div class="k-resumen-items">${resumen}</div>
        ${htmlBoton(g)}</article>`;
    }
    return `<article class="k-card ${semaforo(m)}" ${base}>
      <div class="k-cab"><span class="k-titulo">${escapeHtml(titulo(g))}</span><span class="k-tiempo"><span class="k-tiempo-txt">${textoEspera(g.refMs)}</span></span></div>
      ${sub ? `<div class="k-sub">${escapeHtml(sub)}</div>` : ''}
      ${g.items.map(htmlItem).join('')}
      ${htmlBoton(g)}</article>`;
  }

  function render() {
    if (arrastrando) { renderPendiente = true; return; }   // no se redibuja mientras alguien arrastra
    const q = filtro.trim().toLowerCase();
    const todos = agrupar(items);
    for (const col of ['enviado', 'preparando', 'listo']) {
      const lista = $(`lista-${col}`);
      if (!lista) continue;
      const grupos = todos.filter((g) => g.col === col && coincide(g, q)).sort((a, b) => a.refMs - b.refMs);   // el más viejo primero
      lista.innerHTML = grupos.length ? grupos.map(htmlCartel).join('') : '<div class="k-vacio">Sin pedidos</div>';
      $(`cuenta-${col}`).textContent = String(todos.filter((g) => g.col === col).length);
    }
    actualizarResumen(todos);
  }

  function actualizarResumen(todos) {
    const activos = (todos || agrupar(items)).filter((g) => g.col !== 'listo');
    const demorados = activos.filter((g) => minutosDesde(g.refMs) >= CRITICO).length;
    $('resumen').innerHTML = `${activos.length} ${activos.length === 1 ? 'pedido por hacer' : 'pedidos por hacer'}` +
      (demorados ? ` · <strong class="dem">${demorados} ${demorados === 1 ? 'demorado' : 'demorados'}</strong>` : '');
    const porPreparar = (todos || agrupar(items)).filter((g) => g.col === 'enviado').length;
    document.title = `${porPreparar ? `(${porPreparar}) ` : ''}Cocina · AxoFood`;
  }

  // Actualiza minutos y colores sin volver a dibujar (así no se pierde un toque en un botón)
  function actualizarTiempos() {
    document.querySelectorAll('.k-card[data-ref]').forEach((el) => {
      const m = minutosDesde(Number(el.dataset.ref));
      const t = el.querySelector('.k-tiempo-txt');
      if (t) t.textContent = textoEspera(Number(el.dataset.ref));
      el.classList.remove('ok', 'warn', 'crit');
      el.classList.add(semaforo(m));
    });
    if (!arrastrando) actualizarResumen();
  }

  // ------------------------------------------------------------ Datos
  async function cargarCola() {
    try {
      const r = await fetch('/api/cocina/cola');   // el servidor responde 304 si no hubo cambios
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const nuevos = await r.json();
      if (!Array.isArray(nuevos)) return;
      const antes = new Set(items.filter((i) => i.estado === 'enviado').map((i) => i.id));
      const nueva = nuevos.some((i) => i.estado === 'enviado' && !antes.has(i.id));
      const f = nuevos.map((i) => `${i.id}:${i.estado}`).join(',');
      items = nuevos;
      if (f !== firma) {
        firma = f;
        render();
        if (nueva && !primeraCarga && sonido) pitido();
      }
      primeraCarga = false;
    } catch (_) { /* si falla una consulta, la próxima lo reintenta */ }
  }

  async function mover(pedidoId, desde, destino) {
    try {
      const r = await fetch(`/api/cocina/pedido/${encodeURIComponent(pedidoId)}/mover`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ desde, destino }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || 'No se pudo mover el pedido');
    } catch (e) {
      aviso(e.message, 'warning');
    }
    firma = '';              // fuerza redibujar con lo que quedó en el servidor
    await cargarCola();
  }

  // ------------------------------------------------------------ Clicks (botones y rechazar)
  $('tablero').addEventListener('click', async (ev) => {
    const btn = ev.target.closest('[data-mover]');
    if (btn) {
      const card = btn.closest('.k-card');
      btn.disabled = true;
      await mover(card.dataset.pedido, card.dataset.desde.split(','), btn.dataset.mover);
      return;
    }
    const rech = ev.target.closest('[data-rechazar]');
    if (rech && window.Swal) {
      const r = await Swal.fire({ icon: 'warning', title: '¿Rechazar este producto?', text: rech.dataset.nombre, showCancelButton: true, confirmButtonText: 'Sí, rechazar', cancelButtonText: 'No', confirmButtonColor: '#C62828' });
      if (!r.isConfirmed) return;
      const resp = await fetch(`/api/cocina/item/${encodeURIComponent(rech.dataset.rechazar)}/rechazar`, { method: 'PUT' });
      if (!resp.ok) aviso((await resp.json().catch(() => ({}))).error || 'No se pudo rechazar', 'warning');
      firma = '';
      await cargarCola();
    }
  });

  // ------------------------------------------------------------ Arrastrar y soltar
  // Con mouse se arrastra directo; con el dedo hay que mantener apretado un instante (así se puede deslizar la pantalla sin querer mover nada).
  function permitidoMover(desdeCol, destinoCol) {
    if (desdeCol === destinoCol) return false;
    if (destinoCol === 'servido') return desdeCol === 'listo' && PUEDE_ENTREGAR;
    if (!PUEDE_COCINAR || !COLUMNAS.includes(destinoCol) || !COLUMNAS.includes(desdeCol)) return false;
    return (TRANSICIONES[desdeCol] || []).includes(destinoCol);
  }

  let drag = null;
  const zona = $('zonaEntregado');

  function objetivoEn(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    if (el.closest('#zonaEntregado')) return { clave: 'servido', nodo: zona };
    const col = el.closest('.k-col');
    return col ? { clave: col.dataset.col, nodo: col } : null;
  }

  function comenzar(card, ev) {
    const caja = card.getBoundingClientRect();
    const ghost = card.cloneNode(true);
    ghost.classList.add('k-ghost');
    ghost.style.width = `${caja.width}px`;
    document.body.appendChild(ghost);
    drag = { card, ghost, dx: ev.clientX - caja.left, dy: ev.clientY - caja.top, objetivo: null, velY: 0 };
    arrastrando = true;
    card.classList.add('k-origen');
    document.body.classList.add('k-arrastrando');
    document.querySelectorAll('.k-col').forEach((c) => c.classList.add(permitidoMover(card.dataset.col, c.dataset.col) ? 'k-drop-ok' : 'k-drop-no'));
    if (permitidoMover(card.dataset.col, 'servido')) zona.classList.add('visible');
    if (navigator.vibrate) { try { navigator.vibrate(15); } catch (_) { /* no disponible */ } }
    colocar(ev);
    desplazar();
  }

  function colocar(ev) {
    drag.ghost.style.left = `${ev.clientX - drag.dx}px`;
    drag.ghost.style.top = `${ev.clientY - drag.dy}px`;
    const o = objetivoEn(ev.clientX, ev.clientY);
    document.querySelectorAll('.k-hover').forEach((n) => n.classList.remove('k-hover'));
    drag.objetivo = o && permitidoMover(drag.card.dataset.col, o.clave) ? o : null;
    if (drag.objetivo) drag.objetivo.nodo.classList.add('k-hover');
    // En pantallas chicas las etapas quedan una debajo de otra: se desplaza al acercarse al borde
    drag.velY = ev.clientY < 70 ? -14 : ev.clientY > window.innerHeight - 70 ? 14 : 0;
  }

  function desplazar() {
    if (!drag) return;
    if (drag.velY) window.scrollBy(0, drag.velY);
    requestAnimationFrame(desplazar);
  }

  function terminar(cancelado) {
    if (!drag) return;
    const { card, ghost, objetivo } = drag;
    drag = null;
    ghost.remove();
    card.classList.remove('k-origen');
    document.body.classList.remove('k-arrastrando');
    zona.classList.remove('visible', 'k-hover');
    document.querySelectorAll('.k-col').forEach((c) => c.classList.remove('k-drop-ok', 'k-drop-no', 'k-hover'));
    arrastrando = false;
    if (!cancelado && objetivo) {
      mover(card.dataset.pedido, card.dataset.desde.split(','), objetivo.clave);   // vuelve a dibujar al terminar
    } else if (renderPendiente) {
      renderPendiente = false;
      render();
    }
    renderPendiente = false;
  }

  document.addEventListener('touchmove', (e) => { if (arrastrando) e.preventDefault(); }, { passive: false });   // no deslizar la pantalla mientras se arrastra
  $('tablero').addEventListener('contextmenu', (e) => { if (e.target.closest('.k-card[data-drag="1"]')) e.preventDefault(); });   // menú de "mantener apretado" del celular

  $('tablero').addEventListener('pointerdown', (ev) => {
    const card = ev.target.closest('.k-card');
    if (!card || card.dataset.drag !== '1' || ev.target.closest('button, a, input')) return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    const inicio = { x: ev.clientX, y: ev.clientY };
    const tactil = ev.pointerType !== 'mouse';
    let activo = false;
    const empezar = () => { activo = true; comenzar(card, ev); };
    const espera = tactil ? setTimeout(empezar, 320) : null;

    const alMover = (e) => {
      if (e.pointerId !== ev.pointerId) return;
      if (!activo) {
        const lejos = Math.hypot(e.clientX - inicio.x, e.clientY - inicio.y);
        if (tactil && lejos > 10) return limpiar();                    // era un deslizamiento: no se arrastra
        if (!tactil && lejos > 5) empezar();
      }
      if (activo) colocar(e);
    };
    const alSoltar = (e) => { if (e.pointerId === ev.pointerId) { const fue = activo; limpiar(); if (fue) terminar(e.type === 'pointercancel'); } };
    function limpiar() {
      clearTimeout(espera);
      document.removeEventListener('pointermove', alMover);
      document.removeEventListener('pointerup', alSoltar);
      document.removeEventListener('pointercancel', alSoltar);
    }
    document.addEventListener('pointermove', alMover);
    document.addEventListener('pointerup', alSoltar);
    document.addEventListener('pointercancel', alSoltar);
  });

  // ------------------------------------------------------------ Controles de la barra
  function pintarAuto() { $('btnAuto').classList.toggle('active', auto); $('btnAuto').querySelector('span').textContent = auto ? 'Automático' : 'Manual'; }
  $('btnAuto').addEventListener('click', () => { auto = !auto; guardado('cocinaAuto', auto ? '1' : '0'); pintarAuto(); if (auto) cargarCola(); });

  function pintarSonido() {
    ['btnSonido', 'tvSonido'].forEach((id) => { $(id).innerHTML = `<i class="bi ${sonido ? 'bi-volume-up-fill' : 'bi-volume-mute-fill'}"></i>`; });
    $('btnSonido').classList.toggle('active', sonido);
  }
  function alternarSonido() { sonido = !sonido; guardado('cocinaSonido', sonido ? '1' : '0'); pintarSonido(); if (sonido) pitido(); }
  $('btnSonido').addEventListener('click', alternarSonido);
  $('tvSonido').addEventListener('click', alternarSonido);

  const raiz = $('cocinaRaiz');
  let escala = Number(guardado('cocinaEscala')) || 1;
  function aplicarEscala(v) {
    escala = Math.min(1.7, Math.max(0.8, Math.round(v * 10) / 10));
    raiz.style.setProperty('--k-escala', String(escala));
    guardado('cocinaEscala', String(escala));
  }
  ['btnMas', 'tvMas'].forEach((id) => $(id).addEventListener('click', () => aplicarEscala(escala + 0.1)));
  ['btnMenos', 'tvMenos'].forEach((id) => $(id).addEventListener('click', () => aplicarEscala(escala - 0.1)));

  function pantallaCompleta(activar) {
    document.body.classList.toggle('k-tv', activar);
    try {
      if (activar && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
      if (!activar && document.fullscreenElement) document.exitFullscreen().catch(() => {});
    } catch (_) { /* el navegador no lo permite: igual queda el modo sin menú */ }
  }
  $('btnTV').addEventListener('click', () => pantallaCompleta(true));
  $('tvSalir').addEventListener('click', () => pantallaCompleta(false));
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) document.body.classList.remove('k-tv'); });   // ESC

  $('buscar').addEventListener('input', (e) => { filtro = e.target.value; render(); });

  // ------------------------------------------------------------ Historial (Entregados y Rechazados)
  const hoyLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  async function cargarHistorial(tipo, desdeId, hastaId, destinoId) {
    const cont = $(destinoId);
    cont.innerHTML = '<div class="text-muted py-3 text-center">Cargando…</div>';
    try {
      const r = await fetch(`/api/cocina/${tipo}?desde=${encodeURIComponent($(desdeId).value)}&hasta=${encodeURIComponent($(hastaId).value)}`);
      const filas = await r.json();
      if (!r.ok || !Array.isArray(filas) || !filas.length) { cont.innerHTML = '<div class="text-muted py-3 text-center">No hay registros en ese período.</div>'; return; }
      // Se agrupa por pedido y se muestra uno debajo del otro
      const porPedido = new Map();
      filas.forEach((f) => { if (!porPedido.has(f.pedido_id)) porPedido.set(f.pedido_id, []); porPedido.get(f.pedido_id).push(f); });
      cont.innerHTML = '<div class="list-group">' + [...porPedido.values()].map((lista) => {
        const g = { mesa: lista[0].mesa_numero, numero: lista[0].numero_dia ?? lista[0].pedido_id, local: lista[0].numero_local, servicio: lista[0].servicio, mesero: lista[0].mesero_nombre };
        const cuando = hora(tipo === 'entregados' ? lista[0].servido_ms : lista[0].rechazado_ms);
        const detalle = lista.map((i) => `<div>${cant(i.cantidad)}× <strong>${escapeHtml(i.producto_nombre)}</strong>${i.nota ? ` <span class="text-muted">· ${escapeHtml(i.nota)}</span>` : ''}</div>`).join('');
        return `<div class="list-group-item"><div class="d-flex justify-content-between"><strong>${escapeHtml(titulo(g))}</strong><span class="text-muted">${cuando}</span></div>
          <div class="small text-muted mb-1">${escapeHtml(subtitulo(g))}</div>${detalle}</div>`;
      }).join('') + '</div>';
    } catch (_) {
      cont.innerHTML = '<div class="text-danger py-3 text-center">No se pudo cargar el historial.</div>';
    }
  }

  [['modalEntregados', 'entregados', 'entDesde', 'entHasta', 'listaEntregados', 'entBuscar'],
   ['modalRechazados', 'rechazados', 'rechDesde', 'rechHasta', 'listaRechazados', 'rechBuscar']].forEach(([modal, tipo, d, h, lista, boton]) => {
    $(d).value = hoyLocal(); $(h).value = hoyLocal();
    const ver = () => cargarHistorial(tipo, d, h, lista);
    $(modal).addEventListener('shown.bs.modal', ver);
    $(boton).addEventListener('click', ver);
  });

  // ------------------------------------------------------------ Inicio
  // En celular se ve una etapa por vez; los botones muestran cuántos pedidos hay en cada una
  const guardada = guardado('cocinaEtapa');
  function elegirEtapa(etapa) {
    $('tablero').dataset.etapa = etapa;
    document.querySelectorAll('#etapas button').forEach((b) => b.classList.toggle('on', b.dataset.etapa === etapa));
    guardado('cocinaEtapa', etapa);
  }
  document.querySelectorAll('#etapas button').forEach((b) => {
    if (SALTEAR && b.dataset.etapa === 'preparando') { b.remove(); return; }
    const cuenta = $(`cuenta-${b.dataset.etapa}`);
    const copiar = () => { b.querySelector('b').textContent = cuenta.textContent; };
    copiar();
    new MutationObserver(copiar).observe(cuenta, { childList: true, characterData: true, subtree: true });
    b.addEventListener('click', () => elegirEtapa(b.dataset.etapa));
  });
  elegirEtapa(COLUMNAS.includes(guardada) ? guardada : (PUEDE_COCINAR ? 'enviado' : 'listo'));

  if (SALTEAR) { $('colPreparando').style.display = 'none'; }
  $('tablero').style.setProperty('--k-cols', String(COLUMNAS.length));
  aplicarEscala(escala);
  pintarAuto();
  pintarSonido();
  firma = items.map((i) => `${i.id}:${i.estado}`).join(',');
  render();
  setInterval(() => { if (auto && !document.hidden && !arrastrando) cargarCola(); }, 4000);
  setInterval(actualizarTiempos, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { cargarCola(); actualizarTiempos(); } });
})();
