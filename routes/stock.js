'use strict';
// Stock (solo administrador): insumos (pan, salchichas…), productos que se controlan por unidad (bebidas) y qué gasta cada producto.
const crypto = require('crypto');
const db = require('../db');
const config = require('../lib/config');
const stock = require('../lib/stock');
const { registrar } = require('../lib/registro');
const { Router, HttpError, entero, texto, flag, esReferenciado } = require('../lib/http');

const router = Router();
const cantidad = (v, nombre) => {
    const n = Number(v === '' || v == null ? 0 : v);
    if (!Number.isFinite(n) || n < 0 || n > 1e9) throw new HttpError(400, `${nombre} es inválido`);
    return Math.round(n * 1000) / 1000;
};
const buscar = (id) => {
    const p = db.get('SELECT id, nombre, tipo, controla_stock, stock, stock_minimo FROM productos WHERE id = ?', id);
    if (!p) throw new HttpError(404, 'No encontrado');
    return p;
};

router.get('/', (req, res) => res.render('stock', { bloquear: !!config.get().stock_bloquear }));

router.get('/datos', (req, res) => {
    const recetas = {};
    db.all(`SELECT r.producto_id, r.insumo_id, r.cantidad, i.nombre FROM producto_receta r JOIN productos i ON i.id = r.insumo_id ORDER BY i.nombre`)
        .forEach((r) => { (recetas[r.producto_id] ||= []).push({ insumo_id: r.insumo_id, nombre: r.nombre, cantidad: r.cantidad }); });
    res.json({
        controlados: db.all('SELECT id, nombre, tipo, stock, stock_minimo FROM productos WHERE controla_stock = 1 ORDER BY (stock <= stock_minimo) DESC, tipo, nombre COLLATE NOCASE'),
        productos: db.all(`SELECT id, nombre, categoria, controla_stock FROM productos WHERE tipo = 'producto' ORDER BY categoria IS NULL, categoria COLLATE NOCASE, nombre COLLATE NOCASE`)
            .map((p) => ({ ...p, receta: recetas[p.id] || [] })),
    });
});

router.post('/insumos', (req, res) => {
    const nombre = texto(req.body.nombre, 'El nombre', { max: 100, requerido: true });
    const inicial = cantidad(req.body.stock, 'La cantidad');
    const minimo = cantidad(req.body.stock_minimo, 'El mínimo');
    if (db.get(`SELECT 1 AS x FROM productos WHERE tipo = 'insumo' AND nombre = ? COLLATE NOCASE`, nombre)) throw new HttpError(409, 'Ya existe un insumo con ese nombre');
    const id = db.tx(() => {
        const n = db.run(`INSERT INTO productos (codigo, nombre, precio_unidad, en_carta, tipo, controla_stock, stock_minimo) VALUES (?, ?, 0, 0, 'insumo', 1, ?)`,
            `INS-${crypto.randomBytes(5).toString('hex')}`, nombre, minimo).lastInsertRowid;
        if (inicial > 0) stock.mover(n, 'ingreso', inicial, { motivo: 'Cantidad inicial', usuario: req.session.user.nombre || req.session.user.usuario });
        registrar(req, 'stock_configurado', `Insumo nuevo: ${nombre} (${inicial})`, 'producto', n);
        return n;
    });
    res.status(201).json({ id });
});

// Nombre (solo insumos), mínimo y si se controla (solo productos)
router.put('/:id(\\d+)', (req, res) => {
    const p = buscar(entero(req.params.id));
    const nombre = p.tipo === 'insumo' && req.body.nombre !== undefined ? texto(req.body.nombre, 'El nombre', { max: 100, requerido: true }) : p.nombre;
    const minimo = req.body.stock_minimo !== undefined ? cantidad(req.body.stock_minimo, 'El mínimo') : p.stock_minimo;
    const controla = p.tipo === 'insumo' ? 1 : flag(req.body.controla_stock, p.controla_stock);
    db.run('UPDATE productos SET nombre = ?, stock_minimo = ?, controla_stock = ? WHERE id = ?', nombre, minimo, controla, p.id);
    if (controla && p.tipo === 'producto') db.run('DELETE FROM producto_receta WHERE producto_id = ?', p.id);   // una sola forma: si cuenta unidades, no usa insumos
    if (controla !== p.controla_stock) registrar(req, 'stock_configurado', `${nombre}: ${controla ? 'cuenta unidades' : 'no cuenta unidades'}`, 'producto', p.id);
    res.json({ ok: true });
});

