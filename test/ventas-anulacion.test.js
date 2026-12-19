'use strict';
// Historial de ventas y anulación: quién ve qué, y que una venta anulada no cuente en ningún total.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { arrancar, producto, vender } = require('../test-support/app');

let t; let pizza; let gaseosa;
test.before(async () => {
    t = await arrancar();
    pizza = await producto(t.admin, 'P1', 'Pizza', 5000);
    gaseosa = await producto(t.admin, 'P2', 'Gaseosa', 1500);
});
test.after(() => t.cerrar());

const hoy = () => t.db.ahoraLocal().slice(0, 10);
let venta1; let venta2;

test('historial: el administrador ve todo con filtros; el cajero solo lo de hoy; el mesero nada', async () => {
    venta1 = (await vender(t.cajero, [{ producto_id: pizza, cantidad: 2 }, { producto_id: gaseosa, cantidad: 1 }])).data;
    venta2 = (await vender(t.admin, [{ producto_id: gaseosa, cantidad: 2 }], { forma_pago: 'tarjeta' })).data;
    // Una venta vieja (otro día)
    t.db.run("INSERT INTO facturas (cliente_id, fecha, total, forma_pago, creado_por) VALUES (?, '2000-01-01 10:00:00', 777, 'efectivo', 'Alguien')", t.db.consumidorFinalId);
    const vieja = t.db.get('SELECT id FROM facturas WHERE total = 777').id;

    assert.equal((await t.mesero.get('/ventas')).status, 403);
    assert.equal((await t.mesero.get('/ventas/datos')).status, 403);
    assert.match((await t.cajero.get('/ventas')).data, /Se muestran las ventas de hoy/);

    const d = (await t.admin.get(`/ventas/datos?desde=${hoy()}&hasta=${hoy()}`)).data;
    assert.equal(d.filas.length, 2);
    assert.equal(d.resumen.validas, 2);
    assert.equal(d.resumen.total_validas, 11500 + 3000);
    assert.ok(['Caja 1', 'Dueño'].every((n) => d.cajeros.includes(n)), 'la lista de "Atendió" trae a todos los que vendieron');
    assert.ok(d.filas[0].referencia.startsWith('#'), 'en mostrador se identifica con el número de turno');

    // El cajero, aunque pida otras fechas, ve solo hoy
    const c = (await t.cajero.get('/ventas/datos?desde=2000-01-01&hasta=2000-01-02')).data;
    assert.equal(c.desde, hoy());
    assert.equal(c.filas.length, 2);
    assert.equal((await t.cajero.get(`/ventas/${vieja}`)).status, 403, 'no ve ventas de otros días');
    assert.equal((await t.admin.get(`/ventas/${vieja}`)).status, 200);

    // Filtros
    assert.equal((await t.admin.get(`/ventas/datos?desde=${hoy()}&hasta=${hoy()}&metodo=tarjeta`)).data.filas.length, 1);
    assert.equal((await t.admin.get(`/ventas/datos?desde=${hoy()}&hasta=${hoy()}&cajero=${encodeURIComponent('Caja 1')}`)).data.filas.length, 1);
    assert.equal((await t.admin.get(`/ventas/datos?desde=2000-01-01&hasta=2000-01-01`)).data.filas.length, 1);
});

test('detalle de una venta', async () => {
    const d = (await t.cajero.get(`/ventas/${venta1.factura_id}`)).data;
    assert.equal(d.factura.total, 11500);
    assert.equal(d.factura.creado_por, 'Caja 1');
    assert.deepEqual(d.detalles.map((i) => [i.nombre, i.cantidad, i.subtotal]), [['Pizza', 2, 10000], ['Gaseosa', 1, 1500]]);
    assert.equal(d.pagos[0].metodo, 'efectivo');
    assert.equal((await t.admin.get('/ventas/99999')).status, 404);
});

