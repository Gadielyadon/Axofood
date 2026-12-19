'use strict';
// Stock de insumos (pan, salchichas…) y de productos con "controlar stock" (bebidas). Cada venta descuenta lo que gasta.
// Las funciones que escriben deben llamarse dentro de db.tx().
const db = require('../db');
const config = require('./config');
const { HttpError } = require('./http');

const cant = (n) => Math.round(n * 1000) / 1000;
const fmt = (n) => Number(n).toLocaleString('es-AR', { maximumFractionDigits: 3 });

function anotar(productoId, tipo, cantidad, stockResultante, { motivo = null, usuario = null, facturaId = null } = {}) {
    db.run('INSERT INTO stock_movimientos (producto_id, tipo, cantidad, stock_resultante, motivo, usuario, factura_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
        productoId, tipo, cantidad, stockResultante, motivo, usuario, facturaId);
}

// Cuánto gasta una lista de productos vendidos: el producto mismo (si se controla) y los insumos de su receta.
function consumo(items) {
    const vendidos = new Map();
    for (const it of items) vendidos.set(it.producto_id, (vendidos.get(it.producto_id) || 0) + Number(it.cantidad));
    const gasto = new Map();
    if (!vendidos.size) return gasto;
    const ids = [...vendidos.keys()];
    const sumar = (f, n) => { const g = gasto.get(f.id) || { id: f.id, nombre: f.nombre, stock: f.stock, gasta: 0 }; g.gasta = cant(g.gasta + n); gasto.set(f.id, g); };
    db.all(`SELECT id, nombre, stock FROM productos WHERE controla_stock = 1 AND id IN (${db.marcas(ids)})`, ...ids).forEach((f) => sumar(f, vendidos.get(f.id)));
    db.all(`SELECT r.producto_id, r.cantidad, i.id, i.nombre, i.stock FROM producto_receta r JOIN productos i ON i.id = r.insumo_id WHERE r.producto_id IN (${db.marcas(ids)})`, ...ids)
        .forEach((f) => sumar(f, vendidos.get(f.producto_id) * f.cantidad));
    return gasto;
}

// Si Configuración lo indica, no deja vender más de lo que hay
function controlar(items, gasto = consumo(items)) {
    if (!config.get().stock_bloquear) return;
    const faltan = [...gasto.values()].filter((g) => g.stock < g.gasta - 1e-9);
    if (faltan.length) throw new HttpError(409, `No alcanza el stock de: ${faltan.map((g) => `${g.nombre} (quedan ${fmt(g.stock)})`).join(', ')}`);
}

// Descuenta del stock lo que se vendió
function descontar(items, { facturaId, usuario, controlarStock = true }) {
    const gasto = consumo(items);
    if (controlarStock) controlar(items, gasto);
    for (const g of gasto.values()) {
        const nuevo = cant(g.stock - g.gasta);
        db.run('UPDATE productos SET stock = ? WHERE id = ?', nuevo, g.id);
        anotar(g.id, 'venta', -g.gasta, nuevo, { usuario, facturaId });
    }
}

// Cuántas unidades se pueden vender de cada producto controlado: { id: { quedan, poco } }
function disponibles() {
    const out = {};
    const anotarMenor = (id, n, poco) => { const a = out[id]; out[id] = { quedan: a ? Math.min(a.quedan, n) : n, poco: !!(a?.poco || poco) }; };
    db.all(`SELECT id, stock, stock_minimo FROM productos WHERE controla_stock = 1 AND tipo = 'producto'`).forEach((p) => anotarMenor(p.id, Math.floor(p.stock + 1e-9), p.stock <= p.stock_minimo));
    db.all('SELECT r.producto_id, r.cantidad, i.stock, i.stock_minimo FROM producto_receta r JOIN productos i ON i.id = r.insumo_id')
        .forEach((r) => anotarMenor(r.producto_id, Math.floor(r.stock / r.cantidad + 1e-9), r.stock <= r.stock_minimo));
    return out;
}

// Al anular una venta vuelve al stock lo que se había descontado
function reponer(facturaId, usuario) {
    const filas = db.all(`SELECT producto_id, SUM(cantidad) AS total FROM stock_movimientos WHERE factura_id = ? AND tipo = 'venta' GROUP BY producto_id`, facturaId);
    for (const f of filas) {
        const actual = db.get('SELECT stock FROM productos WHERE id = ?', f.producto_id);
        if (!actual) continue;
        const nuevo = cant(actual.stock - f.total);   // f.total es negativo
        db.run('UPDATE productos SET stock = ? WHERE id = ?', nuevo, f.producto_id);
        anotar(f.producto_id, 'anulacion', -f.total, nuevo, { usuario, facturaId, motivo: 'Venta anulada' });
    }
}

// ingreso: suma · merma: resta · ajuste: deja el stock exactamente en "cantidad" (conteo físico)
function mover(productoId, tipo, cantidad, { motivo, usuario }) {
    const p = db.get('SELECT stock FROM productos WHERE id = ?', productoId);
    if (!p) throw new HttpError(404, 'Producto no encontrado');
    const c = Number(cantidad);
    if (!Number.isFinite(c) || c < 0 || c > 1e9 || (tipo !== 'ajuste' && c === 0)) throw new HttpError(400, 'La cantidad es inválida');
    let nuevo;
    if (tipo === 'ingreso') nuevo = p.stock + c;
    else if (tipo === 'merma') nuevo = p.stock - c;
    else if (tipo === 'ajuste') nuevo = c;
    else throw new HttpError(400, 'Tipo de movimiento inválido');
    nuevo = cant(nuevo);
    db.run('UPDATE productos SET stock = ? WHERE id = ?', nuevo, productoId);
    anotar(productoId, tipo, cant(nuevo - p.stock), nuevo, { motivo, usuario });
    return nuevo;
}

// Productos que llegaron o bajaron del mínimo
const bajos = (limite = 10) => db.all(
    `SELECT id, nombre, stock, stock_minimo FROM productos WHERE controla_stock = 1 AND stock <= stock_minimo
     ORDER BY (stock - stock_minimo), nombre LIMIT ?`, limite);

module.exports = { controlar, disponibles, descontar, reponer, mover, bajos };
