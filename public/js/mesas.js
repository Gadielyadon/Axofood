// Mesas: grilla o plano, por zonas. Tocar una mesa abre su cuenta (views/mesa.ejs).
// Quien tiene "Armar las mesas" (el administrador y, de entrada, el cajero) crea mesas con un solo dato (el nombre), arma zonas y, si quiere, pone una foto del local de fondo
// y arrastra cada mesa a su lugar. Las posiciones se guardan de 0 a 1000 (así se ven igual en cualquier pantalla).
(function () {
  'use strict';
  const D = window.__MESAS__;
  let mesas = D.mesas.filter((m) => !m.sistema);
  let zonas = D.zonas;
  let llevar = D.llevar || [];
  let carta = D.cartaPedidos || [];
  let mozo = D.mozoPedidos || [];
  const $ = (s, r = document) => r.querySelector(s);
  const plata = (n) => '$' + Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 0 });
  const nombreMesa = (n) => (/^\d+[a-zA-Z]?$/.test(String(n).trim()) ? `Mesa ${n}` : String(n));
  const guardado = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (_) { return null; } return v; };

  let vista = guardado('axo.mesas.vista') === 'plano' ? 'plano' : 'grilla';
  let zonaSel = guardado('axo.mesas.zona') || '';      // '' = todas; 'sin' = sin zona; o el id
  let editando = false;

  async function api(url, metodo = 'GET', cuerpo, esForm) {
    const r = await fetch(`/api/mesas${url}`, { method: metodo, headers: { Accept: 'application/json', ...(cuerpo && !esForm ? { 'Content-Type': 'application/json' } : {}) }, body: cuerpo ? (esForm ? cuerpo : JSON.stringify(cuerpo)) : undefined });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'No se pudo completar');
    return d;
  }
  async function recargar() {
    [mesas, zonas, llevar, carta, mozo] = await Promise.all([api('/listar').then((l) => l.filter((m) => !m.sistema)), api('/zonas'), api('/llevar'), D.conCarta ? api('/carta') : [], D.conMozo ? api('/mozo') : []]);
    pintar();
  }

  // ---------------------------------------------------------------- Zonas
  const hayZonas = () => zonas.length > 0;
  const sinZona = () => mesas.some((m) => !m.zona_id);
  function zonaValida() {
    if (zonaSel === 'sin' && sinZona()) return;
    if (zonaSel && zonas.some((z) => String(z.id) === zonaSel)) return;
    zonaSel = vista === 'plano' ? (zonas[0] ? String(zonas[0].id) : 'sin') : '';
  }
  function pintarZonas() {
    const bar = $('#zonasBar');
    if (!hayZonas()) { bar.innerHTML = ''; bar.hidden = true; return; }
    bar.hidden = false;
    const tabs = [];
    if (vista === 'grilla') tabs.push(['', 'Todas', mesas.length]);
    zonas.forEach((z) => tabs.push([String(z.id), z.nombre, mesas.filter((m) => m.zona_id === z.id).length]));
    if (sinZona()) tabs.push(['sin', 'Sin zona', mesas.filter((m) => !m.zona_id).length]);
    bar.innerHTML = tabs.map(([id, nom, n]) => `<button type="button" role="tab" class="zona-tab${id === zonaSel ? ' on' : ''}" data-zona="${id}" aria-selected="${id === zonaSel}">${escapeHtml(nom)}<span>${n}</span></button>`).join('')
      + (D.admin && zonaSel && zonaSel !== 'sin' ? `<button type="button" class="zona-tab editar" id="editarZona" aria-label="Cambiar nombre o borrar la zona"><i class="bi bi-pencil"></i></button>` : '');
  }
  $('#zonasBar').addEventListener('click', async (e) => {
    if (e.target.closest('#editarZona')) return editarZona();
    const b = e.target.closest('[data-zona]');
    if (!b) return;
    zonaSel = b.dataset.zona;
    guardado('axo.mesas.zona', zonaSel);
    pintar();
  });
  const enZona = () => mesas.filter((m) => (!zonaSel ? true : zonaSel === 'sin' ? !m.zona_id : String(m.zona_id) === zonaSel));

  // ---------------------------------------------------------------- Grilla
  const minutos = (desde) => {
    if (!desde) return '';
    const m = Math.max(0, Math.round((Date.now() - new Date(desde.replace(' ', 'T')).getTime()) / 60000));
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
  };
  function tarjeta(m) {
    const ocupada = m.estado === 'ocupada';
    const pago = ocupada && m.pagado > 0;
    const zona = !zonaSel && m.zona ? `<span class="zona">${escapeHtml(m.zona)}</span>` : '';
    const espMozo = D.conMozo && m.mozo_esperando > 0;
    return `<a class="mesa-card ${m.estado}${pago ? ' pago' : ''}${espMozo ? ' espera-mozo' : ''}" href="/mesas/mesa/${m.id}" data-mesa="${m.id}">
      ${D.admin ? `<button type="button" class="mesa-editar" data-editar="${m.id}" aria-label="Editar o borrar ${escapeHtml(nombreMesa(m.numero))}" title="Editar o borrar"><i class="bi bi-pencil"></i></button>` : ''}
      <span class="nombre">${escapeHtml(nombreMesa(m.numero))}</span>${zona}
      ${m.carta_esperando ? '<span class="qr-espera" title="Pedido de la carta esperando"><i class="bi bi-qr-code-scan"></i></span>' : ''}
      ${espMozo ? '<span class="qr-espera mozo" title="Pedido del mozo esperando"><i class="bi bi-person-badge"></i></span>' : ''}
      ${ocupada ? `<span class="quien">${m.nombre ? escapeHtml(m.nombre) : '&nbsp;'}${D.conCarta && m.clave ? `<small class="clave">clave ${escapeHtml(m.clave)}</small>` : ''}</span>
        <span class="pie">${m.total > 0 ? `<b>${plata(pago ? m.total - m.pagado : m.total)}</b><small>${espMozo ? 'Pedido del mozo esperando' : pago ? 'falta' : minutos(m.desde)}</small>` : `<small>${m.carta_esperando ? 'Pedido de la carta esperando' : 'Sentados, sin pedir'}</small>`}</span>`
        : `<span class="pie"><small>${m.estado === 'libre' ? 'Libre' : m.estado === 'reservada' ? 'Reservada' : 'No disponible'}</small></span>`}
    </a>`;
  }
  function pintarGrilla() {
    const lista = enZona();
    $('#gridMesas').innerHTML = lista.length ? lista.map(tarjeta).join('')
      : `<div class="vacio-guia">${mesas.length ? 'No hay mesas en esta zona.' : 'Todavía no hay mesas.'} ${D.admin ? 'Creá una con <b>+ Mesa</b>: alcanza con el número o un nombre, como <i>Terraza 2</i>.' : 'Las tiene que crear el administrador.'}</div>`;
  }

  // ---------------------------------------------------------------- Plano
  const TAM = { chica: 70, mediana: 95, grande: 130 };
  let proporcion = 1.6;   // ancho / alto del plano: en el celular parado es más alto que ancho
  const columnas = (n) => Math.max(1, Math.min(n, Math.round(Math.sqrt(n * proporcion)) || 1));
  function posicionDe(m, i, n) {
    if (m.pos_x != null && m.pos_y != null && m.pos_x <= 1000 && m.pos_y <= 1000) return [m.pos_x, m.pos_y];
    const cols = columnas(n), fila = Math.floor(i / cols), col = i % cols;   // sin ubicar: en filas, hasta que la acomoden
    return [Math.round((col + .5) * 1000 / cols), Math.round((fila + .5) * 1000 / Math.ceil(n / cols))];
  }
  function pintarPlano() {
    const plano = $('#plano');
    const z = zonas.find((x) => String(x.id) === zonaSel);
    const conFoto = !!(z && z.tiene_foto);
    plano.classList.toggle('editando', editando);
    plano.style.backgroundImage = conFoto ? `url('/api/mesas/zonas/${z.id}/foto?v=${z.foto_rev}')` : '';
    plano.classList.toggle('con-foto', !!conFoto);
    if (conFoto && plano.dataset.foto !== `${z.id}-${z.foto_rev}`) {
      const img = new Image();
      img.onload = () => { plano.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`; };
      img.src = `/api/mesas/zonas/${z.id}/foto?v=${z.foto_rev}`;
      plano.dataset.foto = `${z.id}-${z.foto_rev}`;
    } else if (!conFoto) { plano.style.aspectRatio = ''; plano.dataset.foto = ''; }
    const lista = enZona();
    // En pantallas chicas (celular) las mesas se achican para no pisarse, y ninguna queda cortada en el borde
    const W = plano.clientWidth || 1000, H = plano.clientHeight || 600;
    proporcion = W / H;
    const sinUbicar = lista.filter((m) => !(m.pos_x != null && m.pos_y != null && m.pos_x <= 1000 && m.pos_y <= 1000)).length;
    let k = sinUbicar === lista.length ? 1 : Math.min(1, W / 900);   // acomodadas a mano: se achican parejo con el plano
    if (sinUbicar) {
      const cols = columnas(lista.length), filas = Math.ceil(lista.length / cols);
      k = Math.min(k, (0.86 * Math.min(W / cols, H / filas)) / 78);
    }
    k = Math.max(0.45, Math.min(1, k));
    plano.style.setProperty('--k', k.toFixed(3));
    plano.style.setProperty('--kf', Math.max(0.62, k).toFixed(3));
    const LADO = { chica: 62, mediana: 78, grande: 106 };
    const dentro = (v, lado, total) => { const medio = (lado * k) / 2 + 3; return Math.min(Math.max(v / 1000 * total, medio), total - medio) / total * 100; };
    plano.innerHTML = lista.map((m, i) => {
      const t = m.ancho >= 120 ? 'grande' : m.ancho <= 75 ? 'chica' : 'mediana';
      const [px, py] = posicionDe(m, i, lista.length);
      const x = dentro(px, LADO[t], W) * 10, y = dentro(py, LADO[t], H) * 10;
      const pago = m.estado === 'ocupada' && m.pagado > 0;
      return `<button type="button" class="mesa-box ${m.estado} ${t} ${m.forma === 'redonda' ? 'redonda' : ''}${pago ? ' pago' : ''}" data-mesa="${m.id}" style="left:${x / 10}%;top:${y / 10}%">
        <b>${escapeHtml(String(m.numero))}</b>${m.estado === 'ocupada' && m.nombre ? `<small class="quien">${escapeHtml(m.nombre)}</small>` : ''}${m.estado === 'ocupada' && m.total > 0 ? `<small>${plata(pago ? m.total - m.pagado : m.total)}</small>` : ''}</button>`;
    }).join('') || `<div class="plano-vacio">${D.admin ? 'Tocá <b>+ Mesa</b> para poner la primera mesa de esta zona.' : 'No hay mesas en esta zona.'}</div>`;
    $('#ayudaPlano').innerHTML = editando ? 'Arrastrá cada mesa a su lugar. Tocala para cambiarle el nombre, la forma o el tamaño. Se guarda sola.'
      : D.admin ? 'Tocá una mesa para abrir su cuenta. Con <b>Acomodar mesas</b> las movés y ponés una foto de tu local de fondo.' : 'Tocá una mesa para abrir su cuenta.';
    if (D.admin) {
      $('#btnEditarPlano').hidden = editando;
      $('#edicion').hidden = !editando;
      $('#btnQuitarFoto').hidden = !conFoto;
      $('#txtFoto').textContent = conFoto ? 'Cambiar foto' : 'Foto de fondo';
      $('#fotoZona').disabled = !z;
      $('#fotoZona').parentElement.hidden = !z;
    }
  }

  // Si se gira el celular o cambia el ancho, se vuelve a acomodar
  let tGiro = null;
  window.addEventListener('resize', () => { clearTimeout(tGiro); tGiro = setTimeout(() => { if (vista === 'plano' && !document.querySelector('.mesa-box.arrastrando')) pintarPlano(); }, 150); });

  // Arrastrar (mouse o dedo)
  let arrastre = null;
  $('#plano').addEventListener('pointerdown', (e) => {
    const b = e.target.closest('.mesa-box');
    if (!b || !editando) return;
    e.preventDefault();
    const r = $('#plano').getBoundingClientRect();
    arrastre = { b, r, id: Number(b.dataset.mesa), x0: e.clientX, y0: e.clientY, movio: false };
    b.setPointerCapture(e.pointerId);
    b.classList.add('arrastrando');
  });
  $('#plano').addEventListener('pointermove', (e) => {
    if (!arrastre) return;
    if (Math.abs(e.clientX - arrastre.x0) + Math.abs(e.clientY - arrastre.y0) > 4) arrastre.movio = true;
    const x = Math.min(980, Math.max(20, (e.clientX - arrastre.r.left) / arrastre.r.width * 1000));
    const y = Math.min(970, Math.max(30, (e.clientY - arrastre.r.top) / arrastre.r.height * 1000));
    arrastre.b.style.left = `${x / 10}%`; arrastre.b.style.top = `${y / 10}%`;
    arrastre.x = Math.round(x); arrastre.y = Math.round(y);
  });
  $('#plano').addEventListener('pointerup', async () => {
    if (!arrastre) return;
    const a = arrastre; arrastre = null;
    a.b.classList.remove('arrastrando');
    if (!a.movio) return editarMesa(mesas.find((m) => m.id === a.id));
    const m = mesas.find((x) => x.id === a.id);
    if (m) { m.pos_x = a.x; m.pos_y = a.y; }
    try { await api(`/${a.id}/posicion`, 'PUT', { pos_x: a.x, pos_y: a.y }); } catch (e) { Swal.fire({ icon: 'error', title: e.message }); }
  });
  $('#plano').addEventListener('click', (e) => {
    const b = e.target.closest('.mesa-box');
    if (b && !editando) abrirMesa(Number(b.dataset.mesa));
  });

  // Mesa libre: antes de cargar, "¿A nombre de quién?" (Gómez). Se puede saltear. Ocupada: entra directo.
  async function abrirMesa(id) {
    const m = mesas.find((x) => x.id === id);
    if (!m || m.estado !== 'libre') { location.href = `/mesas/mesa/${id}`; return; }
    const r = await Swal.fire({
      title: nombreMesa(m.numero), input: 'text', inputLabel: '¿A nombre de quién? (opcional)', inputPlaceholder: 'Ej: Gómez',
      inputAttributes: { maxlength: 60, autocomplete: 'off', autocapitalize: 'words' },
      showCancelButton: true, showDenyButton: true, confirmButtonText: 'Abrir mesa', denyButtonText: 'Sin nombre', cancelButtonText: 'Cancelar',
      denyButtonColor: '#6c757d',
    });
    if (r.isDismissed) return;
    const nombre = r.isConfirmed ? String(r.value || '').trim() : '';
    location.href = `/mesas/mesa/${id}${nombre ? `?nombre=${encodeURIComponent(nombre)}` : ''}`;
  }
  $('#gridMesas').addEventListener('click', (e) => {
    const a = e.target.closest('a.mesa-card');
    if (!a || e.target.closest('[data-editar]') || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    abrirMesa(Number(a.dataset.mesa));
  });

  // ---------------------------------------------------------------- Crear y editar
  const opcionesZona = (actual) => `<option value="">Sin zona</option>${zonas.map((z) => `<option value="${z.id}"${String(z.id) === String(actual ?? '') ? ' selected' : ''}>${escapeHtml(z.nombre)}</option>`).join('')}<option value="nueva">+ Zona nueva…</option>`;
  async function zonaElegida(valor, nueva) {
    if (valor !== 'nueva') return valor ? { zona_id: Number(valor) } : { zona_id: null, zona: '' };
    return nueva.trim() ? { zona: nueva.trim() } : { zona_id: null, zona: '' };
  }
  async function nuevaMesa() {
    const zonaActual = zonaSel && zonaSel !== 'sin' ? zonaSel : '';
    const { value } = await Swal.fire({
      title: 'Nueva mesa',
      html: `<input id="mNombre" class="swal2-input" maxlength="30" placeholder="Ej: 5, Terraza 2, Barra" autocomplete="off">
        <label class="d-block text-start small mt-3 mb-1 fw-semibold">Zona <span class="fw-normal text-muted">(opcional)</span></label><select id="mZona" class="form-select">${opcionesZona(zonaActual)}</select><input id="mZonaNueva" class="form-control mt-2" placeholder="Nombre de la zona (Salón, Vereda…)" maxlength="40" hidden>`,
      showCancelButton: true, confirmButtonText: 'Crear', cancelButtonText: 'Cancelar', focusConfirm: false,
      didOpen: () => {
        $('#mNombre').focus();
        $('#mZona').addEventListener('change', (e) => { $('#mZonaNueva').hidden = e.target.value !== 'nueva'; if (e.target.value === 'nueva') $('#mZonaNueva').focus(); });
        $('#mNombre').addEventListener('keydown', (e) => { if (e.key === 'Enter') Swal.clickConfirm(); });
      },
      preConfirm: async () => {
        const numero = $('#mNombre').value.trim();
        if (!numero) { Swal.showValidationMessage('Poné el número o el nombre de la mesa'); return false; }
        const centro = vista === 'plano' ? { pos_x: 500, pos_y: 500 } : {};
        try { return await api('/crear', 'POST', { numero, ...await zonaElegida($('#mZona').value, $('#mZonaNueva').value), ...centro }); } catch (e) { Swal.showValidationMessage(e.message); return false; }
      },
    });
    if (value) { await recargar(); aviso('Mesa creada'); }
  }
  // Lápiz de cada mesa en la grilla (con "Armar las mesas"): editar o borrar sin pasar por el plano
  $('#gridMesas').addEventListener('click', (e) => {
    const b = e.target.closest('[data-editar]');
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    editarMesa(mesas.find((m) => m.id === Number(b.dataset.editar)));
  });
  async function editarMesa(m) {
    if (!m || !D.admin) return;
    const t = m.ancho >= 120 ? 'grande' : m.ancho <= 75 ? 'chica' : 'mediana';
    const r = await Swal.fire({
      title: nombreMesa(m.numero),
      html: `<label class="d-block text-start small mb-1 fw-semibold">Nombre</label><input id="mNombre" class="form-control" maxlength="30" value="${escapeHtml(m.numero)}">
        <label class="d-block text-start small mt-3 mb-1 fw-semibold">Zona</label><select id="mZona" class="form-select">${opcionesZona(m.zona_id)}</select><input id="mZonaNueva" class="form-control mt-2" placeholder="Nombre de la zona" maxlength="40" hidden>
        <div class="row g-2 mt-2"><div class="col"><label class="d-block text-start small mb-1 fw-semibold">Forma</label><select id="mForma" class="form-select"><option value="cuadrada">Cuadrada</option><option value="redonda"${m.forma === 'redonda' ? ' selected' : ''}>Redonda</option></select></div>
        <div class="col"><label class="d-block text-start small mb-1 fw-semibold">Tamaño</label><select id="mTam" class="form-select">${Object.keys(TAM).map((k) => `<option${k === t ? ' selected' : ''}>${k}</option>`).join('')}</select></div></div>`,
      showCancelButton: true, showDenyButton: true, confirmButtonText: 'Guardar', denyButtonText: 'Borrar', cancelButtonText: 'Cancelar', focusConfirm: false,
      didOpen: () => { $('#mZona').addEventListener('change', (e) => { $('#mZonaNueva').hidden = e.target.value !== 'nueva'; }); },
      preConfirm: async () => {
        try {
          await api(`/${m.id}`, 'PUT', { numero: $('#mNombre').value.trim(), descripcion: m.descripcion || '', ...await zonaElegida($('#mZona').value, $('#mZonaNueva').value) });
          const lado = TAM[$('#mTam').value];
          await api(`/${m.id}/posicion`, 'PUT', { pos_x: m.pos_x ?? 500, pos_y: m.pos_y ?? 500, forma: $('#mForma').value, ancho: lado, alto: lado });
          return true;
        } catch (e) { Swal.showValidationMessage(e.message); return false; }
      },
    });
    if (r.isDenied) {
      const ok = await Swal.fire({ icon: 'warning', title: `¿Borrar ${nombreMesa(m.numero)}?`, text: 'Si tuvo ventas, se archiva: deja de aparecer pero las ventas siguen en los reportes.', showCancelButton: true, confirmButtonText: 'Borrar', cancelButtonText: 'No', confirmButtonColor: '#CF2F2B' });
      if (!ok.isConfirmed) return;
      try { const d = await api(`/${m.id}`, 'DELETE'); aviso(d.archivada ? 'Mesa archivada (sus ventas quedan en los reportes)' : 'Mesa borrada'); } catch (e) { return Swal.fire({ icon: 'error', title: e.message }); }
    }
    if (r.isConfirmed || r.isDenied) await recargar();
  }
  // Varias de una: del 1 al 10 (o del 20 al 30). Las que ya existen se saltean.
  async function variasMesas() {
    const zonaActual = zonaSel && zonaSel !== 'sin' ? zonaSel : '';
    const desdeSug = (Math.max(0, ...mesas.map((m) => (/^\d+$/.test(m.numero) ? Number(m.numero) : 0))) + 1);
    const { value } = await Swal.fire({
      title: 'Crear varias mesas',
      html: `<div class="row g-2 text-start"><div class="col"><label class="small fw-semibold mb-1" for="vDesde">Desde la</label><input id="vDesde" type="number" min="0" class="form-control form-control-lg" value="${desdeSug}"></div>
        <div class="col"><label class="small fw-semibold mb-1" for="vHasta">Hasta la</label><input id="vHasta" type="number" min="0" class="form-control form-control-lg" value="${desdeSug + 9}"></div></div>
        <label class="d-block text-start small mt-3 mb-1 fw-semibold">Zona <span class="fw-normal text-muted">(opcional)</span></label><select id="mZona" class="form-select">${opcionesZona(zonaActual)}</select><input id="mZonaNueva" class="form-control mt-2" placeholder="Nombre de la zona (Salón, Vereda…)" maxlength="40" hidden>
        <div class="form-text text-start mt-2">Si un número ya existe, se saltea. Para usar menos mesas un día, alcanza con dejarlas libres.</div>`,
      showCancelButton: true, confirmButtonText: 'Crear', cancelButtonText: 'Cancelar', focusConfirm: false,
      didOpen: () => { $('#vHasta').focus(); $('#vHasta').select(); $('#mZona').addEventListener('change', (e) => { $('#mZonaNueva').hidden = e.target.value !== 'nueva'; }); },
      preConfirm: async () => {
        try { return await api('/crear-varias', 'POST', { desde: $('#vDesde').value, hasta: $('#vHasta').value, ...await zonaElegida($('#mZona').value, $('#mZonaNueva').value) }); } catch (e) { Swal.showValidationMessage(e.message); return false; }
      },
    });
    if (!value) return;
    await recargar();
    const n = value.creadas.length, s = value.salteadas.length;
    aviso(n ? `${n === 1 ? 'Se creó 1 mesa' : `Se crearon ${n} mesas`}${s ? ` (${s} ya existían)` : ''}` : 'Esas mesas ya existían');
  }
  async function nuevaZona() {
    const { value } = await Swal.fire({ title: 'Nueva zona', input: 'text', inputPlaceholder: 'Ej: Salón, Vereda, Terraza', inputAttributes: { maxlength: 40 }, showCancelButton: true, confirmButtonText: 'Crear', cancelButtonText: 'Cancelar',
      preConfirm: async (v) => { try { return await api('/zonas', 'POST', { nombre: v }); } catch (e) { Swal.showValidationMessage(e.message); return false; } } });
    if (value) { zonaSel = String(value.id); guardado('axo.mesas.zona', zonaSel); await recargar(); }
  }
  async function editarZona() {
    const z = zonas.find((x) => String(x.id) === zonaSel);
    if (!z) return;
    const r = await Swal.fire({ title: 'Zona', input: 'text', inputValue: z.nombre, inputAttributes: { maxlength: 40 }, showCancelButton: true, showDenyButton: true, confirmButtonText: 'Guardar', denyButtonText: 'Borrar zona', cancelButtonText: 'Cancelar',
      preConfirm: async (v) => { try { return await api(`/zonas/${z.id}`, 'PUT', { nombre: v }); } catch (e) { Swal.showValidationMessage(e.message); return false; } } });
    if (r.isDenied) {
      const ok = await Swal.fire({ icon: 'warning', title: `¿Borrar la zona ${z.nombre}?`, text: 'Las mesas no se borran: quedan sin zona.', showCancelButton: true, confirmButtonText: 'Borrar', cancelButtonText: 'No' });
      if (!ok.isConfirmed) return;
      await api(`/zonas/${z.id}`, 'DELETE');
      zonaSel = '';
    }
    if (r.isConfirmed || r.isDenied) await recargar();
  }
  if (D.admin) {
    $('#btnNuevaMesa').addEventListener('click', nuevaMesa);
    $('#btnNuevaZona').addEventListener('click', nuevaZona);
    $('#btnVariasMesas').addEventListener('click', variasMesas);
    $('#btnEditarPlano').addEventListener('click', () => { editando = true; pintar(); });
    $('#btnListoPlano').addEventListener('click', () => { editando = false; pintar(); });
    $('#fotoZona').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f || !zonaSel || zonaSel === 'sin') return;
      const fd = new FormData();
      fd.append('foto', await achicarFoto(f, 1600, 0.82).catch(() => f));
      try { await api(`/zonas/${zonaSel}/foto`, 'POST', fd, true); await recargar(); aviso('Foto puesta. Arrastrá las mesas a su lugar.'); } catch (err) { Swal.fire({ icon: 'error', title: err.message }); }
    });
    $('#btnQuitarFoto').addEventListener('click', async () => { await api(`/zonas/${zonaSel}/foto`, 'DELETE'); await recargar(); });
  }

  // ---------------------------------------------------------------- Vista
  // ---------------------------------------------------------------- Pedidos (motito = envío, bolsita = retira)
  // Se ven acá mientras falta cobrarlos. Al cobrarlos se guardan como venta y desaparecen.
  function pintarLlevar() {
    $('#llevar').hidden = !llevar.length;
    $('#llevarCuenta').textContent = llevar.length;
    $('#llevarLista').innerHTML = llevar.map((p) => {
      const envio = p.entrega === 'envio';
      const estado = p.sin_pedir && !p.en_cocina && !p.listos ? 'Sin pedir a cocina' : p.en_cocina ? 'En cocina' : p.listos ? (envio ? (p.salio_at ? 'En camino' : 'Listo para salir') : 'Listo para retirar') : (p.subtotal ? '' : 'Vacío');
      const falta = p.total - p.pagado;
      return `<a class="llevar-card ${envio ? 'envio' : 'retira'}" href="/mesas/cuenta/${p.id}">
        <span class="ico"><i class="bi ${envio ? 'bi-scooter' : 'bi-bag'}"></i></span>
        <span class="txt"><b>${escapeHtml(p.contacto && p.contacto !== 'Pedido' ? p.contacto : p.numero)}</b>
          <small>${escapeHtml(p.contacto && p.contacto !== 'Pedido' ? `${p.numero} · ` : '')}${envio ? 'Envío' : 'Retira'}${estado ? ` · ${estado}` : ''}</small>
          ${envio && p.direccion ? `<small class="dir">${escapeHtml(p.direccion)}</small>` : ''}</span>
        <span class="pie"><b>${plata(falta)}</b><span class="sin-pagar">${p.pagado > 0 ? 'Falta pagar' : 'Sin pagar'}</span></span>
      </a>`;
    }).join('');
  }
  async function nuevoPedido() {
    let entrega = 'envio';
    const { value } = await Swal.fire({
      title: 'Nuevo pedido',
      html: `<div class="seg-entrega" role="group" aria-label="Tipo de pedido">
          <button type="button" class="on" data-entrega="envio"><i class="bi bi-scooter"></i>Envío</button>
          <button type="button" data-entrega="retiro"><i class="bi bi-bag"></i>Retira</button></div>
        <input id="pNombre" class="form-control mt-3" maxlength="60" placeholder="A nombre de… (opcional)" autocomplete="off">
        <div id="pSoloEnvio"><input id="pDir" class="form-control mt-2" maxlength="200" placeholder="¿Adónde va? (opcional)" autocomplete="off">
        <div class="input-group mt-2"><span class="input-group-text">Envío $</span><input id="pCosto" type="number" min="0" step="any" class="form-control" value="${Number(D.envioCosto) || 0}"></div></div>`,
      showCancelButton: true, confirmButtonText: 'Crear y cargar', cancelButtonText: 'Cancelar', focusConfirm: false,
      didOpen: (el) => {
        $('#pNombre').focus();
        el.querySelector('.seg-entrega').addEventListener('click', (e) => {
          const b = e.target.closest('[data-entrega]'); if (!b) return;
          entrega = b.dataset.entrega;
          el.querySelectorAll('[data-entrega]').forEach((x) => x.classList.toggle('on', x === b));
          $('#pSoloEnvio').hidden = entrega !== 'envio';
        });
        el.addEventListener('keydown', (e) => { if (e.key === 'Enter') Swal.clickConfirm(); });
      },
      preConfirm: async () => {
        try { return await api('/llevar', 'POST', { entrega, nombre: $('#pNombre').value.trim(), direccion: $('#pDir').value.trim(), costo_envio: $('#pCosto').value }); } catch (e) { Swal.showValidationMessage(e.message); return false; }
      },
    });
    if (value) location.href = `/mesas/cuenta/${value.id}`;
  }
  $('#btnNuevoPedido').addEventListener('click', nuevoPedido);

  // ---------------------------------------------------------------- Pedidos que llegan desde la carta (QR)
  // El "ding" y la voz los hace public/js/aviso-carta.js (en todas las pantallas). Aceptar: se carga en la mesa, va a la cocina y sale la comanda.
  function pintarCarta() {
    $('#cartaPed').hidden = !carta.length;
    $('#cartaCuenta').textContent = carta.length;
    $('#cartaLista').innerHTML = carta.map((c) => `<article class="carta-card">
      <div class="cab"><span class="mesa">${escapeHtml(nombreMesa(c.mesa))}</span><b>${escapeHtml(c.nombre || '')}</b><small>${minutos(c.created_at) || 'recién'}</small></div>
      <ul>${c.items.map((i) => `<li><span class="q">${Number(i.cantidad)}</span>${escapeHtml(i.nombre)}${i.nota ? `<em>${escapeHtml(i.nota)}</em>` : ''}</li>`).join('')}</ul>
      <div class="pie"><b>${plata(c.total)}</b>
        <button type="button" class="btn btn-sm btn-rechazar" data-rechazar="${c.id}">Rechazar</button>
        <button type="button" class="btn btn-sm btn-success" data-aceptar="${c.id}"><i class="bi bi-check-lg me-1"></i>Aceptar</button></div>
    </article>`).join('');
  }
  $('#cartaLista').addEventListener('click', async (e) => {
    const ok = e.target.closest('[data-aceptar]'), no = e.target.closest('[data-rechazar]');
    if (!ok && !no) return;
    const id = Number((ok || no).dataset.aceptar || (ok || no).dataset.rechazar);
    const c = carta.find((x) => x.id === id);
    try {
      if (ok) {
        ok.disabled = true;
        const r = await api(`/carta/${id}/aceptar`, 'POST');
        aviso(`${nombreMesa(c.mesa)}: pedido aceptado, imprimiendo la comanda`);
        if (r.item_ids.length) imprimirOculto(`/mesas/pedidos/${r.pedido_id}/comanda?auto_print=1&item_ids=${r.item_ids.join(',')}`);
      } else {
        const m = await Swal.fire({ title: `¿Rechazar el pedido de ${escapeHtml(c.nombre || nombreMesa(c.mesa))}?`, input: 'text', inputLabel: 'Motivo (lo ve el cliente, opcional)', inputPlaceholder: 'Ej: esa mesa no es la tuya, se terminó…', inputAttributes: { maxlength: 120 }, showCancelButton: true, confirmButtonText: 'Rechazar', cancelButtonText: 'Volver', confirmButtonColor: '#CF2F2B' });
        if (!m.isConfirmed) return;
        await api(`/carta/${id}/rechazar`, 'POST', { motivo: m.value || '' });
        aviso('Pedido rechazado');
      }
      await recargar();
    } catch (err) { if (ok) ok.disabled = false; Swal.fire({ icon: 'error', title: err.message }); }
  });

  // ---------------------------------------------------------------- Pedidos que mandan los mozos desde el celular
  // El aviso con voz lo hace public/js/aviso-mozo.js. Aceptar: sale la comanda en esta impresora. Rechazar: el mozo ve el motivo.
  function pintarMozo() {
    $('#mozoPed').hidden = !mozo.length;
    $('#mozoCuenta').textContent = mozo.length;
    $('#mozoLista').innerHTML = mozo.map((c) => `<article class="carta-card">
      <div class="cab"><span class="mesa">${escapeHtml(c.llevar ? 'Pedido' : nombreMesa(c.mesa))}</span><b>${escapeHtml(c.nombre || '')}</b><small>${escapeHtml(c.mesero || '')} · ${minutos(c.created_at) || 'recién'}</small></div>
      <ul>${c.items.map((i) => `<li><span class="q">${Number(i.cantidad)}</span>${escapeHtml(i.nombre)}${i.nota ? `<em>${escapeHtml(i.nota)}</em>` : ''}</li>`).join('')}</ul>
      <div class="pie"><b>${plata(c.total)}</b>
        <button type="button" class="btn btn-sm btn-rechazar" data-mrechazar="${c.id}">Rechazar</button>
        <button type="button" class="btn btn-sm btn-success" data-maceptar="${c.id}"><i class="bi bi-printer me-1"></i>${D.conMozo === 'sola' ? 'Imprimir' : 'Aceptar'}</button></div>
    </article>`).join('');
  }
  $('#mozoLista').addEventListener('click', async (e) => {
    const ok = e.target.closest('[data-maceptar]'), no = e.target.closest('[data-mrechazar]');
    if (!ok && !no) return;
    const id = Number((ok || no).dataset.maceptar || (ok || no).dataset.mrechazar);
    const c = mozo.find((x) => x.id === id);
    const donde = c.llevar ? 'el pedido' : nombreMesa(c.mesa);
    try {
      if (ok) {
        ok.disabled = true;
        const r = await api(`/mozo/${id}/aceptar`, 'POST');
        aviso(`${donde}: imprimiendo la comanda`);
        if (r.item_ids.length) imprimirOculto(`/mesas/pedidos/${r.pedido_id}/comanda?auto_print=1&item_ids=${r.item_ids.join(',')}`);
      } else {
        const m = await Swal.fire({ title: `¿Rechazar el pedido de ${escapeHtml(donde)}?`, input: 'text', inputLabel: `Motivo (lo ve ${escapeHtml(c.mesero || 'el mozo')} en su celular)`, inputPlaceholder: 'Ej: no hay hamburguesa triple', inputAttributes: { maxlength: 120 },
          showCancelButton: true, confirmButtonText: 'Rechazar', cancelButtonText: 'Volver', confirmButtonColor: '#CF2F2B', inputValidator: (v) => (!v || v.trim().length < 3 ? 'Escribí por qué' : undefined) });
        if (!m.isConfirmed) return;
        await api(`/mozo/${id}/rechazar`, 'POST', { motivo: m.value.trim() });
        aviso('Pedido rechazado: el mozo lo ve en su celular');
      }
      if (window.AvisoMozo) window.AvisoMozo.revisar();
      await recargar();
    } catch (err) { if (ok) ok.disabled = false; Swal.fire({ icon: 'error', title: err.message }); await recargar(); }
  });
  window.MesasRecargar = () => recargar();   // el aviso de los mozos lo llama cuando imprime uno solo

  function pintar() {
    pintarMozo();
    pintarCarta();
    pintarLlevar();
    zonaValida();
    $('#verGrilla').classList.toggle('on', vista === 'grilla');
    $('#verPlano').classList.toggle('on', vista === 'plano');
    $('#vistaGrilla').hidden = vista !== 'grilla';
    $('#vistaPlano').hidden = vista !== 'plano';
    pintarZonas();
    if (vista === 'grilla') pintarGrilla(); else pintarPlano();
  }
  $('#verGrilla').addEventListener('click', () => { vista = 'grilla'; editando = false; guardado('axo.mesas.vista', vista); pintar(); });
  $('#verPlano').addEventListener('click', () => { vista = 'plano'; guardado('axo.mesas.vista', vista); pintar(); });

  let avisoEl = null, reloj = null;
  function aviso(t) {
    if (!avisoEl) { avisoEl = document.createElement('div'); avisoEl.className = 'aviso-mesas'; avisoEl.setAttribute('role', 'status'); document.body.append(avisoEl); }
    avisoEl.textContent = t; avisoEl.classList.add('visible');
    clearTimeout(reloj); reloj = setTimeout(() => avisoEl.classList.remove('visible'), 2800);
  }

  pintar();
  // Se pone al día sola (otro equipo abre o cobra una mesa). Sin cambios, el servidor contesta sin datos.
  setInterval(() => { if (!document.hidden && !editando && !arrastre && !Swal.isVisible()) recargar().catch(() => {}); }, 6000);
})();
