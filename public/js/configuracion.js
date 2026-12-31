// Configuración: vista previa de imágenes, nombre en vivo y medios de pago — views/configuracion.ejs
(function () {
  'use strict';
  const aviso = document.getElementById('avisoGuardado');
  document.querySelectorAll('#cfgTabs .nav-link').forEach((b) => b.addEventListener('shown.bs.tab', () => {
    if (aviso) aviso.remove();
    history.replaceState(null, '', `/configuracion?p=${b.id.replace(/^tab-|-btn$/g, '')}`);
  }));

  const nombre = document.getElementById('nombreNegocio');
  nombre.addEventListener('input', () => { document.getElementById('miniNombre').textContent = nombre.value.trim() || 'tu local'; });

  // Una foto del celular pesa varios MB: se achica en el navegador antes de subirla
  async function achicar(archivo, max) {
    const img = await createImageBitmap(archivo, { imageOrientation: 'from-image' });
    const k = Math.min(1, max / Math.max(img.width, img.height));
    if (k === 1 && archivo.size < 1500000) return archivo;
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.86));
    return new File([blob], 'foto.jpg', { type: 'image/jpeg' });
  }
  document.querySelectorAll('input[type=file][data-vista]').forEach((input) => input.addEventListener('change', async () => {
    let f = input.files[0];
    if (!f) return;
    if (input.dataset.max) {
      try {
        f = await achicar(f, Number(input.dataset.max));
        const dt = new DataTransfer(); dt.items.add(f); input.files = dt.files;
      } catch (_) { input.value = ''; alert('Esa foto no se pudo abrir. Probá con una JPG o PNG.'); return; }
    }
    const vista = document.querySelector(input.dataset.vista), url = URL.createObjectURL(f);
    if (input.dataset.max) { vista.style.backgroundImage = `url("${url}")`; return; }
    const img = new Image(); img.src = url; img.alt = 'Imagen elegida'; vista.replaceChildren(img);
  }));

  document.querySelectorAll('[data-quitar]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const r = await fetch('/configuracion/quitar-imagen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clave: b.dataset.quitar }) });
    if (r.ok) location.reload(); else { b.disabled = false; alert('No se pudo quitar la imagen'); }
  }));

  // ---------------------------------------------------------------- Medios de pago
  (function initMediosPago() {
      var lista = document.getElementById('listaMedios');
      if (!lista) return;
      var datos = JSON.parse(document.getElementById('datosMedios').textContent);
      var estado = document.getElementById('estadoMedios');
      var medios = datos.medios.map(function (m) { return { id: m.id, nombre: m.nombre, icono: m.icono, activo: m.activo, sistema: m.sistema }; });

      function mensaje(texto, ok) { estado.textContent = texto; estado.className =  (ok ? 'text-success' : 'text-danger'); }

      function dibujar() {
          lista.textContent = '';
          medios.forEach(function (m, i) {
              var fila = document.createElement('div');
              fila.className = 'medio' + (m.activo ? '' : ' apagado');

              var ico = document.createElement('i');
              ico.className = 'ico bi ' + m.icono;

              var sel = document.createElement('select');
              sel.className = 'form-select form-select-sm'; sel.setAttribute('aria-label', 'Icono');
              datos.iconos.forEach(function (c) {
                  var o = document.createElement('option'); o.value = c; o.textContent = c.replace('bi-', ''); if (c === m.icono) o.selected = true; sel.appendChild(o);
              });
              sel.addEventListener('change', function () { m.icono = sel.value; ico.className = 'ico bi ' + m.icono; });

              var inp = document.createElement('input');
              inp.type = 'text'; inp.className = 'form-control'; inp.setAttribute('aria-label', 'Nombre del medio de pago'); inp.maxLength = 30; inp.value = m.nombre; inp.placeholder = 'Nombre (ej: Mercado Pago)';
              inp.addEventListener('input', function () { m.nombre = inp.value; });

              var sw = document.createElement('div'); sw.className = 'form-check form-switch'; sw.title = 'Activo / desactivado';
              var chk = document.createElement('input'); chk.type = 'checkbox'; chk.className = 'form-check-input'; chk.setAttribute('aria-label', 'Activo'); chk.checked = !!m.activo;
              chk.addEventListener('change', function () { m.activo = chk.checked; fila.classList.toggle('apagado', !m.activo); });
              sw.appendChild(chk);

              function boton(icono, titulo, fn, deshabilitado, clase) {
                  var b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-sm ' + (clase || 'btn-outline-secondary'); b.title = titulo; b.disabled = !!deshabilitado;
                  var x = document.createElement('i'); x.className = 'bi ' + icono; b.appendChild(x); b.addEventListener('click', fn); return b;
              }
              var subir = boton('bi-arrow-up', 'Subir', function () { medios.splice(i - 1, 0, medios.splice(i, 1)[0]); dibujar(); }, i === 0);
              var bajar = boton('bi-arrow-down', 'Bajar', function () { medios.splice(i + 1, 0, medios.splice(i, 1)[0]); dibujar(); }, i === medios.length - 1);
              var borrar = boton('bi-trash', m.sistema ? 'Los medios de fábrica no se borran: desactivalo' : 'Quitar', function () { medios.splice(i, 1); dibujar(); }, m.sistema, 'btn-outline-danger');

              [ico, sel, inp, sw, subir, bajar, borrar].forEach(function (e) { fila.appendChild(e); });
              lista.appendChild(fila);
          });
      }

      document.getElementById('btnAgregarMedio').addEventListener('click', function () {
          if (medios.length >= 20) return mensaje('Máximo 20 medios de pago', false);
          medios.push({ id: null, nombre: '', icono: 'bi-wallet2', activo: true, sistema: false });
          dibujar();
          var ult = lista.querySelectorAll('input[type=text]'); if (ult.length) ult[ult.length - 1].focus();
      });

      document.getElementById('btnGuardarMedios').addEventListener('click', function () {
          var btn = this; btn.disabled = true; mensaje('Guardando...', true);
          fetch('/configuracion/medios-pago', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ medios: medios })
          }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
            .then(function (r) {
                if (!r.ok) throw new Error(r.d.error || 'No se pudo guardar');
                medios = r.d.medios.map(function (m) { return { id: m.id, nombre: m.nombre, icono: m.icono, activo: m.activo, sistema: m.sistema }; });
                dibujar(); mensaje('Guardado. Ya se ve en la Caja.', true);
            })
            .catch(function (e) { mensaje(e.message, false); })
            .then(function () { btn.disabled = false; });
      });

      dibujar();
  })();
})();

