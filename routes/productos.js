'use strict';
const ExcelJS = require('exceljs');
const multer = require('multer');
const db = require('../db');
const { requirePermiso } = require('../middleware/auth');
const permisos = require('../lib/permisos');
const { registrar } = require('../lib/registro');
const { subidor, tipoImagen, imagenProducto } = require('../lib/imagenes');
const { Router, HttpError, entero, texto, esUnico, esReferenciado } = require('../lib/http');

// Se monta para meseros y administradores: todos pueden CONSULTAR (buscar, ver opciones),
// pero crear, modificar, borrar e importar es solo del administrador.
const router = Router();
const admin = requirePermiso('productos');   // crear, cambiar precios, importar
const subirFoto = subidor(5).single('imagen');
const subirExcel = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } }).single('archivo');
const MAX_FILAS_IMPORTACION = 5000;

// Margen = porcentaje que se suma al costo (costo 1000 + margen 50 % = precio 1500)
const precioConMargen = (costo, margen) => Math.round(costo * (1 + margen / 100) * 100) / 100;

function datosProducto(body) {
    const costo = Number(body.costo || 0);
    if (!Number.isFinite(costo) || costo < 0 || costo > 1e9) throw new HttpError(400, 'El costo es inválido');
    let precio = Number(body.precio_unidad || 0);
    // Sin precio pero con costo y margen: el precio se calcula solo
    if (!precio && costo > 0 && body.margen !== undefined && body.margen !== '') {
        const margen = Number(body.margen);
        if (!Number.isFinite(margen) || margen < -100 || margen > 100000) throw new HttpError(400, 'El margen es inválido');
        precio = precioConMargen(costo, margen);
    }
    if (!Number.isFinite(precio) || precio < 0 || precio > 1e9) throw new HttpError(400, 'El precio es inválido');
    return {
        costo,
        codigo: texto(body.codigo, 'El código', { max: 50, requerido: true }),
        nombre: texto(body.nombre, 'El nombre', { max: 100, requerido: true }),
        precio,
        categoria: texto(body.categoria, 'La categoría', { max: 60 }),
        descripcion: texto(body.descripcion, 'La descripción', { max: 200 }),
        enCarta: body.en_carta === undefined ? 1 : (Number(body.en_carta) ? 1 : 0),
    };
}

// ---- Consulta ----
router.get('/', admin, (req, res) => {
    res.render('productos', {
        productos: (() => { const ag = require('../lib/agotados').manuales(); return db.all('SELECT id, codigo, nombre, costo, precio_unidad, categoria, descripcion, en_carta, created_at, updated_at, (imagen IS NOT NULL) AS tiene_imagen FROM productos WHERE tipo = \'producto\' ORDER BY nombre')
            .map((p) => ({ ...p, agotado: ag[p.id] ? (ag[p.id].hasta === 'manual' ? 'manual' : 'manana') : null })); })(),
        categorias: db.all("SELECT DISTINCT categoria FROM productos WHERE categoria IS NOT NULL AND categoria <> '' ORDER BY categoria").map((r) => r.categoria),
    });
});

router.get('/buscar', (req, res) => {
    const q = `%${String(req.query.q || '').trim()}%`;
    res.json(db.all('SELECT id, codigo, nombre, precio_unidad FROM productos WHERE tipo = \'producto\' AND (nombre LIKE ? OR codigo LIKE ?) ORDER BY nombre LIMIT 10', q, q));
});

router.get('/:id(\\d+)', (req, res) => {
    const p = db.get('SELECT id, codigo, nombre, costo, precio_unidad, categoria, descripcion, en_carta, (imagen IS NOT NULL) AS tiene_imagen FROM productos WHERE id = ?', entero(req.params.id));
    if (!p) throw new HttpError(404, 'Producto no encontrado');
    if (!permisos.puede(req.session?.user, 'productos')) delete p.costo;   // el costo es solo del administrador
    res.json({ ...p, tiene_imagen: !!p.tiene_imagen });
});

router.get('/:id(\\d+)/imagen', imagenProducto(db));

