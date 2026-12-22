// Funciones compartidas por las pantallas. Se carga antes del script de cada pantalla.
// Escapa texto que viene de la base antes de insertarlo como HTML (evita que un nombre con <...> rompa la pantalla).
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Imprime una pantalla de ticket SIN abrir otra pestaña: se carga en un marco invisible de esta misma página
// y se manda a imprimir (el diálogo de impresión aparece encima). La pantalla del ticket avisa cuando termina
// (o cuando se cancela) y el marco se quita solo. Devuelve una promesa que se cumple en ese momento.
function imprimirOculto(url) {
  return new Promise((resolve) => {
    const marco = document.createElement('iframe');
    marco.setAttribute('aria-hidden', 'true');
    marco.setAttribute('tabindex', '-1');
    marco.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none;';
    let limite = null;
    const terminar = () => {
      window.removeEventListener('message', alMensaje);
      clearTimeout(limite);
      marco.remove();
      resolve();
    };
    function alMensaje(e) { if (e.source === marco.contentWindow && e.data && e.data.axoImpreso) terminar(); }
    window.addEventListener('message', alMensaje);
    limite = setTimeout(terminar, 60000);   // por si el navegador nunca avisa
    marco.src = url;
    document.body.appendChild(marco);
  });
}

// Achica una foto antes de subirla (las del celular pesan varios MB; en pantalla se ve igual con 30 a 60 KB)
async function achicarFoto(archivo, max = 640, calidad = 0.8) {
  if (!/^image\/(jpeg|png|webp)$/.test(archivo.type)) return archivo;
  const img = await createImageBitmap(archivo, { imageOrientation: 'from-image' });
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/webp', calidad));
  return blob && blob.size < archivo.size ? new File([blob], blob.type === 'image/webp' ? 'foto.webp' : 'foto.png', { type: blob.type }) : archivo;
}

// Ventanas de aviso en español en todas las pantallas
if (typeof Swal !== 'undefined') Swal = Swal.mixin({ confirmButtonText: 'Aceptar', cancelButtonText: 'Cancelar' });   // eslint-disable-line no-global-assign

// Una ventana de aviso (con un campo para escribir) abierta arriba de otra ventana: la de abajo no tiene que robarle el cursor
if (document.addEventListener) {
  document.addEventListener('focusin', (e) => {
    if (e.target && e.target.closest && e.target.closest('.swal2-container')) e.stopImmediatePropagation();
  }, true);
}