router.delete('/:id(\\d+)', (req, res) => {
    const p = buscar(entero(req.params.id));
    if (p.tipo !== 'insumo') throw new HttpError(400, 'Los productos se eliminan desde Productos');
    const usan = db.all('SELECT p.nombre FROM producto_receta r JOIN productos p ON p.id = r.producto_id WHERE r.insumo_id = ?', p.id).map((x) => x.nombre);
    if (usan.length) throw new HttpError(409, `Lo usan: ${usan.join(', ')}. Sacalo de ahí primero.`);
    try { db.run('DELETE FROM productos WHERE id = ?', p.id); } catch (e) { if (esReferenciado(e)) throw new HttpError(409, 'No se puede eliminar: tiene ventas registradas'); throw e; }
    registrar(req, 'stock_configurado', `Insumo eliminado: ${p.nombre}`);
    res.json({ ok: true });
});

const ACCION = { ingreso: 'Entraron', merma: 'Se perdieron', ajuste: 'Se contaron' };
router.post('/:id(\\d+)/mover', (req, res) => {
    const p = buscar(entero(req.params.id));
    const tipo = String(req.body.tipo || '');
    if (!ACCION[tipo]) throw new HttpError(400, 'Tipo de movimiento inválido');
    const motivo = texto(req.body.motivo, 'El motivo', { max: 120 });
    const usuario = req.session.user.nombre || req.session.user.usuario;
    const nuevo = db.tx(() => {
        const n = stock.mover(p.id, tipo, req.body.cantidad, { motivo, usuario });
        registrar(req, `stock_${tipo}`, `${p.nombre}: ${ACCION[tipo].toLowerCase()} ${Number(req.body.cantidad)} (había ${p.stock}, quedan ${n})${motivo ? `. ${motivo}` : ''}`, 'producto', p.id);
        return n;
    });
    res.json({ stock: nuevo });
});

router.get('/:id(\\d+)/movimientos', (req, res) => {
    res.json(db.all('SELECT fecha, tipo, cantidad, stock_resultante, motivo, usuario, factura_id FROM stock_movimientos WHERE producto_id = ? ORDER BY id DESC LIMIT 60', entero(req.params.id)));
});

// Qué insumos gasta cada unidad vendida. Se puede aplicar lo mismo a varios productos.
router.put('/receta', (req, res) => {
    const productos = [...new Set((Array.isArray(req.body.productos) ? req.body.productos : []).map((x) => entero(x, 'producto')))];
    if (!productos.length) throw new HttpError(400, 'Elegí al menos un producto');
    const lineas = (Array.isArray(req.body.lineas) ? req.body.lineas : []).slice(0, 30).map((l) => ({ id: entero(l.insumo_id, 'insumo'), n: cantidad(l.cantidad, 'La cantidad') })).filter((l) => l.n > 0);
    if (new Set(lineas.map((l) => l.id)).size !== lineas.length) throw new HttpError(400, 'Hay un insumo repetido');
    db.tx(() => {
        for (const l of lineas) if (buscar(l.id).tipo !== 'insumo') throw new HttpError(400, 'Solo se pueden usar insumos');
        for (const id of productos) {
            const p = buscar(id);
            if (p.tipo !== 'producto') throw new HttpError(400, 'Producto inválido');
            db.run('DELETE FROM producto_receta WHERE producto_id = ?', id);
            lineas.forEach((l) => db.run('INSERT INTO producto_receta (producto_id, insumo_id, cantidad) VALUES (?, ?, ?)', id, l.id, l.n));
            if (lineas.length) db.run('UPDATE productos SET controla_stock = 0 WHERE id = ?', id);   // una sola forma: con insumos no se cuentan unidades
        }
        registrar(req, 'stock_configurado', `Insumos de ${productos.length === 1 ? buscar(productos[0]).nombre : `${productos.length} productos`}`);
    });
    res.json({ ok: true });
});

module.exports = router;
