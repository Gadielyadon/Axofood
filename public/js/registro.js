// Registro de acciones — views/registro.ejs, routes/registro.js
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  // [texto, estilo]: "peligro" para lo que conviene mirar con atención
  const ETIQUETAS = {
    venta_anulada: ['Venta anulada', 'peligro'], descuento: ['Descuento', 'aviso'], login_bloqueado: ['Intentos de ingreso bloqueados', 'peligro'],
    producto_creado: ['Producto creado', 'ok'], producto_modificado: ['Producto modificado', ''], producto_eliminado: ['Producto eliminado', 'peligro'], productos_importados: ['Productos importados', ''],
    usuario_creado: ['Usuario creado', 'ok'], usuario_modificado: ['Usuario modificado', 'aviso'], usuario_eliminado: ['Usuario eliminado', 'peligro'], clave_cambiada: ['Clave cambiada', 'aviso'], clave_restablecida: ['Clave restablecida', 'peligro'],
    venta_sin_internet: ['Venta sin internet', 'aviso'],
    caja_abierta: ['Caja abierta', 'ok'], caja_cerrada: ['Caja cerrada', ''], caja_movimiento: ['Movimiento de caja', 'aviso'],
    pedido_cancelado: ['Pedido cancelado', 'peligro'], producto_quitado: ['Producto quitado de una cuenta', 'peligro'],
    stock_ingreso: ['Ingreso de stock', 'ok'], stock_ajuste: ['Ajuste de stock', 'aviso'], stock_merma: ['Merma de stock', 'aviso'], stock_configurado: ['Stock configurado', ''],
    mesa_creada: ['Mesa creada', ''], mesa_eliminada: ['Mesa eliminada', 'peligro'], cliente_eliminado: ['Cliente eliminado', 'peligro'],
    configuracion_guardada: ['Configuración guardada', ''], medios_pago_guardados: ['Formas de pago modificadas', ''], carta_guardada: ['Carta guardada', ''],
    datos_de_prueba_borrados: ['Datos de prueba borrados', 'peligro'],
  };
  const etiqueta = (a) => ETIQUETAS[a] || [a.replace(/_/g, ' '), ''];
  const fecha = (s) => { const d = new Date(String(s).replace(' ', 'T')); return `${d.toLocaleDateString('es-AR')} ${d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}`; };
  let pagina = 1;
  let listasCargadas = false;

  async function cargar(p) {
    pagina = p || 1;
    const q = new URLSearchParams({ pagina: String(pagina) });
    [['desde', 'fDesde'], ['hasta', 'fHasta'], ['usuario', 'fUsuario'], ['accion', 'fAccion'], ['q', 'fTexto']].forEach(([k, id]) => { if ($(id).value) q.set(k, $(id).value); });
    try {
      const r = await fetch(`/registro/datos?${q}`, { headers: { Accept: 'application/json' } });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudo cargar');
      if (!listasCargadas) {
        listasCargadas = true;
        $('fUsuario').innerHTML = '<option value="">Todos</option>' + d.usuarios.map((n) => `<option>${escapeHtml(n)}</option>`).join('');
        $('fAccion').innerHTML = '<option value="">Todo</option>' + d.acciones.map((a) => `<option value="${escapeHtml(a)}">${escapeHtml(etiqueta(a)[0])}</option>`).join('');
      }
      $('filas').innerHTML = d.filas.length ? d.filas.map((f) => {
        const [texto, estilo] = etiqueta(f.accion);
        return `<tr><td class="text-nowrap">${fecha(f.fecha)}</td><td>${escapeHtml(f.usuario || '')}</td><td><span class="etiqueta ${estilo}">${escapeHtml(texto)}</span></td><td>${escapeHtml(f.detalle || '')}</td></tr>`;
      }).join('') : '<tr><td colspan="4" class="text-center text-muted py-4">No hay acciones con esos filtros.</td></tr>';
      $('infoPagina').textContent = `Página ${d.pagina} de ${d.paginas} · ${d.total} ${d.total === 1 ? 'acción' : 'acciones'}`;
      $('btnAnterior').disabled = d.pagina <= 1;
      $('btnSiguiente').disabled = d.pagina >= d.paginas;
    } catch (e) {
      $('filas').innerHTML = `<tr><td colspan="4" class="text-center text-danger py-4">${escapeHtml(e.message)}</td></tr>`;
    }
  }
  $('filtros').addEventListener('submit', (e) => { e.preventDefault(); cargar(1); });
  ['fUsuario', 'fAccion'].forEach((id) => $(id).addEventListener('change', () => cargar(1)));
  $('btnAnterior').addEventListener('click', () => cargar(pagina - 1));
  $('btnSiguiente').addEventListener('click', () => cargar(pagina + 1));
  cargar(1);
})();