// Ticket de prueba: se abre aparte con lo guardado, se imprime y se cierra solo
(function () {
  const b = document.getElementById('btnTicketPrueba');
  if (b) b.addEventListener('click', () => imprimirOculto('/configuracion/ticket-prueba?auto_print=1'));
})();

// Forma de trabajo: plantillas y secciones que dependen de otras
(function () {
  const form = document.querySelector('#tab-modo form');
  if (!form) return;
  const campo = (n) => form.querySelector(`[name="${n}"]`);
  const radio = (n, v) => { const r = form.querySelector(`[name="${n}"][value="${v}"]`); if (r) r.checked = true; };
  const PLANTILLAS = {
    rotiseria: { mod_mesas: false, mod_pedidos: true, mod_avisos: true, cocina_modo: 'manual', modo_trabajo: 'mostrador' },
    mesas: { mod_mesas: true, mod_pedidos: false, mod_avisos: false, cocina_modo: 'comanda', modo_trabajo: 'mostrador' },
    bar: { mod_mesas: true, mod_pedidos: true, mod_avisos: false, cocina_modo: 'pantalla', modo_trabajo: 'salon' },
  };
  function ajustar() {
    const mesas = campo('mod_mesas').checked;
    const cocina = (form.querySelector('[name="cocina_modo"]:checked') || {}).value;
    document.getElementById('subPrincipal').hidden = !mesas;
    if (document.getElementById('bloqueMozo')) document.getElementById('bloqueMozo').hidden = !mesas;   // los mozos cargan en Mesas
    const avisos = campo('mod_avisos');
    avisos.disabled = cocina === 'comanda';
    if (cocina === 'comanda') avisos.checked = false;
    document.getElementById('subAvisos').classList.toggle('apagado', cocina === 'comanda');
    document.getElementById('cardCocina').hidden = cocina === 'comanda';
    form.querySelectorAll('.plantilla').forEach((b) => {
      const p = PLANTILLAS[b.dataset.plantilla];
      b.classList.toggle('on', p.mod_mesas === mesas && p.mod_pedidos === campo('mod_pedidos').checked && p.cocina_modo === cocina && p.mod_avisos === avisos.checked);
    });
  }
  form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-plantilla]');
    if (!b) return;
    const p = PLANTILLAS[b.dataset.plantilla];
    ['mod_mesas', 'mod_pedidos', 'mod_avisos'].forEach((k) => { campo(k).checked = p[k]; });
    radio('cocina_modo', p.cocina_modo);
    radio('modo_trabajo', p.modo_trabajo);
    ajustar();
  });
  form.addEventListener('change', ajustar);
  ajustar();
})();
