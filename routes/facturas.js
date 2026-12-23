'use strict';
const db = require('../db');
const config = require('../lib/config');
const tickets = require('../lib/tickets');
const { Router, HttpError, entero } = require('../lib/http');

// Consulta e impresión de facturas ya emitidas. Se monta en /api/facturas (meseros y administradores).
// Las facturas se crean únicamente desde mesas (facturar pedido) o venta rápida.
const router = Router();

// "Volver" solo a rutas internas (evita redirecciones a sitios externos)
const volverA = (v) => (/^\/(?!\/)[\w\-./?=&%]*$/.test(String(v || '')) ? String(v) : '/');

function cargarFactura(id) {
    const factura = db.get(
        `SELECT f.*, c.nombre AS cliente_nombre, c.direccion, c.telefono,
                p.numero_dia, p.numero_local, p.servicio, p.nombre AS pedido_nombre, p.mesero_nombre, p.canal, p.entrega, p.contacto, p.contacto_tel, p.direccion AS entrega_direccion, p.referencia, p.hora_prometida, p.medio_previsto, p.paga_con, m.numero AS mesa_numero, m.sistema AS mesa_sistema
         FROM facturas f JOIN clientes c ON c.id = f.cliente_id
         LEFT JOIN pedidos p ON p.id = f.pedido_id LEFT JOIN mesas m ON m.id = p.mesa_id
         WHERE f.id = ?`, id);
    if (!factura) throw new HttpError(404, 'Factura no encontrada');
    const detalles = db.all(
        `SELECT d.*, p.nombre AS producto_nombre FROM detalle_factura d
         JOIN productos p ON p.id = d.producto_id WHERE d.factura_id = ? ORDER BY d.id`, id);
    const pagos = db.all('SELECT metodo, monto, referencia FROM factura_pagos WHERE factura_id = ? ORDER BY id', id);
    // Mismo número y tipo de pedido que en el ticket original (si la factura viene de un pedido)
    const pedido = factura.pedido_id
        ? { id: factura.pedido_id, numero_dia: factura.numero_dia, numero_local: factura.numero_local, servicio: factura.servicio, mesero_nombre: factura.mesero_nombre, mesa_numero: factura.mesa_numero, mesa_sistema: factura.mesa_sistema,
            canal: factura.canal, entrega: factura.entrega, contacto: factura.contacto, contacto_tel: factura.contacto_tel, direccion: factura.entrega_direccion, referencia: factura.referencia, hora_prometida: factura.hora_prometida, medio_previsto: factura.medio_previsto, paga_con: factura.paga_con, nombre: factura.pedido_nombre }
        : null;
    return { factura, detalles, pagos, pedido };
}

// Le dice a la pantalla de cobro si hay que ofrecer el ticket del cliente
router.get('/config/impresion', (req, res) => res.json({ ticket_cliente: !!config.get().ticket_cliente }));

router.get('/:id(\\d+)/imprimir', (req, res) => {
    const { factura, detalles, pagos, pedido } = cargarFactura(entero(req.params.id));
    const c = config.get();
    res.render('factura', {
        factura, detalles, pagos, entrega: tickets.entregaDe(pedido, factura),
        numeroTexto: pedido ? tickets.formatoNumero(pedido) : null,
        tipoTexto: pedido ? tickets.tipoPedido(pedido) : null,
        atendio: pedido?.mesero_nombre || factura.creado_por || null,
        mostrador: c.modo_trabajo === 'mostrador',
        nombre: pedido?.nombre || null, esMesa: !!pedido && !pedido.mesa_sistema && !pedido.canal,
        config: { ...c, logo_src: config.dataUrl('logo'), qr_src: config.dataUrl('qr') },
        return_to: volverA(req.query.return_to),
        auto_print: req.query.auto_print === '1',
        embed: req.query.embed === '1',   // dentro de un modal: sin botón "Volver"
    });
});

router.get('/:id(\\d+)/detalles', (req, res) => {
    const { factura, detalles, pagos } = cargarFactura(entero(req.params.id));
    res.json({
        factura: { id: factura.id, fecha: factura.fecha, total: factura.total, forma_pago: factura.forma_pago },
        cliente: { nombre: factura.cliente_nombre || '', direccion: factura.direccion || '', telefono: factura.telefono || '' },
        pagos: pagos.map((p) => ({ metodo: p.metodo, monto: p.monto, referencia: p.referencia || '' })),
        productos: detalles.map((d) => ({ nombre: d.producto_nombre, cantidad: d.cantidad, unidad: d.unidad_medida || '', precio: d.precio_unitario, subtotal: d.subtotal })),
    });
});

module.exports = router;
