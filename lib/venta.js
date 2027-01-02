'use strict';
// Productos de una venta o de un pedido: los precios salen SIEMPRE de la base, nunca del navegador.
const db = require('../db');
const config = require('./config');
const { HttpError, entero, numeroPositivo, texto, redondear } = require('./http');

// "cobrado" = venta hecha sin internet: vale el precio que se le cobró al cliente, aunque después haya cambiado.
function prepararItems(lista, { cobrado = false } = {}) {
    const pedidos = Array.isArray(lista) ? lista.slice(0, 100) : [];
    if (!pedidos.length) throw new HttpError(400, 'Se requiere al menos un producto');
    // Lo agotado a mano no se vende. Una venta hecha sin internet que recién sube ya se cobró: esa entra igual.
    if (!cobrado) require('./agotados').controlar(pedidos.map((it) => it?.producto_id).filter((x) => Number.isInteger(Number(x))));
    const items = pedidos.map((it) => {
        const productoId = entero(it?.producto_id, 'producto_id');
        const cantidad = numeroPositivo(it?.cantidad, 'La cantidad', 1000);
        const prod = db.get(`SELECT precio_unidad FROM productos WHERE id = ? AND tipo = 'producto'`, productoId);
        if (!prod) throw new HttpError(404, `Producto ${productoId} no encontrado`);
        const dicho = Number(it?.precio);
        const precio = cobrado && it?.precio != null && Number.isFinite(dicho) && dicho >= 0 && dicho <= 1e9 ? redondear(dicho) : prod.precio_unidad;
        return { producto_id: productoId, cantidad, unidad_medida: 'UND', precio_unitario: precio, precio_lista: prod.precio_unidad,
            subtotal: redondear(cantidad * precio), nota: texto(it?.nota, 'La nota', { max: 300 }) };
    });
    return { items, subtotal: redondear(items.reduce((a, it) => a + it.subtotal, 0)) };
}

// Guarda los productos del pedido y los manda a cocina
// Sin pantalla de cocina (Forma de trabajo → "Solo la comanda impresa"): lo que sale con la comanda ya queda terminado.
function enviarACocina(pedidoId, items, { fecha = db.ahoraLocal(), estado = 'enviado' } = {}) {
    if (estado === 'enviado' && config.get().sin_cocina) estado = 'servido';
    for (const it of items) {
        db.run(`INSERT INTO pedido_items (pedido_id, producto_id, cantidad, precio_unitario, subtotal, estado, nota, enviado_at, listo_at, servido_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            pedidoId, it.producto_id, it.cantidad, it.precio_unitario, it.subtotal, estado, it.nota, fecha, estado === 'enviado' ? null : fecha, estado === 'servido' ? fecha : null);
    }
}

module.exports = { prepararItems, enviarACocina };
