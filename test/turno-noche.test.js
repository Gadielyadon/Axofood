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
