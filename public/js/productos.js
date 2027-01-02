document.addEventListener('DOMContentLoaded', function() {
    const modal = new bootstrap.Modal(document.getElementById('nuevoProductoModal'));
    // Modal para gestión de hijos (Padre -> Hijos)
    // Relacionado con: views/productos.ejs (#hijosProductoModal) y routes/productos.js (/:padreId/hijos)
    const modalHijosEl = document.getElementById('hijosProductoModal');
    const modalHijos = modalHijosEl ? new bootstrap.Modal(modalHijosEl) : null;
    const formProducto = document.getElementById('formProducto');
    const buscarProducto = document.getElementById('buscarProducto');
    let timeoutId;

    // Estado UI para gestión de hijos
    let hijosPadreId = null;
    let hijosPadreNombre = '';

    // ===== Hijos como "items" de texto (nuevo) =====
    // Relacionado con: views/productos.ejs (#nuevoItemHijoNombre, #btnAgregarItemHijo, #listaItemsHijosConfigurados)
    // y routes/productos.js (/:padreId/hijos-items)
    let hijosItemsActuales = []; // [{id, producto_padre_id, nombre, orden}]


    function setLoadingList(targetEl, show) {
        if (!targetEl) return;
        if (show) {
            targetEl.innerHTML = `
              <div class="list-group-item text-muted small">
                <span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>
                Cargando...
              </div>`;
        } else {
            // noop (se reemplaza al renderizar)
        }
    }

    // ====== Items hijos (texto) ======
    async function cargarItemsHijosDelPadre() {
        const lista = document.getElementById('listaItemsHijosConfigurados');
        const empty = document.getElementById('emptyItemsHijosConfigurados');
        if (!lista || !empty) return;

        setLoadingList(lista, true);
        empty.classList.add('d-none');

        try {
            const resp = await fetch(`/api/productos/${encodeURIComponent(hijosPadreId)}/hijos-items`);
            const data = await resp.json();
            if (!resp.ok) throw new Error(data.error || 'Error al cargar las opciones');

            hijosItemsActuales = Array.isArray(data) ? data : [];
            renderItemsHijosActuales();
        } catch (err) {
            lista.innerHTML = `<div class="list-group-item text-danger small">${escapeHtml(err.message || 'Error al cargar las opciones')}</div>`;
            hijosItemsActuales = [];
        }
    }

    function renderItemsHijosActuales() {
        const lista = document.getElementById('listaItemsHijosConfigurados');
        const empty = document.getElementById('emptyItemsHijosConfigurados');
        if (!lista || !empty) return;

        lista.innerHTML = '';
        if (!hijosItemsActuales || hijosItemsActuales.length === 0) {
            empty.classList.remove('d-none');
            return;
        }
        empty.classList.add('d-none');

        hijosItemsActuales.forEach(it => {
            const item = document.createElement('div');
            item.className = 'list-group-item d-flex justify-content-between align-items-center';
            item.innerHTML = `
              <div class="fw-semibold">${escapeHtml(it.nombre || '')}</div>
              <button type="button" class="btn btn-sm btn-outline-danger" data-item-hijo-id="${escapeHtml(it.id)}" title="Quitar opción">
                <i class="bi bi-x-lg"></i>
              </button>
            `;
            lista.appendChild(item);
        });
    }

    async function agregarItemHijo(nombre) {
        try {
            const resp = await fetch(`/api/productos/${encodeURIComponent(hijosPadreId)}/hijos-items`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ nombre: String(nombre || '').trim() })
            });
            const data = await resp.json();
            if (!resp.ok) throw new Error(data.error || 'Error al agregar la opción');
            await cargarItemsHijosDelPadre();
        } catch (err) {
            alert(err.message || 'No se pudo agregar la opción');
        }
    }

    async function quitarItemHijo(itemId) {
        try {
            const resp = await fetch(`/api/productos/${encodeURIComponent(hijosPadreId)}/hijos-items/${encodeURIComponent(itemId)}`, {
                method: 'DELETE',
                headers: { 'Accept': 'application/json' }
            });
            const data = await resp.json();
            if (!resp.ok) throw new Error(data.error || 'Error al quitar la opción');
            await cargarItemsHijosDelPadre();
        } catch (err) {
            alert(err.message || 'No se pudo quitar la opción');
        }
    }

    // Delegación: quitar item hijo desde lista
    document.getElementById('listaItemsHijosConfigurados')?.addEventListener('click', function (e) {
        const btn = e.target.closest('button[data-item-hijo-id]');
        if (!btn) return;
        const itemId = btn.getAttribute('data-item-hijo-id');
        if (!itemId) return;
        if (confirm('¿Quitar este ítem hijo del producto padre?')) {
            quitarItemHijo(itemId);
        }
    });

    // Agregar item hijo desde input + botón
    document.getElementById('btnAgregarItemHijo')?.addEventListener('click', async function () {
        const input = document.getElementById('nuevoItemHijoNombre');
        if (!input) return;
        const raw = String(input.value || '').trim();
        if (!raw) return alert('Escribí el nombre de la opción.');

        // Permitir agregar varios separados por coma
        const parts = raw.split(',').map(s => s.trim()).filter(Boolean);
        for (const nombre of parts) {
            await agregarItemHijo(nombre);
        }

        input.value = '';
        input.focus();
    });

    // Enter en el input también agrega
    document.getElementById('nuevoItemHijoNombre')?.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            document.getElementById('btnAgregarItemHijo')?.click();
        }
    });

    document.getElementById('btnCopiarOpciones')?.addEventListener('click', async () => {
        const resp = await fetch(`/api/productos/${encodeURIComponent(hijosPadreId)}/hijos-items/copiar`, { method: 'POST', headers: { Accept: 'application/json' } });
        const data = await resp.json().catch(() => ({}));
        alert(resp.ok ? `Listo: las opciones quedaron en los ${data.productos + 1} productos de ${data.categoria}.` : (data.error || 'No se pudo copiar'));
    });

    // Función GLOBAL llamada desde views/productos.ejs (delegación en la tabla)
    // No la movemos a otro archivo para mantener relación directa con el panel actual.
    window.gestionarHijosProducto = async function (padreId, padreNombre) {
        if (!modalHijos) return alert('No se pudo abrir.');

        hijosPadreId = Number(padreId);
        hijosPadreNombre = String(padreNombre || '');

        const titleEl = document.getElementById('hijosPadreNombre');
        const idEl = document.getElementById('hijosPadreId');
        if (titleEl) titleEl.textContent = hijosPadreNombre;
        if (idEl) idEl.value = String(hijosPadreId);

        // Reset UI
        hijosItemsActuales = [];
        const inputItem = document.getElementById('nuevoItemHijoNombre');
        if (inputItem) inputItem.value = '';

        modalHijos.show();
        // Cargar primero el modo nuevo (items de texto)
        await cargarItemsHijosDelPadre();

        // Enfocar input de ítems al abrir (flujo principal)
        setTimeout(() => document.getElementById('nuevoItemHijoNombre')?.focus(), 250);
    };
    
    // ===== Costo, margen y precio de venta =====
    // Regla: el margen es el % que se suma al costo (costo 1000 + 50 % = 1500).
    // Si cargás costo y margen, el precio se calcula solo; si escribís el precio, se calcula el margen.
    const el = (id) => document.getElementById(id);
    const inCosto = el('costo'), inMargen = el('margen'), inPrecio = el('precioUnidad'), selRedondeo = el('redondeo'), infoGanancia = el('infoGanancia');
    let manda = 'margen';   // qué campo manda cuando cambia el costo: 'margen' (calcula precio) o 'precio' (calcula margen)

    const aNumero = (v) => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
    const dinero = (n) => '$' + n.toLocaleString('es-AR', { maximumFractionDigits: 2 });
    const aTexto = (n) => String(Math.round(n * 100) / 100);

    // El redondeo elegido se recuerda en este navegador (por defecto, al peso)
    function restaurarRedondeo() {
        let g = '1';
        try { g = localStorage.getItem('axo_redondeo') || '1'; } catch (_) { /* sin almacenamiento: queda el valor por defecto */ }
        selRedondeo.value = [...selRedondeo.options].some((o) => o.value === g) ? g : '1';
    }
    restaurarRedondeo();

    function redondear(valor) {
        const paso = parseFloat(selRedondeo.value) || 0.01;
        return Math.round(Math.ceil(valor / paso - 1e-9) * paso * 100) / 100;
    }
    function calcularPrecio() {
        const c = aNumero(inCosto.value), m = aNumero(inMargen.value);
        if (c > 0 && Number.isFinite(m)) inPrecio.value = aTexto(redondear(c * (1 + m / 100)));
    }
    function calcularMargen() {
        const c = aNumero(inCosto.value), p = aNumero(inPrecio.value);
        inMargen.value = c > 0 && Number.isFinite(p) ? String(Math.round((p - c) / c * 1000) / 10) : '';
    }
    function mostrarGanancia() {
        const c = aNumero(inCosto.value), p = aNumero(inPrecio.value);
        infoGanancia.className = 'ganancia';
        if (!(c > 0) || !(p > 0)) { infoGanancia.textContent = 'Cargá el costo y el margen: el precio se calcula solo. O escribí el precio y se calcula el margen.'; return; }
        const gan = p - c;
        infoGanancia.classList.add(gan >= 0 ? 'pos' : 'neg');
        infoGanancia.textContent = (gan >= 0 ? 'Ganás ' : 'Perdés ') + dinero(Math.abs(gan)) + ' por unidad · ' + (Math.round(gan / c * 1000) / 10) + ' % sobre el costo · ' + (Math.round(gan / p * 1000) / 10) + ' % del precio de venta';
    }
    inCosto.addEventListener('input', () => { if (manda === 'margen' && inMargen.value !== '') calcularPrecio(); else calcularMargen(); mostrarGanancia(); });
    inMargen.addEventListener('input', () => { manda = 'margen'; calcularPrecio(); mostrarGanancia(); });
    inPrecio.addEventListener('input', () => { manda = 'precio'; calcularMargen(); mostrarGanancia(); });
    selRedondeo.addEventListener('change', () => {
        try { localStorage.setItem('axo_redondeo', selRedondeo.value); } catch (_) { /* ignorar */ }
        if (manda === 'margen') calcularPrecio();
        mostrarGanancia();
    });
    // Al entrar a un número se selecciona todo: se tipea encima sin borrar
    [inCosto, inMargen, inPrecio].forEach((i) => {
        let recienEnfocado = false;
        i.addEventListener('focus', () => { i.select(); recienEnfocado = true; });
        i.addEventListener('mouseup', (e) => { if (recienEnfocado) e.preventDefault(); recienEnfocado = false; });   // el clic no deshace la selección
    });

    // Lo usa editarProducto() (fuera de este bloque) para cargar los valores del producto
    window.preciosProducto = {
        cargar(costo, precio) {
            inCosto.value = Number(costo) > 0 ? aTexto(Number(costo)) : '';
            inPrecio.value = precio === '' || precio === undefined || precio === null ? '' : aTexto(Number(precio));
            manda = 'precio';
            calcularMargen();
            mostrarGanancia();
        },
        limpiar() { inCosto.value = ''; inMargen.value = ''; inPrecio.value = ''; manda = 'margen'; mostrarGanancia(); },
    };
    mostrarGanancia();

    // ===== Búsqueda y teclado =====
    const filasVisibles = () => Array.from(document.querySelectorAll('#productosTabla tr')).filter((r) => r.style.display !== 'none');
    let seleccion = -1;

    function seleccionar(i) {
        const filas = filasVisibles();
        document.querySelectorAll('#productosTabla tr.fila-sel').forEach((r) => r.classList.remove('fila-sel'));
        if (!filas.length || i < 0) { seleccion = -1; return; }
        seleccion = Math.max(0, Math.min(filas.length - 1, i));
        filas[seleccion].classList.add('fila-sel');
        filas[seleccion].scrollIntoView({ block: 'nearest' });
    }
    function filaSeleccionada() { return filasVisibles()[seleccion] || null; }
    function accionEnFila(accion) {
        const fila = filaSeleccionada();
        const boton = fila && fila.querySelector(`[data-action="${accion}"]`);
        if (boton) boton.click();
    }

    function aplicarFiltro() {
        clearTimeout(timeoutId);
        const t = buscarProducto.value.trim().toLowerCase();
        document.querySelectorAll('#productosTabla tr').forEach((row) => {
            row.style.display = !t || row.textContent.toLowerCase().includes(t) ? '' : 'none';
        });
        seleccionar(t ? 0 : -1);   // con una búsqueda, la primera coincidencia queda lista para Enter
    }
    buscarProducto.addEventListener('input', () => { clearTimeout(timeoutId); timeoutId = setTimeout(aplicarFiltro, 200); });

    function limpiarFormulario() {
        document.getElementById('productoId').value = '';
        formProducto.reset();
        restaurarRedondeo();
        window.preciosProducto.limpiar();
        document.getElementById('modalTitle').textContent = 'Nuevo Producto';
        document.getElementById('previewImagenProducto').style.display = 'none';
        document.getElementById('previewImagenProducto').src = '';
    }
    function abrirNuevo() {
        limpiarFormulario();
        modal.show();
    }

    const modalProductoEl = document.getElementById('nuevoProductoModal');
    const hayModalAbierto = () => !!document.querySelector('.modal.show');

    document.addEventListener('keydown', function (e) {
        const enModalProducto = modalProductoEl.classList.contains('show');
        // Dentro del formulario: Ctrl+Enter guarda desde cualquier campo; Enter guarda salvo en la descripción
        if (enModalProducto) {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || (e.target.tagName === 'INPUT' && e.target.type !== 'file'))) {
                e.preventDefault();
                document.getElementById('guardarProducto').click();
            }
            return;
        }
        if (hayModalAbierto()) return;   // otros modales (opciones): no interferir

        const enTexto = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName);
        const enBuscador = e.target === buscarProducto;
        const k = e.key;

        if ((e.ctrlKey || e.metaKey) && !e.altKey) {
            if (k.toLowerCase() === 'b') { e.preventDefault(); buscarProducto.focus(); buscarProducto.select(); }
            else if (k.toLowerCase() === 'n') { e.preventDefault(); abrirNuevo(); }
            return;
        }
        if (e.altKey) return;

        if (enBuscador) {
            if (k === 'ArrowDown') { e.preventDefault(); seleccionar(seleccion + 1); }
            else if (k === 'ArrowUp') { e.preventDefault(); seleccionar(seleccion - 1); }
            else if (k === 'Enter') { e.preventDefault(); aplicarFiltro(); accionEnFila('editar'); }
            else if (k === 'Escape') { if (buscarProducto.value) { buscarProducto.value = ''; aplicarFiltro(); } else { buscarProducto.blur(); seleccionar(-1); } }
            return;
        }
        if (enTexto) return;

        if (k === '/') { e.preventDefault(); buscarProducto.focus(); buscarProducto.select(); }
        else if (k === 'n' || k === 'N') { e.preventDefault(); abrirNuevo(); }
        else if (k === 'ArrowDown') { e.preventDefault(); seleccionar(seleccion + 1); }
        else if (k === 'ArrowUp') { e.preventDefault(); seleccionar(seleccion - 1); }
        else if (k === 'Home') { e.preventDefault(); seleccionar(0); }
        else if (k === 'End') { e.preventDefault(); seleccionar(filasVisibles().length - 1); }
        else if (k === 'Enter' || k === 'e' || k === 'E') { if (filaSeleccionada()) { e.preventDefault(); accionEnFila('editar'); } }
        else if (k === 'h' || k === 'H') { if (filaSeleccionada()) { e.preventDefault(); accionEnFila('hijos'); } }
        else if (k === 'Delete') { if (filaSeleccionada()) { e.preventDefault(); accionEnFila('eliminar'); } }
        else if (k === 'Escape') { seleccionar(-1); }
    });

    // Clic en una fila también la deja seleccionada (para seguir con el teclado)
    document.getElementById('productosTabla').addEventListener('click', function (e) {
        const fila = e.target.closest('tr'); if (!fila) return;
        seleccionar(filasVisibles().indexOf(fila));
    });

    // Agotado: hasta mañana (vuelve solo a las 6) o hasta volver a activarlo. Lo mismo que mantener apretado en la Caja.
    document.getElementById('productosTabla').addEventListener('click', async function (e) {
        const b = e.target.closest('[data-action="agotado"]'); if (!b) return;
        const id = b.dataset.id, nombre = b.dataset.nombre, esta = b.dataset.agotado;
        let pedido;
        if (esta) {
            const r = await Swal.fire({ title: nombre, html: `Está agotado <b>${esta === 'manual' ? 'hasta que lo actives' : 'hasta mañana'}</b>.`, icon: 'info', showCancelButton: true, confirmButtonText: 'Ya hay: activarlo', cancelButtonText: 'Dejarlo agotado' });
            if (!r.isConfirmed) return;
            pedido = fetch(`/api/agotados/${id}`, { method: 'DELETE' });
        } else {
            const r = await Swal.fire({ title: `¿Se terminó ${nombre}?`, html: 'Queda en gris con la cinta <b>AGOTADO</b> en la Caja, las mesas y la carta, y no se puede cargar.', showDenyButton: true, showCancelButton: true,
                confirmButtonText: 'Agotado hasta mañana', denyButtonText: 'Hasta que lo active', cancelButtonText: 'Cancelar', confirmButtonColor: '#CF2F2B', denyButtonColor: '#5B6470', footer: '<small>"Hasta mañana" vuelve solo a las 6 de la mañana.</small>' });
            if (!r.isConfirmed && !r.isDenied) return;
            pedido = fetch(`/api/agotados/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hasta: r.isDenied ? 'manual' : 'manana' }) });
        }
        const res = await pedido;
        if (!res.ok) { const d = await res.json().catch(() => ({})); return Swal.fire({ icon: 'error', title: d.error || d.message || 'No se pudo cambiar' }); }
        location.reload();
    });

    // Al abrir el formulario: nuevo → código; edición → costo (lo que más se cambia)
    modalProductoEl.addEventListener('shown.bs.modal', function () {
        const nuevo = !document.getElementById('productoId').value;
        const campo = nuevo ? document.getElementById('codigo') : inCosto;
        campo.focus(); if (campo.select) campo.select();
    });

    // Manejar guardado de producto
    document.getElementById('imagenProducto').addEventListener('change', function () {
        const file = this.files && this.files[0];
        const preview = document.getElementById('previewImagenProducto');
        if (!file || !file.type.startsWith('image/')) return;
        const url = URL.createObjectURL(file);
        preview.src = url;
        preview.style.display = 'block';
    });

    document.getElementById('guardarProducto').addEventListener('click', async function() {
        if (!formProducto.checkValidity()) {
            formProducto.reportValidity();
            return;
        }

        const formData = new FormData();
        formData.append('codigo', document.getElementById('codigo').value);
        formData.append('nombre', document.getElementById('nombre').value);
        formData.append('costo', aNumero(inCosto.value) || 0);
        formData.append('precio_unidad', aNumero(inPrecio.value) || 0);
        formData.append('categoria', document.getElementById('categoria').value);
        formData.append('descripcion', document.getElementById('descripcion').value);
        formData.append('en_carta', document.getElementById('enCarta').checked ? 1 : 0);
        const archivoImagen = document.getElementById('imagenProducto').files[0];
        if (archivoImagen) formData.append('imagen', await achicarFoto(archivoImagen).catch(() => archivoImagen));

        const btnGuardar = document.getElementById('guardarProducto');
        if (btnGuardar.disabled) return;
        btnGuardar.disabled = true;
        const productoId = document.getElementById('productoId').value;
        const url = productoId ? `/productos/${productoId}` : '/productos';
        const method = productoId ? 'PUT' : 'POST';

        try {
            const response = await fetch(url, {
                method: method,
                body: formData
            });

            if (!response.ok) {
                const data = await response.json();
                throw new Error(data.error || 'Error al guardar el producto');
            }

            location.reload();
        } catch (error) {
            btnGuardar.disabled = false;
            alert(error.message);
        }
    });

    // Limpiar formulario al abrir modal para nuevo producto
    document.getElementById('nuevoProductoModal').addEventListener('show.bs.modal', function(event) {
        if (!event.relatedTarget) return; // Si se abre para editar o por teclado, ya se preparó antes
        limpiarFormulario();
    });

    // Agregar tooltips para mostrar las teclas rápidas
    const tooltips = [
        { 
            element: buscarProducto, 
            title: 'Teclas rápidas: / o Ctrl+B'
        },
        {
            element: document.querySelector('[data-bs-target="#nuevoProductoModal"]'),
            title: 'Tecla rápida: N'
        }
    ];

    tooltips.forEach(({element, title}) => {
        if (element) {
            element.setAttribute('title', title);
            new bootstrap.Tooltip(element);
        }
    });
});

// Función para editar producto
function editarProducto(id) {
    fetch(`/productos/${id}`)
        .then(response => response.json())
        .then(producto => {
            document.getElementById('productoId').value = producto.id;
            document.getElementById('codigo').value = producto.codigo;
            document.getElementById('nombre').value = producto.nombre;
            window.preciosProducto.cargar(producto.costo, producto.precio_unidad);
            document.getElementById('categoria').value = producto.categoria || '';
            document.getElementById('descripcion').value = producto.descripcion || '';
            document.getElementById('enCarta').checked = Number(producto.en_carta) !== 0;
            document.getElementById('imagenProducto').value = '';
            const preview = document.getElementById('previewImagenProducto');
            if (producto.tiene_imagen) {
                preview.src = `/productos/${producto.id}/imagen?t=${Date.now()}`;
                preview.style.display = 'block';
            } else {
                preview.src = '';
                preview.style.display = 'none';
            }
            
            document.getElementById('modalTitle').textContent = 'Editar Producto';
            const modal = new bootstrap.Modal(document.getElementById('nuevoProductoModal'));
            modal.show();
        })
        .catch(error => alert('Error al cargar el producto'));
}

// Función para eliminar producto
function eliminarProducto(id) {
    if (!confirm('¿Está seguro de eliminar este producto?')) {
        return;
    }

    fetch(`/productos/${id}`, {
        method: 'DELETE'
    })
        .then(response => {
            if (!response.ok) {
                throw new Error('Error al eliminar el producto');
            }
            location.reload();
        })
        .catch(error => alert(error.message));
} 