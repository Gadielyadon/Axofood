'use strict';
// Cierre de caja: apertura con fondo, movimientos, totales (sin anuladas) y diferencia al cerrar.
const test = require('node:test');
const assert = require('node:assert/strict');
const { arrancar, producto, vender } = require('../test-support/app');

let t; let pizza; let gaseosa;
test.before(async () => {
    t = await arrancar();
    pizza = await producto(t.admin, 'P1', 'Pizza', 5000);
    gaseosa = await producto(t.admin, 'P2', 'Gaseosa', 1500);
});
test.after(() => t.cerrar());

const ajustes = (campos) => t.admin.post('/configuracion', { _tab: 'modo', modo_trabajo: 'mostrador', ticket_cliente: '1', ticket_cocina: '1', tickets_enviado: '1', caja_enviado: '1', ...campos }, { form: true });
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));

test('permisos y estado inicial', async () => {
    assert.equal((await t.mesero.get('/cierre')).status, 403);
    assert.equal((await t.mesero.get('/cierre/estado')).status, 403);
    assert.equal((await t.anonimo.get('/cierre/estado', { headers: { accept: 'application/json' } })).status, 401, 'con la sesión vencida, un error claro (no la página de login)');
    assert.equal((await t.cajero.get('/cierre')).status, 200);
    const e = (await t.cajero.get('/cierre/estado')).data;
    assert.equal(e.abierta, false);
    assert.equal(e.resumen, null);
    assert.equal((await t.cajero.post('/cierre/cerrar', { contado: 0 })).status, 409, 'no hay caja para cerrar');
    assert.equal((await t.cajero.post('/cierre/movimientos', { tipo: 'egreso', monto: 10, concepto: 'x' })).status, 409);
});

test('"Exigir caja abierta": con la caja cerrada no se vende', async () => {
    await ajustes({ caja_exigir_apertura: '1' });
    const r = await vender(t.cajero, [{ producto_id: gaseosa, cantidad: 1 }]);
    assert.equal(r.status, 409);
    assert.match(r.data.error, /caja está cerrada/);
    assert.equal(t.db.get('SELECT COUNT(*) AS n FROM facturas').n, 0, 'no quedó nada registrado');
    await ajustes({});   // vuelve a no exigirla
    assert.equal((await vender(t.cajero, [{ producto_id: gaseosa, cantidad: 1 }])).status, 201, 'sin la exigencia se puede vender sin turno');
    assert.equal(t.db.get('SELECT caja_id FROM facturas').caja_id, null);
    t.db.run('DELETE FROM factura_pagos'); t.db.run('DELETE FROM detalle_factura'); t.db.run('DELETE FROM facturas');
});

let caja;
test('abrir la caja con un fondo', async () => {
    assert.equal((await t.cajero.post('/cierre/abrir', { fondo: -5 })).status, 400);
    const r = await t.cajero.post('/cierre/abrir', { fondo: 1000 });
    assert.equal(r.status, 201);
    caja = r.data.id;
    assert.equal((await t.admin.post('/cierre/abrir', { fondo: 0 })).status, 409, 'ya hay una abierta');
    const e = (await t.admin.get('/cierre/estado')).data;
    assert.equal(e.abierta, true);
    assert.equal(e.resumen.caja.abierta_por, 'Caja 1');
    assert.equal(e.resumen.efectivoEsperado, 1000);
});

let ventaAnulada;
test('las ventas del turno y los movimientos arman el efectivo esperado', async () => {
    await vender(t.cajero, [{ producto_id: pizza, cantidad: 1 }]);                                                   // A: 5000 efectivo
    await vender(t.admin, [{ producto_id: gaseosa, cantidad: 2 }], { forma_pago: 'tarjeta' });                        // B: 3000 tarjeta
    await vender(t.cajero, [{ producto_id: pizza, cantidad: 1 }], { propina: { monto: 100, metodo: 'efectivo' } });   // C: 5000 + propina 100 efectivo
    await vender(t.admin, [{ producto_id: pizza, cantidad: 1 }], { descuento: { pct: 10 } });                         // D: 4500 (descuento 500)
    ventaAnulada = (await vender(t.cajero, [{ producto_id: gaseosa, cantidad: 1 }])).data;                            // E: se anula
    await t.admin.post(`/ventas/${ventaAnulada.factura_id}/anular`, { motivo: 'Prueba' });

    assert.equal((await t.cajero.post('/cierre/movimientos', { tipo: 'egreso', monto: 500, concepto: 'Pago a proveedor' })).status, 201);
    assert.equal((await t.cajero.post('/cierre/movimientos', { tipo: 'ingreso', monto: 200, concepto: 'Cambio que trajo el dueño' })).status, 201);
    assert.equal((await t.cajero.post('/cierre/movimientos', { tipo: 'egreso', monto: 0, concepto: 'x' })).status, 400);
    assert.equal((await t.cajero.post('/cierre/movimientos', { tipo: 'egreso', monto: 5, concepto: '' })).status, 400);

    const r = (await t.cajero.get('/cierre/estado')).data.resumen;
    assert.equal(r.ventas.cantidad, 4, 'la anulada no cuenta');
    assert.equal(r.ventas.total, 5000 + 3000 + 5000 + 4500);
    assert.equal(r.ventas.descuentos, 500);
    assert.equal(r.porMetodo.efectivo, 14500);
    assert.equal(r.porMetodo.tarjeta, 3000);
    assert.equal(r.anuladas.cantidad, 1);
    assert.equal(r.anuladas.total, 1500);
    assert.equal(r.propinaEfectivo, 100);
    assert.equal(r.ingresos, 200);
    assert.equal(r.egresos, 500);
    // fondo 1000 + efectivo 14500 + propina en efectivo 100 + ingresos 200 - retiros 500
    assert.equal(r.efectivoEsperado, 15300);
    assert.equal(r.movimientos.length, 2);
});

