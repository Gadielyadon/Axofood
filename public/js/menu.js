// Menú (sección activa y hoja "Más" en celular) y tablas que en celular se leen como fichas.
(function () {
  const ruta = window.location.pathname;
  document.querySelectorAll('.axo-link[href]').forEach((a) => {
    const href = a.getAttribute('href');
    if (ruta === href || ruta.startsWith(href + '/')) { a.classList.add('active'); a.setAttribute('aria-current', 'page'); }
  });
  const hoja = document.getElementById('axoHoja');
  const masBtn = document.querySelector('.axo-inf [data-menu-abrir]');
  // Si la sección actual no está en la barra de abajo, queda marcado "Más"
  if (masBtn && !document.querySelector('.axo-inf .axo-link.active')) masBtn.classList.add('active');

  function abrir(si) {
    hoja.classList.toggle('abierta', si);
    document.body.style.overflow = si ? 'hidden' : '';
    if (masBtn) masBtn.setAttribute('aria-expanded', String(si));
    if (si) hoja.querySelector('[data-menu-cerrar]')?.focus({ preventScroll: true });
  }
  document.querySelectorAll('[data-menu-abrir]').forEach((b) => b.addEventListener('click', () => abrir(true)));
  hoja.addEventListener('click', (e) => { if (e.target === hoja || e.target.closest('[data-menu-cerrar]')) abrir(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && hoja.classList.contains('abierta')) abrir(false); });

  document.querySelector('.axo-lado .axo-link.active')?.scrollIntoView({ block: 'nearest' });

  // Salir con la caja abierta: se pregunta si cerrarla. Al administrador, solo si la abrió él.
  const dialogo = document.getElementById('dialogoSalir');
  if (dialogo) {
    let formSalir = null;
    document.querySelectorAll('form[action="/logout"]').forEach((f) => f.addEventListener('submit', async (e) => {
      e.preventDefault();
      formSalir = f;
      if (!await Conexion.puedeSalir()) return;
      try {
        const s = await (await fetch('/cierre/estado', { headers: { Accept: 'application/json' } })).json();
        if (s.abierta && (dialogo.dataset.rol === 'cajero' || s.abierta_por === dialogo.dataset.usuario)) { abrir(false); dialogo.showModal(); return; }
      } catch (_) { /* sin respuesta: se sale igual */ }
      f.submit();
    }));
    dialogo.addEventListener('click', (e) => {
      const b = e.target.closest('[data-salir]');
      if (!b) return;
      if (b.dataset.salir === 'dejar') formSalir.submit();
      else if (b.dataset.salir === 'cerrar') window.location.href = '/cierre?salir=1';
      else dialogo.close();
    });
  }

  // Cada celda recibe el título de su columna (data-col). Se repite cuando la pantalla redibuja las filas.
  function rotular(tabla) {
    const titulos = [...tabla.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    tabla.querySelectorAll('tbody > tr').forEach((tr) => [...tr.children].forEach((td, i) => {
      if (titulos[i] && !td.hasAttribute('colspan')) td.setAttribute('data-col', titulos[i]);
      if (titulos[i] === 'Acciones') td.classList.add('ficha-acciones');
      if (!td.hasAttribute('colspan') && String(i) === (tabla.dataset.titulo || '0')) td.classList.add('ficha-titulo');
    }));
  }
  document.addEventListener('DOMContentLoaded', () => document.querySelectorAll('table.fichas').forEach((t) => {
    rotular(t);
    new MutationObserver(() => rotular(t)).observe(t.tBodies[0], { childList: true });
  }));
})();