// ---- Alta / edición / baja (admin) ----
router.post('/', admin, subirFoto, (req, res) => {
    const d = datosProducto(req.body);
    try {
        const r = req.file
            ? db.run('INSERT INTO productos (codigo, nombre, costo, precio_unidad, categoria, descripcion, en_carta, imagen, imagen_tipo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', d.codigo, d.nombre, d.costo, d.precio, d.categoria, d.descripcion, d.enCarta, req.file.buffer, tipoImagen(req.file))
            : db.run('INSERT INTO productos (codigo, nombre, costo, precio_unidad, categoria, descripcion, en_carta) VALUES (?, ?, ?, ?, ?, ?, ?)', d.codigo, d.nombre, d.costo, d.precio, d.categoria, d.descripcion, d.enCarta);
        registrar(req, 'producto_creado', `${d.codigo} · ${d.nombre} · precio $${d.precio}`, 'producto', r.lastInsertRowid);
        res.status(201).json({ id: r.lastInsertRowid, message: 'Producto creado exitosamente' });
    } catch (e) {
        if (esUnico(e)) throw new HttpError(409, 'Ya existe un producto con ese código');
        throw e;
    }
});

router.put('/:id(\\d+)', admin, subirFoto, (req, res) => {
    const id = entero(req.params.id);
    const d = datosProducto(req.body);
    const antes = db.get('SELECT codigo, nombre, costo, precio_unidad FROM productos WHERE id = ?', id);
    try {
        const r = req.file
            ? db.run('UPDATE productos SET codigo = ?, nombre = ?, costo = ?, precio_unidad = ?, categoria = ?, descripcion = ?, en_carta = ?, imagen = ?, imagen_tipo = ?, updated_at = ahora() WHERE id = ?', d.codigo, d.nombre, d.costo, d.precio, d.categoria, d.descripcion, d.enCarta, req.file.buffer, tipoImagen(req.file), id)
            : db.run('UPDATE productos SET codigo = ?, nombre = ?, costo = ?, precio_unidad = ?, categoria = ?, descripcion = ?, en_carta = ?, updated_at = ahora() WHERE id = ?', d.codigo, d.nombre, d.costo, d.precio, d.categoria, d.descripcion, d.enCarta, id);
        if (!r.changes) throw new HttpError(404, 'Producto no encontrado');
        const cambios = [];
        if (antes.precio_unidad !== d.precio) cambios.push(`precio $${antes.precio_unidad} → $${d.precio}`);
        if (antes.costo !== d.costo) cambios.push(`costo $${antes.costo} → $${d.costo}`);
        if (antes.nombre !== d.nombre) cambios.push(`nombre "${antes.nombre}" → "${d.nombre}"`);
        registrar(req, 'producto_modificado', `${d.codigo} · ${d.nombre}${cambios.length ? `: ${cambios.join(', ')}` : ''}`, 'producto', id);
        res.json({ message: 'Producto actualizado exitosamente' });
    } catch (e) {
        if (esUnico(e)) throw new HttpError(409, 'Ya existe un producto con ese código');
        throw e;
    }
});

router.delete('/:id(\\d+)', admin, (req, res) => {
    const id = entero(req.params.id);
    const antes = db.get('SELECT codigo, nombre FROM productos WHERE id = ?', id);
    try {
        const r = db.run('DELETE FROM productos WHERE id = ?', id);
        if (!r.changes) throw new HttpError(404, 'Producto no encontrado');
        registrar(req, 'producto_eliminado', `${antes.codigo} · ${antes.nombre}`, 'producto', id);
    } catch (e) {
        if (esReferenciado(e)) throw new HttpError(409, 'No se puede eliminar: el producto tiene ventas o pedidos registrados');
        throw e;
    }
    res.json({ message: 'Producto eliminado exitosamente' });
});

// ---- Opciones de texto (ej.: CORRIENTE → "Goulash", "Crema"). No son productos. ----
router.get('/:padreId(\\d+)/hijos-items', (req, res) => {
    res.json(db.all('SELECT id, producto_padre_id, nombre, orden FROM producto_hijos_items WHERE producto_padre_id = ? ORDER BY orden, nombre, id', entero(req.params.padreId)));
});

