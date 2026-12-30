'use strict';
// Pedidos tomados por teléfono o WhatsApp, para enviar o para retirar.
// Se guardan en la misma tabla que el resto de los pedidos; los distingue la columna "canal".
const db = require('../db');
const { crearFactura } = require('./facturacion');
const { HttpError, redondear } = require('./http');

const CANALES = { telefono: 'Teléfono', whatsapp: 'WhatsApp', mostrador: 'En persona' };
const pad = (n) => String(n).padStart(3, '0');

const SQL = `
    SELECT p.id, p.numero_dia, p.numero_local, p.canal, p.entrega, p.contacto, p.contacto_tel, p.direccion, p.referencia, p.hora_prometida, p.notas,
           p.costo_envio, p.paga_con, p.medio_previsto, p.salio_at, p.entregado_at, p.estado, p.created_at, p.mesero_nombre,
           f.id AS factura_id, f.total AS factura_total, f.forma_pago,
           (SELECT COALESCE(SUM(i.subtotal), 0) FROM pedido_items i WHERE i.pedido_id = p.id AND i.estado <> 'rechazado') AS subtotal,
           (SELECT COUNT(*) FROM pedido_items i WHERE i.pedido_id = p.id AND i.estado IN ('enviado','preparando')) AS en_cocina,
           (SELECT COUNT(*) FROM pedido_items i WHERE i.pedido_id = p.id AND i.estado = 'listo') AS listos
    FROM pedidos p LEFT JOIN ventas_validas f ON f.pedido_id = p.id
    WHERE p.canal IS NOT NULL`;

// cocina → listo → camino (solo envíos) → entregado · cancelado
function etapaDe(p) {
    if (p.estado === 'cancelado' || p.estado === 'rechazado') return 'cancelado';
    if (p.entregado_at) return 'entregado';
    if (p.en_cocina) return 'cocina';
    if (p.entrega === 'envio') return p.salio_at ? 'camino' : 'listo';
    return 'listo';
}

const armar = (p) => {
    const pagado = !!p.factura_id;
    return { ...p, numero: p.numero_local || `#${pad(p.numero_dia ?? p.id)}`, etapa: etapaDe(p), pagado, canal_nombre: CANALES[p.canal] || p.canal,
        total: pagado ? p.factura_total : redondear(p.subtotal + (p.costo_envio || 0)),
        creado_ms: new Date(p.created_at.replace(' ', 'T')).getTime() };
};

// Tablero: todo lo que sigue en curso (aunque sea de ayer) y lo terminado hoy (día del local: desde las 6 de la mañana)
function tablero() {
    const hoy = `${db.jornada(db.ahoraLocal())} ${String(db.HORA_CORTE).padStart(2, '0')}:00:00`;
    // Los que se están armando desde Mesas y todavía no se pidieron a la cocina no aparecen acá hasta que se toque "Pedir"
    const filas = db.all(`${SQL} AND EXISTS (SELECT 1 FROM pedido_items i WHERE i.pedido_id = p.id AND i.estado <> 'pendiente') AND (p.created_at >= ? OR (p.entregado_at IS NULL AND p.estado NOT IN ('cancelado','rechazado')) OR p.entregado_at >= ?) ORDER BY p.id`, hoy, hoy).map(armar);
    if (!filas.length) return [];
    const items = new Map();
    db.all(`SELECT i.pedido_id, i.cantidad, i.nota, i.estado, pr.nombre FROM pedido_items i JOIN productos pr ON pr.id = i.producto_id
            WHERE i.pedido_id IN (${db.marcas(filas)}) ORDER BY i.id`, ...filas.map((f) => f.id))
        .forEach((i) => { if (!items.has(i.pedido_id)) items.set(i.pedido_id, []); items.get(i.pedido_id).push(i); });
    return filas.map((f) => ({ ...f, items: items.get(f.id) || [] }));
}

function uno(id) {
    const p = db.get(`${SQL} AND p.id = ?`, id);
    if (!p) throw new HttpError(404, 'Pedido no encontrado');
    return armar(p);
}

// Cobra un pedido ya cargado. Llamar dentro de db.tx().
// La comida ya se hizo: acá no se frena por falta de stock (eso se controla al tomar el pedido).
function cobrar(p, { formaPago, pagos, rol, usuario }) {   // pagos: [{ metodo, monto }] para pago mixto
    if (p.pagado) throw new HttpError(409, 'Este pedido ya está cobrado');
    if (p.etapa === 'cancelado') throw new HttpError(409, 'El pedido está cancelado');
    const items = db.all(`SELECT producto_id, cantidad, unidad_medida, precio_unitario, subtotal FROM pedido_items WHERE pedido_id = ? AND estado <> 'rechazado'`, p.id);
    if (!items.length) throw new HttpError(400, 'El pedido no tiene productos para cobrar');
    const clienteId = db.get('SELECT cliente_id FROM pedidos WHERE id = ?', p.id).cliente_id;
    const venta = crearFactura({ pedidoId: p.id, clienteId, items, subtotal: redondear(items.reduce((a, i) => a + i.subtotal, 0)), envio: p.costo_envio,
        formaPago, pagos, rol, creadoPor: usuario, controlarStock: false });
    db.run(`UPDATE pedidos SET estado = 'cerrado', total = ? WHERE id = ?`, venta.total, p.id);
    return venta;
}

// Desde Cocina no se puede dar por entregado algo que falta cobrar, ni un envío: eso se hace en Pedidos.
function controlarEntregaDesdeCocina(id) {
    const p = db.get('SELECT canal, entrega, estado FROM pedidos WHERE id = ?', id);
    if (!p?.canal) return;
    if (p.entrega === 'envio') throw new HttpError(409, 'Es un envío: marcá la salida desde Pedidos');
    if (p.estado === 'abierto') throw new HttpError(409, 'Falta cobrarlo: entregalo desde Pedidos');
    db.run('UPDATE pedidos SET entregado_at = ahora() WHERE id = ?', id);
}

const porCobrar = () => db.get(`SELECT COUNT(*) AS n FROM pedidos WHERE canal IS NOT NULL AND estado = 'abierto'`).n;

module.exports = { CANALES, tablero, uno, cobrar, controlarEntregaDesdeCocina, porCobrar };