test('anular: solo el administrador y con motivo; sale de todos los reportes', async () => {
    const antes = (await t.admin.get('/dashboard/datos')).data;
    assert.equal(antes.hoy.facturas, 2);
    assert.equal(antes.hoy.total, 14500);

    assert.equal((await t.cajero.post(`/ventas/${venta1.factura_id}/anular`, { motivo: 'error' })).status, 403);
    assert.equal((await t.admin.post(`/ventas/${venta1.factura_id}/anular`, {})).status, 400, 'el motivo es obligatorio');
    assert.equal((await t.admin.post('/ventas/99999/anular', { motivo: 'x' })).status, 404);

    const r = await t.admin.post(`/ventas/${venta1.factura_id}/anular`, { motivo: 'Se cargó el pedido equivocado' });
    assert.equal(r.status, 200);
    assert.equal((await t.admin.post(`/ventas/${venta1.factura_id}/anular`, { motivo: 'otra vez' })).status, 409, 'no se anula dos veces');

    const f = t.db.get('SELECT anulada_at, anulada_por, anulada_motivo FROM facturas WHERE id = ?', venta1.factura_id);
    assert.ok(f.anulada_at);
    assert.equal(f.anulada_por, 'Dueño');
    assert.equal(f.anulada_motivo, 'Se cargó el pedido equivocado');
    assert.equal(t.db.get('SELECT COUNT(*) AS n FROM facturas').n, 3, 'la venta no se borra: queda marcada');

    // Dashboard (hoy y por período) y Excel: solo cuenta la venta válida
    const despues = (await t.admin.get('/dashboard/datos')).data;
    assert.equal(despues.hoy.facturas, 1);
    assert.equal(despues.hoy.total, 3000);
    assert.equal(despues.metodos.efectivo + despues.metodos.tarjeta, 3000);
    assert.equal(despues.topProductos.some((p) => p.nombre === 'Pizza'), false);
    const per = (await t.admin.get(`/dashboard/periodo?desde=${hoy()}&hasta=${hoy()}`)).data;
    assert.equal(per.facturas, 1);
    assert.equal(per.total, 3000);
    assert.equal((await t.admin.get(`/ventas/export?desde=${hoy()}&hasta=${hoy()}`)).status, 200);

    // El historial la muestra marcada y los totales la separan
    const h = (await t.admin.get(`/ventas/datos?desde=${hoy()}&hasta=${hoy()}`)).data;
    assert.equal(h.resumen.anuladas, 1);
    assert.equal(h.resumen.total_anuladas, 11500);
    assert.equal(h.resumen.total_validas, 3000);
    assert.equal((await t.admin.get(`/ventas/datos?desde=${hoy()}&hasta=${hoy()}&estado=anuladas`)).data.filas.length, 1);
    assert.equal((await t.admin.get(`/ventas/${venta1.factura_id}`)).data.factura.anulada_motivo, 'Se cargó el pedido equivocado');
});

test('anular: el pedido deja de verse en cocina', async () => {
    assert.equal(t.db.get('SELECT estado FROM pedidos WHERE id = ?', venta1.pedido_id).estado, 'cancelado');
    assert.equal(t.db.get(`SELECT COUNT(*) AS n FROM pedido_items WHERE pedido_id = ? AND estado = 'rechazado'`, venta1.pedido_id).n, 2);
    assert.ok(!(await t.cocinero.get('/api/cocina/cola')).data.some((i) => i.pedido_id === venta1.pedido_id));
});

test('lo ya entregado no se vuelve a cocina al anular', async () => {
    const v = (await vender(t.admin, [{ producto_id: gaseosa, cantidad: 1 }])).data;
    await t.cocinero.put(`/api/cocina/pedido/${v.pedido_id}/mover`, { desde: ['enviado'], destino: 'listo' });
    await t.admin.put(`/api/cocina/pedido/${v.pedido_id}/mover`, { desde: ['listo'], destino: 'servido' });
    await t.admin.post(`/ventas/${v.factura_id}/anular`, { motivo: 'Cliente devolvió' });
    assert.equal(t.db.get('SELECT estado FROM pedido_items WHERE pedido_id = ?', v.pedido_id).estado, 'servido', 'lo servido queda servido');
});

test('seguridad: ningún reporte lee las ventas sin pasar por la vista de válidas', () => {
    // Solo estos archivos leen la tabla completa a propósito (historial, comprobantes, tickets, cierre y limpieza)
    const permitidos = new Set(['routes/ventas.js', 'routes/facturas.js', 'lib/tickets.js', 'lib/cajas.js', 'lib/facturacion.js', 'lib/sin-internet.js', 'scripts/limpiar-pruebas.js', 'db.js']);
    const raiz = path.join(__dirname, '..');
    for (const dir of ['routes', 'lib', 'middleware', 'scripts']) {
        for (const f of fs.readdirSync(path.join(raiz, dir)).filter((n) => n.endsWith('.js'))) {
            const rel = `${dir}/${f}`;
            if (permitidos.has(rel)) continue;
            const texto = fs.readFileSync(path.join(raiz, rel), 'utf8');
            assert.ok(!/\b(?:FROM|JOIN) facturas\b/.test(texto), `${rel} lee "facturas" directo: usá ventas_validas para que una venta anulada no cuente`);
        }
    }
});
