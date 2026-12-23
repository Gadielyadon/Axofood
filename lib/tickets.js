'use strict';
// Los dos tickets de cada pedido:
//   · Ticket del CLIENTE: comprobante con número de pedido, detalle, total y forma de pago.
//   · Ticket de COCINA: qué preparar, con el número o la mesa bien grande y las observaciones resaltadas.
// Ambos son opcionales (Configuración → Tickets). Este módulo arma los datos que usan las pantallas de impresión.
const db = require('../db');
const config = require('./config');
const medios = require('./medios');

// ---------------------------------------------------------------- Datos
// Si se cobró sin internet, vale el número que salió impreso (A12)
const formatoNumero = (p) => p.numero_local || `#${String(p.numero_dia ?? p.id).padStart(3, '0')}`;
// Un pedido de mostrador (sin mesa) puede ser para llevar o para comer en el local; los viejos sin dato cuentan como para llevar
const servicioDe = (p) => (p.servicio === 'local' ? 'local' : 'llevar');
// Las mesas se llaman como quiera el dueño: "5" se muestra "Mesa 5"; "Terraza 2" o "Barra", tal cual
const nombreMesa = (numero) => (/^\d+[a-zA-Z]?$/.test(String(numero ?? '').trim()) ? `Mesa ${String(numero).trim()}` : String(numero ?? '').trim());
const tipoPedido = (p) => (p.canal ? (p.entrega === 'envio' ? 'Envío' : 'Retira') : p.mesa_sistema ? (servicioDe(p) === 'local' ? 'En el local' : 'Para llevar') : nombreMesa(p.mesa_numero));

// Pedido + ítems vigentes + factura (si ya se cobró)
function cargarPedido(pedidoId) {
    const pedido = db.get(
        `SELECT p.id, p.numero_dia, p.numero_local, p.servicio, p.mesero_nombre, p.created_at, p.canal, p.entrega, p.contacto, p.contacto_tel, p.direccion, p.referencia, p.hora_prometida, p.costo_envio, p.medio_previsto, p.paga_con, p.nombre, m.numero AS mesa_numero, m.sistema AS mesa_sistema
         FROM pedidos p JOIN mesas m ON m.id = p.mesa_id WHERE p.id = ?`, pedidoId);
    if (!pedido) return null;
    const items = db.all(
        `SELECT i.id, i.cantidad, i.nota, i.precio_unitario, i.subtotal, pr.nombre AS producto_nombre
         FROM pedido_items i JOIN productos pr ON pr.id = i.producto_id
         WHERE i.pedido_id = ? AND i.estado <> 'rechazado' ORDER BY i.id`, pedidoId);
    const factura = db.get(
        `SELECT f.id, f.fecha, f.total, f.forma_pago, f.descuento, f.envio, c.nombre AS cliente_nombre
         FROM facturas f JOIN clientes c ON c.id = f.cliente_id WHERE f.pedido_id = ?`, pedidoId) || null;
    const pagos = factura ? db.all('SELECT metodo, monto, referencia FROM factura_pagos WHERE factura_id = ? ORDER BY id', factura.id) : [];
    return { pedido, items, factura, pagos };
}

// Datos de entrega para los tickets de los pedidos por teléfono / WhatsApp (null en el resto de las ventas)
function entregaDe(p, factura) {
    if (!p?.canal) return null;
    const total = factura ? factura.total : null;
    return { envio: p.entrega === 'envio', contacto: p.contacto, telefono: p.contacto_tel, direccion: p.direccion, referencia: p.referencia, hora: p.hora_prometida,
        pagado: !!factura, medio: medios.etiquetas()[p.medio_previsto] || null, paga_con: factura ? null : p.paga_con, total };
}
// Ticket de un pedido que todavía no se cobró
const sinCobrar = ({ pedido, items }) => ({ id: null, fecha: pedido.created_at, envio: pedido.costo_envio || 0, descuento: 0, cliente_nombre: null,
    total: Math.round((items.reduce((a, i) => a + i.subtotal, 0) + (pedido.costo_envio || 0)) * 100) / 100 });

// Qué tickets están activos en Configuración. La pantalla que cobra los ofrece y los imprime desde el navegador.
function activos() {
    const c = config.get();
    return { cliente: !!c.ticket_cliente, cocina: !!c.ticket_cocina };
}

module.exports = { cargarPedido, formatoNumero, tipoPedido, nombreMesa, entregaDe, sinCobrar, activos };
