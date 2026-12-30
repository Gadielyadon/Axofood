'use strict';
// Locales que trabajan de noche: el día del local arranca a las 6 de la mañana.
const test = require('node:test');
const assert = require('node:assert/strict');
const { arrancar } = require('../test-support/app');

let t;
test.before(async () => { t = await arrancar(); });
test.after(() => t.cerrar());

test('turno de 21 a 2: es todo el mismo día del local', () => {
    const j = t.db.jornada;
    assert.equal(j('2026-12-28 21:00:00'), '2026-12-28');
    assert.equal(j('2026-12-29 00:30:00'), '2026-12-28');
    assert.equal(j('2026-12-29 02:00:00'), '2026-12-28');
    assert.equal(j('2026-12-29 05:59:59'), '2026-12-28');
    assert.equal(j('2026-12-29 06:00:00'), '2026-12-29');
    assert.equal(j('2027-01-01 01:00:00'), '2026-12-31', 'también al cambiar de año');
});

test('la caja abierta a las 21 no avisa "de otro día" pasadas las 12, pero sí al día siguiente', () => {
    const cajas = require('../lib/cajas');
    const real = t.db.ahoraLocal;
    t.db.run("UPDATE cajas SET cerrada_at = '2026-12-28 20:00:00' WHERE cerrada_at IS NULL");
    t.db.run("INSERT INTO cajas (abierta_at, abierta_por, fondo_inicial) VALUES ('2026-12-28 21:00:00', 'admin', 0)");
    cajas.olvidar();
    try {
        t.db.ahoraLocal = () => '2026-12-29 01:30:00';
        assert.equal(cajas.situacion().de_otro_dia, false, 'a la 1:30 sigue siendo el mismo turno');
        t.db.ahoraLocal = () => '2026-12-29 21:00:00';
        assert.equal(cajas.situacion().de_otro_dia, true, 'a la noche siguiente sí avisa');
    } finally { t.db.ahoraLocal = real; t.db.run('UPDATE cajas SET cerrada_at = abierta_at WHERE cerrada_at IS NULL'); cajas.olvidar(); }
});

test('el número de pedido no vuelve a 1 a la medianoche', () => {
    const p = t.db.paraLlevarId;
    t.db.run("INSERT INTO pedidos (mesa_id, estado, numero_dia, created_at) VALUES (?, 'cerrado', 7, '2026-12-28 23:50:00')", p);
    assert.equal(t.db.siguienteNumeroDia('2026-12-29 00:20:00'), 8, 'a las 00:20 sigue el 8');
    assert.equal(t.db.siguienteNumeroDia('2026-12-29 21:00:00'), 1, 'la noche siguiente arranca de 1');
});

test('Ventas y Resumen: la noche del 28 incluye la madrugada del 29, y el horario puede pasar las 12', async () => {
    const c = t.db.get('SELECT id FROM clientes LIMIT 1').id;
    const venta = (fecha, total) => {
        const id = t.db.run("INSERT INTO facturas (cliente_id, fecha, total, forma_pago, creado_por) VALUES (?, ?, ?, 'efectivo', 'cajero')", c, fecha, total).lastInsertRowid;
        t.db.run("INSERT INTO factura_pagos (factura_id, metodo, monto) VALUES (?, 'efectivo', ?)", id, total);
    };
    venta('2027-03-08 21:00:00', 1000);   // noche del lunes 8
    venta('2027-03-09 01:30:00', 2000);   // misma noche, pasadas las 12
    venta('2027-03-09 21:00:00', 4000);   // noche siguiente
    const v = (await t.admin.get('/ventas/datos?desde=2027-03-08&hasta=2027-03-08')).data;
    assert.deepEqual([v.resumen.validas, v.resumen.total_validas], [2, 3000], 'la noche del 8 entera');
    assert.deepEqual(v.noches, [{ dia: '2027-03-08', ventas: 2, total: 3000 }]);
    assert.ok(v.filas.every((f) => f.dia === '2027-03-08'));
    const dos = (await t.admin.get('/ventas/datos?desde=2027-03-08&hasta=2027-03-09')).data;
    assert.deepEqual(dos.noches.map((n) => [n.dia, n.total]).sort(), [['2027-03-08', 3000], ['2027-03-09', 4000]]);
    const tramo = (await t.admin.get('/ventas/datos?desde=2027-03-08&hasta=2027-03-08&hora_desde=23:00&hora_hasta=02:00')).data;
    assert.equal(tramo.resumen.total_validas, 2000, 'de 23 a 02: solo la de la 01:30');
    const toda = (await t.admin.get('/ventas/datos?desde=2027-03-08&hasta=2027-03-08&hora_desde=20:00&hora_hasta=02:00')).data;
    assert.equal(toda.resumen.total_validas, 3000, 'de 20 a 02: las dos');
    const r = (await t.admin.get('/dashboard/periodo?desde=2027-03-08&hasta=2027-03-08')).data;
    assert.deepEqual([r.total, r.facturas, r.serie[0].clave], [3000, 2, '2027-03-08'], 'el Resumen cuenta igual');
    const rt = (await t.admin.get('/dashboard/periodo?desde=2027-03-08&hasta=2027-03-09&hora_desde=21:00&hora_hasta=21:00')).data;
    assert.equal(rt.total, 5000, 'solo las de las 21 de cada noche');
    t.db.run("DELETE FROM factura_pagos WHERE factura_id IN (SELECT id FROM facturas WHERE fecha LIKE '2027-03-%')");
    t.db.run("DELETE FROM facturas WHERE fecha LIKE '2027-03-%'");
});
