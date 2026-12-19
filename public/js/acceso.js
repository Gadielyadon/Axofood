// Ingreso: mostrar la contraseña, evitar el doble envío y un leve movimiento 3D al mover el mouse.
(function () {
  document.querySelectorAll('.ver').forEach((b) => b.addEventListener('click', () => {
    const input = b.parentElement.querySelector('input');
    const ver = input.type === 'password';
    input.type = ver ? 'text' : 'password';
    b.setAttribute('aria-label', ver ? 'Ocultar la contraseña' : 'Mostrar la contraseña');
    b.firstElementChild.className = ver ? 'bi bi-eye-slash' : 'bi bi-eye';
    input.focus();
  }));
  const form = document.querySelector('form');
  form.addEventListener('submit', () => { const b = form.querySelector('.tecla'); setTimeout(() => { b.disabled = true; }, 0); });
  window.addEventListener('pageshow', () => { form.querySelector('.tecla').disabled = false; });

  if (!window.matchMedia('(hover: hover) and (min-width: 861px) and (prefers-reduced-motion: no-preference)').matches) return;
  const raiz = document.documentElement.style;
  let pendiente = false;
  document.addEventListener('pointermove', (e) => {
    if (pendiente) return;
    pendiente = true;
    requestAnimationFrame(() => {
      pendiente = false;
      const x = e.clientX / window.innerWidth - 0.5, y = e.clientY / window.innerHeight - 0.5;
      raiz.setProperty('--ry', `${x * 9}deg`); raiz.setProperty('--rx', `${-y * 7}deg`);
      raiz.setProperty('--ry2', `${x * 4}deg`); raiz.setProperty('--rx2', `${-y * 3}deg`);
    });
  });
})();