router.post('/:padreId(\\d+)/hijos-items', admin, (req, res) => {
    const padre = entero(req.params.padreId, 'padreId');
    const nombre = texto(req.body.nombre, 'nombre', { max: 120, requerido: true });
    const orden = Number.isFinite(Number(req.body.orden)) ? Math.trunc(Number(req.body.orden)) : 0;
    if (!db.get('SELECT 1 AS x FROM productos WHERE id = ?', padre)) throw new HttpError(404, 'Producto padre no encontrado');
    const r = db.run('INSERT OR IGNORE INTO producto_hijos_items (producto_padre_id, nombre, orden) VALUES (?, ?, ?)', padre, nombre, orden);
    res.status(201).json({ id: r.changes ? r.lastInsertRowid : null, message: 'Item hijo agregado' });
});

router.delete('/:padreId(\\d+)/hijos-items/:itemId(\\d+)', admin, (req, res) => {
    const r = db.run('DELETE FROM producto_hijos_items WHERE id = ? AND producto_padre_id = ?', entero(req.params.itemId), entero(req.params.padreId));
    if (!r.changes) throw new HttpError(404, 'Item hijo no encontrado');
    res.json({ message: 'Item hijo eliminado' });
});

// Pone las mismas opciones en todos los productos de la categoría (ej.: las salsas en todos los panchos)
router.post('/:padreId(\\d+)/hijos-items/copiar', admin, (req, res) => {
    const id = entero(req.params.padreId);
    const p = db.get('SELECT categoria FROM productos WHERE id = ?', id);
    if (!p?.categoria) throw new HttpError(400, 'El producto no tiene categoría');
    const n = db.tx(() => {
        const otros = db.all(`SELECT id FROM productos WHERE categoria = ? AND id <> ? AND tipo = 'producto'`, p.categoria, id);
        otros.forEach((o) => db.run('INSERT OR IGNORE INTO producto_hijos_items (producto_padre_id, nombre, orden) SELECT ?, nombre, orden FROM producto_hijos_items WHERE producto_padre_id = ?', o.id, id));
        return otros.length;
    });
    res.json({ productos: n, categoria: p.categoria });
});

// ---- Importar / exportar por Excel (admin) ----
const NARANJA = 'FFF57C00';
const GRIS = 'FFF2F2F2';

router.get('/plantilla', admin, async (req, res) => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Productos');
    ws.mergeCells('A1:G1');
    ws.getCell('A1').value = 'PLANTILLA DE PRODUCTOS — completá desde la fila 4 hacia abajo';
    ws.getCell('A1').font = { bold: true, size: 13 };
    ws.mergeCells('A2:G2');
    ws.getCell('A2').value = 'Obligatorios: código y nombre. Costo y margen (%) son opcionales: si completás costo y margen y dejás el precio vacío, el precio se calcula solo (costo + margen). El precio puede quedar en 0. Categoría y descripción son opcionales (se usan en la carta digital). Si el código ya existe, se actualiza ese producto.';
    ws.getCell('A2').alignment = { wrapText: true, vertical: 'middle' };
    ws.getCell('A2').font = { italic: true, color: { argb: 'FF595959' } };
    ws.getRow(2).height = 32;

    const encabezado = ws.getRow(3);
    encabezado.values = ['codigo', 'nombre', 'costo', 'margen', 'precio_unidad', 'categoria', 'descripcion'];
    encabezado.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    encabezado.alignment = { horizontal: 'center' };
    encabezado.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NARANJA } }; });

    [['P001', 'Pancho Clásico', 1400, null, 3500, 'Comidas', 'Pan de viena, salchicha y salsas a elección'], ['P002', 'Hamburguesa Doble', 3000, 160, null, 'Comidas', 'Doble carne, cheddar, lechuga y tomate'], ['P003', 'Gaseosa Lata', 700, null, 1800, 'Bebidas', '']].forEach((f) => {
        const r = ws.addRow(f);
        r.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GRIS } }; });
    });
    ws.columns = [{ width: 18 }, { width: 34 }, { width: 14 }, { width: 12 }, { width: 18 }, { width: 20 }, { width: 46 }];
    ws.getColumn(3).numFmt = '#,##0.00';
    ws.getColumn(5).numFmt = '#,##0.00';
    ws.views = [{ state: 'frozen', ySplit: 3 }];

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="plantilla_productos.xlsx"');
    await wb.xlsx.write(res);
    res.end();
});

