/* Se carga solo para el dueño del sistema:
   1) Ofrece instalar el sistema como aplicación en el celular.
   2) Ofrece activar las notificaciones.
   3) Muestra arriba el aviso del abono, por si no las activó.
   4) Muestra los mensajes de soporte, en grande o como franja.
   Ajustes en la etiqueta <script>: data-silencio = pantallas donde no aparece nada; data-donde = dónde va el aviso. */
(function () {
  'use strict';
  if (window.AxAvisos) return;
  var yo = document.currentScript ? document.currentScript.dataset : {};
  var silencio = String(yo.silencio || '').split(',').concat('/mi-plan').some(function (p) { return p && (location.pathname === p || location.pathname.indexOf(p + '/') === 0); });
  var ua = navigator.userAgent, iphone = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  var instalador = null;
  addEventListener('beforeinstallprompt', function (e) { if (document.getElementById('instalarBox')) return; e.preventDefault(); instalador = e; });

  function soporta() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
  function esApp() { return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; }
  function esCelu() { return iphone || /Android|Mobile/i.test(ua); }
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (_) {} return null; }
  function pausado(k, dias) { return Date.now() - Number(ls(k) || 0) < dias * 864e5; }
  function bytes(s) { var b = atob((s + '='.repeat((4 - s.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')), a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }
  function json(url, cuerpo) {
    return fetch(url, { method: cuerpo ? 'POST' : 'GET', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
      .then(function (r) { return r.json().then(function (d) { if (!r.ok || d.ok === false) throw new Error(d.error || 'No se pudo completar'); return d; }); });
  }

  // Suscribe este celular a las notificaciones
  function activar(rol) {
    if (!soporta()) return Promise.reject(new Error(iphone && !esApp() ? 'En iPhone primero agregá el sistema a la pantalla de inicio y abrilo desde ese ícono.' : 'Este navegador no permite notificaciones.'));
    return Notification.requestPermission().then(function (p) {
      if (p !== 'granted') throw new Error(p === 'denied' ? 'Las notificaciones están bloqueadas. Activalas en los ajustes del celular.' : 'No se activaron.');
      return navigator.serviceWorker.register('/sw.js').then(function () { return navigator.serviceWorker.ready; });
    }).then(function (reg) {
      return json('/api/push/clave').then(function (k) {
        return reg.pushManager.getSubscription().then(function (s) { return s || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(k.publicKey) }); });
      });
    }).then(function (s) { return json('/api/push/suscribir', { subscription: s.toJSON(), rol: rol || 'admin' }); })
      .then(function (d) { ls('axPushOk:' + (rol || 'admin'), String(Date.now())); return d; });
  }
  // Si ya dio permiso, confirma la suscripción en silencio una vez por semana
  function refrescar(rol) { if (soporta() && Notification.permission === 'granted' && !pausado('axPushOk:' + rol, 7)) activar(rol).catch(function () {}); }

  function css() {
    if (document.getElementById('axAvisosCss')) return;
    var s = document.createElement('style'); s.id = 'axAvisosCss';
    s.textContent = '.axav{display:flex;align-items:center;gap:12px;margin:12px 16px;padding:11px 14px;border-radius:14px;border:1.5px solid;font-size:14.5px;line-height:1.35}' +
      '.axav .t{flex:1;min-width:0;overflow-wrap:anywhere}.axav .b{flex-shrink:0;border-radius:10px;padding:10px 14px;font-weight:700;font-size:14px;color:#fff;text-decoration:none}' +
      '.axav .x{flex-shrink:0;width:40px;height:40px;border:0;background:none;font-size:22px;line-height:1;cursor:pointer;color:inherit}' +
      '.axav.info{background:#EEF3FF;border-color:#C9D8FF;color:#183A8F}.axav.info .b{background:#1B4FD8}.axav.hoy{background:#FFF4E0;border-color:#F5C77A;color:#6B3E00}.axav.hoy .b{background:#8A5200}' +
      '.axav.vencido{background:#FDECEC;border-color:#F3A9A9;color:#7A1616}.axav.vencido .b{background:#B42318}.axav.revision{background:#F1F5F9;border-color:#D3DBE8;color:#334155}' +
      '.axcar{position:fixed;left:50%;bottom:calc(18px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);z-index:4000;width:min(440px,calc(100% - 24px));box-sizing:border-box;background:#fff;color:#0F1B33;border-radius:18px;box-shadow:0 20px 50px rgba(15,27,51,.3);padding:18px;text-align:left;font-size:15px;line-height:1.45}' +
      '.axcar b.h{display:block;font-size:17px;font-weight:800}.axcar p{margin:4px 0 14px;color:#4A5672}.axcar ol{margin:4px 0 14px;padding-left:20px;color:#33405C}.axcar li{margin:4px 0}.axcar svg{display:inline-block;width:19px;height:19px;vertical-align:-4px;fill:none;stroke:#1B4FD8;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}' +
      '.axcar .bs{display:flex;gap:8px}.axcar button{min-height:46px;border-radius:12px;font:inherit;font-weight:700;cursor:pointer;padding:0 16px;margin:0}.axcar .si{border:0;background:#1B4FD8;color:#fff;flex:1}.axcar .no{border:1.5px solid #D3DBE8;background:#fff;color:#33405C}.axcar .err{color:#B42318;font-weight:700;margin:0 0 12px}' +
      '.axmsj{position:fixed;inset:0;z-index:6000;background:rgba(15,27,51,.6);display:flex;padding:18px;overflow:auto;animation:axmsj .18s ease-out;--c:#1B4FD8;--f:#E6EDFF}.axmsj.importante{--c:#A35A00;--f:#FFF0D6}.axmsj.saludo{--c:#0F7A55;--f:#E0F4EA}' +
      '.axmsj .c{margin:auto;box-sizing:border-box;width:min(430px,100%);background:#fff;color:#0F1B33;border-radius:24px;padding:32px 26px 24px;text-align:center;box-shadow:0 30px 80px rgba(15,27,51,.35);font-size:16px;line-height:1.5}' +
      '.axmsj i{width:68px;height:68px;border-radius:50%;background:var(--f);display:flex;align-items:center;justify-content:center;margin:0 auto 16px}.axmsj svg{display:block;width:32px;height:32px;fill:none;stroke:var(--c);stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}' +
      '.axmsj h2{margin:0 0 8px;font-size:23px;font-weight:800;line-height:1.25;color:#0F1B33;overflow-wrap:anywhere}.axmsj .x{color:#4A5672;white-space:pre-line;overflow-wrap:anywhere}' +
      '.axmsj button{display:block;width:100%;min-height:50px;margin:24px 0 0;border:0;border-radius:14px;background:var(--c);color:#fff;font:inherit;font-weight:700;cursor:pointer}.axmsj button:focus-visible{outline:3px solid #8FB0FF;outline-offset:2px}@keyframes axmsj{from{opacity:0}}@media(prefers-reduced-motion:reduce){.axmsj{animation:none}}' +
      '@media(max-width:899px){.axav{margin:10px;flex-wrap:wrap}.axcar{bottom:calc(88px + env(safe-area-inset-bottom,0px))}}';
    document.head.appendChild(s);
  }

  function franja(nivel, texto, boton, clave) {
    if (silencio || (clave && ls(clave))) return;
    css();
    var d = document.createElement('div'); d.className = 'axav ' + nivel; d.setAttribute('role', 'status');
    var t = document.createElement('div'); t.className = 't'; t.textContent = texto; d.appendChild(t);
    if (boton) { var a = document.createElement('a'); a.className = 'b'; a.href = '/mi-plan'; a.textContent = boton; d.appendChild(a); }
    if (clave) { var x = document.createElement('button'); x.type = 'button'; x.className = 'x'; x.setAttribute('aria-label', 'Cerrar aviso'); x.textContent = '×'; x.onclick = function () { ls(clave, '1'); d.remove(); }; d.appendChild(x); }
    var donde = document.querySelector(yo.donde || '.main-content > .page-body, .main-content main, .mv-wrap, main') || document.body;
    donde.insertBefore(d, donde.firstChild);
  }

  function cartel(titulo, cuerpo, si, clave, alTocar) {
    css();
    var c = document.createElement('div'); c.className = 'axcar'; c.setAttribute('role', 'dialog'); c.setAttribute('aria-label', titulo);
    c.innerHTML = '<b class="h">' + titulo + '</b>' + cuerpo + '<div class="err" role="alert" hidden></div><div class="bs">' + (si ? '<button type="button" class="si">' + si + '</button>' : '') + '<button type="button" class="no">' + (si ? 'Ahora no' : 'Entendido') + '</button></div>';
    document.body.appendChild(c);
    c.querySelector('.no').onclick = function () { ls(clave, String(Date.now())); c.remove(); };
    var b = c.querySelector('.si'); if (b) b.onclick = function () { b.disabled = true; alTocar(c, b); };
  }

  function ofrecerInstalar() {
    if (iphone) return cartel('Instalá el sistema en tu iPhone', '<ol><li>Tocá Compartir <svg viewBox="0 0 24 24"><path d="M12 15V3M8 7l4-4 4 4M6 11H5v10h14V11h-1"/></svg></li><li>Elegí <b>Agregar a inicio</b></li><li>Abrilo desde el ícono nuevo y activá los avisos</li></ol>', null, 'axInstalar');
    cartel('¿Instalar el sistema en tu celular?', '<p>Te queda un ícono como cualquier aplicación y entrás más rápido.</p>', 'Instalar', 'axInstalar', function (c) {
      var i = instalador; instalador = null; c.remove(); i.prompt();
      i.userChoice.then(function (r) { ls('axInstalar', String(Date.now())); if (r.outcome === 'accepted') setTimeout(ofrecerPush, 1500); });
    });
  }
  // Mensajes de soporte: en grande al entrar (cartel) o como franja. Cada uno se cierra una sola vez por equipo.
  var ICONO = {
    novedad: 'M4 10v4a1 1 0 0 0 1 1h3l8 4V5L8 9H5a1 1 0 0 0-1 1zM8 15l1 5h2l-1-4M19.5 9.5a4 4 0 0 1 0 5',
    importante: 'M12 4L2.8 19.5h18.4zM12 10v4.5M12 17v.2',
    saludo: 'M12 3l2.2 5.6L20 11l-5.8 2.4L12 19l-2.2-5.6L4 11l5.8-2.4zM19 17v4M17 19h4'
  };
  function cartelGrande(m, alCerrar) {
    css();
    var antes = document.activeElement, f = document.createElement('div'); f.className = 'axmsj ' + (ICONO[m.tipo] ? m.tipo : 'novedad');
    f.innerHTML = '<div class="c" role="alertdialog" aria-modal="true" aria-labelledby="axmsjT" aria-describedby="axmsjX"><i><svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + (ICONO[m.tipo] || ICONO.novedad) + '"/></svg></i><h2 id="axmsjT"></h2><div class="x" id="axmsjX"></div><button type="button">Entendido</button></div>';
    f.querySelector('h2').textContent = m.titulo; f.querySelector('.x').textContent = m.texto;   // siempre como texto, nunca como código
    document.body.appendChild(f);
    var b = f.querySelector('button');
    function cerrar() { ls('axMensaje:' + m.id, '1'); f.remove(); if (antes && antes.focus) antes.focus(); alCerrar(); }
    b.onclick = cerrar;
    f.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.stopPropagation(); cerrar(); } else if (e.key === 'Tab') { e.preventDefault(); b.focus(); } });
    b.focus({ preventScroll: true });
  }
  function mensajes(m, listo) {
    var cola = [];
    (m ? [m].concat(m.mas || []) : []).reverse().forEach(function (x) {
      if (silencio || (x.vence_ms && x.vence_ms < Date.now()) || ls('axMensaje:' + x.id)) return;
      if (x.forma === 'cartel') cola.push(x);
      else franja(x.tipo === 'importante' ? 'hoy' : 'info', (x.titulo ? x.titulo + (/[.!?]$/.test(x.titulo) ? ' ' : '. ') : '') + x.texto, null, 'axMensaje:' + x.id);
    });
    (function sigue() { var x = cola.shift(); if (x) cartelGrande(x, sigue); else listo(); })();
  }

  var conAbono = false;
  function ofrecerPush() {
    if (!conAbono || !soporta() || Notification.permission !== 'default' || pausado('axPushMasTarde', 5)) return;
    cartel('Activá las notificaciones', '<p>Te avisamos cuando se acerca el vencimiento de tu abono y cuando confirmamos tu pago.</p>', 'Activar', 'axPushMasTarde', function (c, b) {
      b.textContent = 'Activando…';
      activar('admin').then(function () { c.querySelector('.h').textContent = 'Listo'; c.querySelector('p').textContent = 'Las notificaciones quedaron activadas en este celular.'; c.querySelector('.bs').remove(); setTimeout(function () { c.remove(); }, 2500); })
        .catch(function (e) { var er = c.querySelector('.err'); er.hidden = false; er.textContent = e.message; b.disabled = false; b.textContent = 'Reintentar'; });
    });
  }

  window.AxAvisos = { activar: activar, soporta: soporta, esApp: esApp, iphone: iphone };

  function carteles() {
    if (silencio || !(esApp() || esCelu())) return;
    // iPhone no avisa si ya está instalado: ahí se muestran los pasos. En Android se espera un momento a que el navegador ofrezca instalar.
    if (!esApp() && !document.getElementById('instalarBox') && !pausado('axInstalar', 7)) { if (iphone) return ofrecerInstalar(); return setTimeout(function () { if (instalador) ofrecerInstalar(); else ofrecerPush(); }, 2500); }
    ofrecerPush();
  }
  function iniciar() {
    if (window.AX_AVISOS_ROL === 'central') { refrescar('central'); return; }
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(function () {});
    var msj = null;
    json('/api/mi-plan/aviso').then(function (d) {
      conAbono = !!d.conectado;
      msj = d.mensaje;
      if (conAbono) {
        var hoy = new Date().toISOString().slice(0, 10), a = d.aviso;
        if (a) franja(a.nivel, a.texto, a.nivel === 'revision' ? null : a.nivel === 'vencido' ? 'Pagar ahora' : 'Ver cómo pagar', a.cerrable ? 'axAviso:' + a.nivel + ':' + hoy : null);
        else if (d.elegir_dia) franja('info', 'Elegí qué día del mes te queda mejor pagar tu abono.', 'Elegir día', 'axAviso:dia:' + hoy);
        refrescar('admin');
      }
    }).catch(function () {}).then(function () { mensajes(msj, carteles); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