test('cerrar la caja: diferencia, resumen guardado y venta nueva en otro turno', async () => {
    assert.equal((await t.cajero.post('/cierre/cerrar', {})).status, 400, 'hay que contar el efectivo');
    assert.equal((await t.cajero.post('/cierre/cerrar', { contado: -1 })).status, 400);
    const r = await t.cajero.post('/cierre/cerrar', { contado: 15250, observaciones: 'Faltaron 50 pesos' });
    assert.equal(r.status, 200);
    assert.deepEqual({ ...r.data }, { id: caja, esperado: 15300, contado: 15250, diferencia: -50 });

    const c = t.db.get('SELECT cerrada_por, efectivo_esperado, efectivo_contado, diferencia, observaciones, resumen FROM cajas WHERE id = ?', caja);
    assert.equal(c.cerrada_por, 'Caja 1');
    assert.equal(c.diferencia, -50);
    assert.equal(JSON.parse(c.resumen).ventas.total, 17500);
    assert.equal((await t.cajero.get('/cierre/estado')).data.abierta, false);

    // Una venta nueva ya no es de ese turno
    const nueva = (await vender(t.cajero, [{ producto_id: gaseosa, cantidad: 1 }])).data;
    assert.equal(t.db.get('SELECT caja_id FROM facturas WHERE id = ?', nueva.factura_id).caja_id, null);
    assert.equal((await t.cajero.get(`/cierre/${caja}`)).data.resumen.ventas.cantidad, 4, 'el turno cerrado no se mueve');
});

test('historial, ticket de cierre y anulaciones posteriores', async () => {
    const h = (await t.cajero.get('/cierre/historial')).data;
    assert.equal(h.filas.length, 1);
    assert.equal(h.filas[0].diferencia, -50);
    assert.equal(h.filas[0].ventas.total, 17500);

    const ticket = (await t.cajero.get(`/cierre/${caja}/imprimir`)).data;
    assert.match(ticket, new RegExp(`CIERRE DE CAJA N° ${caja}`));
    assert.match(ticket, /Faltan \$50/);
    assert.match(ticket, /Pago a proveedor/);
    assert.match(ticket, /axoImpreso/);
    assert.equal((await t.cajero.get('/cierre/99999')).status, 404);

    // Se anula (ya cerrada la caja) una venta de ese turno: los totales la excluyen y se avisa
    await esperar(1100);   // la anulación tiene que ser posterior al cierre
    const primera = t.db.get('SELECT id FROM facturas WHERE caja_id = ? AND anulada_at IS NULL ORDER BY id LIMIT 1', caja).id;
    await t.admin.post(`/ventas/${primera}/anular`, { motivo: 'Devolución' });
    const r = (await t.cajero.get(`/cierre/${caja}`)).data.resumen;
    assert.equal(r.anuladasDespues, 1);
    assert.equal(r.ventas.cantidad, 3);
    assert.match((await t.cajero.get(`/cierre/${caja}/imprimir`)).data, /Se anuló 1 venta/);
});

test('queda registrado quién abrió, movió y cerró', () => {
    const acciones = t.db.all("SELECT accion, usuario FROM registro WHERE accion LIKE 'caja_%' ORDER BY id").map((r) => `${r.accion}:${r.usuario}`);
    assert.deepEqual(acciones, ['caja_abierta:Caja 1', 'caja_movimiento:Caja 1', 'caja_movimiento:Caja 1', 'caja_cerrada:Caja 1']);
});