router.post('/importar', admin, subirExcel, async (req, res) => {
    if (!req.file) throw new HttpError(400, 'Archivo requerido');
    const wb = new ExcelJS.Workbook();
    try { await wb.xlsx.load(req.file.buffer); } catch (_) { throw new HttpError(400, 'El archivo no es un Excel (.xlsx) válido'); }
    const ws = wb.getWorksheet('Productos') || wb.worksheets[0];
    if (!ws) throw new HttpError(400, 'Hoja "Productos" no encontrada');

    // La fila de encabezados se busca por contenido (celda A = "codigo")
    let filaEncabezado = 0;
    const col = {};
    ws.eachRow((row, i) => {
        if (filaEncabezado || String(row.getCell(1).value ?? '').trim().toLowerCase() !== 'codigo') return;
        filaEncabezado = i;
        row.eachCell((c, n) => { const k = String(c.value ?? '').trim().toLowerCase(); if (k) col[k] = n; });
    });
    if (!filaEncabezado || !col.codigo || !col.nombre) throw new HttpError(400, 'No se encontró la fila de encabezados (codigo, nombre)');
    const colPrecio = col.precio_unidad || col.precio;

    const filas = [];
    ws.eachRow((row, i) => {
        if (i <= filaEncabezado) return;
        const codigo = String(row.getCell(col.codigo).value ?? '').trim();
        const nombre = String(row.getCell(col.nombre).value ?? '').trim();
        if (!codigo || !nombre) return;
        let precio = colPrecio ? Number(row.getCell(colPrecio).value || 0) : 0;
        const colMargen = col.margen || col.margen_pct;
        const celdaNum = (c) => { const v = c ? row.getCell(c).value : null; return v === null || v === undefined || v === '' ? null : Number(v); };
        const costo = celdaNum(col.costo), margen = celdaNum(colMargen);
        if (costo !== null && (!Number.isFinite(costo) || costo < 0)) throw new HttpError(400, `Fila ${i}: el costo debe ser un número ≥ 0`);
        if (margen !== null && (!Number.isFinite(margen) || margen < -100)) throw new HttpError(400, `Fila ${i}: el margen debe ser un número (porcentaje)`);
        if (!precio && costo > 0 && margen !== null) precio = precioConMargen(costo, margen);   // precio vacío: se calcula con el margen
        if (codigo.length > 50 || nombre.length > 100 || !Number.isFinite(precio) || precio < 0) {
            throw new HttpError(400, `Fila ${i}: datos inválidos (código ≤ 50, nombre ≤ 100 y precio numérico ≥ 0)`);
        }
        const extra = (c) => (c ? String(row.getCell(c).value ?? '').trim() : '');
        const categoria = extra(col.categoria), descripcion = extra(col.descripcion);
        if (categoria.length > 60 || descripcion.length > 200) throw new HttpError(400, `Fila ${i}: categoría (≤ 60) o descripción (≤ 200) demasiado larga`);
        filas.push([codigo, nombre, precio, costo, categoria || null, descripcion || null]);
    });
    if (!filas.length) throw new HttpError(400, 'No hay registros válidos');
    if (filas.length > MAX_FILAS_IMPORTACION) throw new HttpError(400, `Máximo ${MAX_FILAS_IMPORTACION} productos por archivo`);

    db.tx(() => {
        for (const f of filas) {
            // costo/categoría/descripción vacíos en el Excel no pisan lo ya cargado
            db.run(`INSERT INTO productos (codigo, nombre, precio_unidad, costo, categoria, descripcion) VALUES (?, ?, ?, COALESCE(?, 0), ?, ?)
                    ON CONFLICT(codigo) DO UPDATE SET nombre = excluded.nombre, precio_unidad = excluded.precio_unidad,
                        costo = COALESCE(?, costo),
                        categoria = COALESCE(excluded.categoria, categoria), descripcion = COALESCE(excluded.descripcion, descripcion), updated_at = ahora()`, ...f, f[3]);
        }
    });
    registrar(req, 'productos_importados', `${filas.length} productos desde Excel`);
    res.json({ inserted: filas.length });
});

module.exports = router;
