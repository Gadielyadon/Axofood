'use strict';
// Caja: descripción por producto, medios de pago configurables y ventana de tickets.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'axofood-caja-'));
process.env.SESSION_SECRET = 'secreto-de-prueba';

const { iniciar } = require('../server');
const db = require('../db');

let server; let base;
function cliente() {
    let cookie = '';
    async function pedir(metodo, url, cuerpo, extra = {}) {
        const headers = { ...(cookie ? { cookie } : {}) };
        let body;
        if (cuerpo && extra.form) body = new URLSearchParams(cuerpo);
        else if (cuerpo !== undefined) { body = JSON.stringify(cuerpo); headers['content-type'] = 'application/json'; }
        const r = await fetch(base + url, { method: metodo, headers, body, redirect: 'manual' });
        const sc = r.headers.getSetCookie?.() || [];
        if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
        const tipo = r.headers.get('content-type') || '';
        const data = tipo.includes('json') ? await r.json() : await r.text();
        return { status: r.status, data };
    }
    return { get: (u) => pedir('GET', u), post: (u, b) => pedir('POST', u, b), login: (u, p) => pedir('POST', '/login', { usuario: u, password: p }, { form: true }), setup: (b) => pedir('POST', '/setup', b, { form: true }) };
}
const admin = cliente();
let burger;

test.before(async () => {
    server = await iniciar(0);
    base = `http://127.0.0.1:${server.address().port}`;
    await admin.setup({ usuario: 'dueño', nombre: 'Dueño', password: 'clave-segura', password2: 'clave-segura' });
    await admin.login('dueño', 'clave-segura');
    burger = (await admin.post('/api/productos', { codigo: 'H1', nombre: 'Hamburguesa', precio_unidad: 4000 })).data.id;
});
test.after(() => { server.close(); db.close(); });

test('medios de pago: vienen los 4 de siempre y la Caja los muestra', async () => {
    const r = await admin.get('/configuracion/medios-pago');
    assert.deepEqual(r.data.medios.map((m) => m.clave), ['efectivo', 'tarjeta', 'transferencia', 'qr']);
    const caja = (await admin.get('/caja')).data;
    for (const n of ['Efectivo', 'Tarjeta', 'Transfer', 'QR']) assert.match(caja, new RegExp(n));
    assert.match(caja, /id="modalNota"/, 'ventana de descripción');
});

test('medios de pago: renombrar, agregar, ordenar y desactivar se reflejan en Caja y en el cobro', async () => {
    const actuales = (await admin.get('/configuracion/medios-pago')).data.medios;
    const lista = [
        { ...actuales.find((m) => m.clave === 'efectivo') },
        { nombre: 'Mercado Pago', icono: 'bi-phone', activo: true },
        { ...actuales.find((m) => m.clave === 'tarjeta'), nombre: 'Débito/Crédito' },
        { ...actuales.find((m) => m.clave === 'qr'), activo: false },
        { ...actuales.find((m) => m.clave === 'transferencia') },
    ];
    const g = await admin.post('/configuracion/medios-pago', { medios: lista });
    assert.equal(g.status, 200);
    const claves = g.data.medios.map((m) => m.clave);
    assert.deepEqual(claves, ['efectivo', 'mercado_pago', 'tarjeta', 'qr', 'transferencia'], 'respeta el orden elegido');

    const caja = (await admin.get('/caja')).data;
    assert.match(caja, /Mercado Pago/);
    assert.match(caja, /Débito\/Crédito/);
    assert.doesNotMatch(caja, /data-metodo="qr"/, 'el desactivado no aparece');

    // Se puede cobrar con el medio nuevo y queda guardado con su clave
    let r = await admin.post('/api/mesas/venta-rapida', { items: [{ producto_id: burger, cantidad: 1 }], forma_pago: 'mercado_pago' });
    assert.equal(r.status, 201);
    assert.equal(db.get('SELECT forma_pago FROM facturas WHERE id = ?', r.data.factura_id).forma_pago, 'mercado_pago');
    // Un medio desactivado ya no se acepta (cae en efectivo)
    r = await admin.post('/api/mesas/venta-rapida', { items: [{ producto_id: burger, cantidad: 1 }], forma_pago: 'qr' });
    assert.equal(db.get('SELECT forma_pago FROM facturas WHERE id = ?', r.data.factura_id).forma_pago, 'efectivo');
});

test('medios de pago: el dashboard y el Excel incluyen los medios nuevos', async () => {
    const hoy = db.ahoraLocal().slice(0, 10);
    const d = (await admin.get(`/dashboard/periodo?desde=${hoy}&hasta=${hoy}`)).data;
    assert.equal(d.metodos.mercado_pago, 4000);
    assert.ok(d.medios.some((m) => m.clave === 'mercado_pago' && m.nombre === 'Mercado Pago'));
    const tiempo = (await admin.get('/dashboard/datos')).data;
    assert.equal(tiempo.metodos.mercado_pago, 4000);
    assert.equal((await admin.get(`/ventas/export?desde=${hoy}&hasta=${hoy}`)).status, 200);
});

test('medios de pago: validaciones y qué pasa al quitar uno', async () => {
    const actuales = (await admin.get('/configuracion/medios-pago')).data.medios;
    assert.equal((await admin.post('/configuracion/medios-pago', { medios: actuales.map((m) => ({ ...m, activo: false })) })).status, 400, 'al menos uno activo');
    assert.equal((await admin.post('/configuracion/medios-pago', { medios: [{ nombre: 'A', activo: true }, { nombre: 'a', activo: true }] })).status, 400, 'nombres repetidos');
    assert.equal((await admin.post('/configuracion/medios-pago', { medios: [{ nombre: '  ', activo: true }] })).status, 400, 'nombre vacío');

    // Mercado Pago ya vendió: al quitarlo queda desactivado; uno nuevo sin ventas se borra del todo
    const lista = actuales.filter((m) => m.clave !== 'mercado_pago').map((m) => ({ ...m }));
    lista.push({ nombre: 'Vale', icono: 'bi-ticket-perforated', activo: true });
    let r = await admin.post('/configuracion/medios-pago', { medios: lista });
    assert.equal(r.status, 200);
    assert.equal(r.data.medios.find((m) => m.clave === 'mercado_pago').activo, false);
    const sinVale = r.data.medios.filter((m) => m.clave !== 'vale' && m.activo !== undefined).map((m) => ({ ...m }));
    r = await admin.post('/configuracion/medios-pago', { medios: sinVale });
    assert.ok(!r.data.medios.some((m) => m.clave === 'vale'), 'sin ventas se borra');
    assert.ok(r.data.medios.some((m) => m.clave === 'efectivo'), 'los de fábrica nunca se borran');
});

test('descripción del producto: viaja al pedido y sale en cocina', async () => {
    const r = await admin.post('/api/mesas/venta-rapida', { items: [{ producto_id: burger, cantidad: 2, nota: 'sin mayonesa' }, { producto_id: burger, cantidad: 1 }], forma_pago: 'efectivo' });
    assert.equal(r.status, 201);
    const notas = db.all('SELECT cantidad, nota FROM pedido_items WHERE pedido_id = ? ORDER BY id', r.data.pedido_id);
    assert.deepEqual(notas.map((n) => n.nota), ['sin mayonesa', null]);
    const t = await admin.get(`/mesas/pedidos/${r.data.pedido_id}/tickets?cliente=0&cocina=1`);
    assert.equal(t.status, 200);
    assert.match(t.data, /sin mayonesa/);
    assert.doesNotMatch(t.data, /Comprobante/, 'solo el ticket de cocina');
});

test('tickets desde la ventana de Caja: no imprime solo y deja elegir cada ticket', async () => {
    const r = await admin.post('/api/mesas/venta-rapida', { items: [{ producto_id: burger, cantidad: 1 }], forma_pago: 'efectivo' });
    assert.deepEqual(r.data.tickets, { cliente: true, cocina: true }, 'la ventana ofrece los dos');
    const cli = await admin.get(`/mesas/pedidos/${r.data.pedido_id}/tickets?cliente=1&cocina=0`);
    assert.match(cli.data, /Comprobante/);
    assert.doesNotMatch(cli.data, /COCINA/);
});

test('Configuración muestra la pestaña de medios de pago', async () => {
    const c = (await admin.get('/configuracion')).data;
    assert.match(c, /id="tab-pagos"/);
    assert.match(c, /id="datosMedios"/);
});

test('para llevar / en el local: sale en cada ticket y en la pantalla de Cocina', async () => {
    const venta = async (extra) => (await admin.post('/api/mesas/venta-rapida', { items: [{ producto_id: burger, cantidad: 1 }], forma_pago: 'efectivo', ...extra })).data;
    const local = await venta({ servicio: 'local' });
    const llevar = await venta({ servicio: 'llevar' });
    const viejo = await venta({});   // sin dato: se comporta como siempre (para llevar)
    assert.deepEqual(db.all('SELECT servicio FROM pedidos WHERE id IN (?, ?, ?) ORDER BY id', local.pedido_id, llevar.pedido_id, viejo.pedido_id).map((p) => p.servicio), ['local', 'llevar', 'llevar']);

    for (const [v, esperado, noEsperado] of [[local, /En el local/, /Para llevar/], [llevar, /Para llevar/, /En el local/]]) {
        const t = (await admin.get(`/mesas/pedidos/${v.pedido_id}/tickets?cliente=1&cocina=1`)).data;
        assert.match(t, esperado);
        assert.doesNotMatch(t, noEsperado);
    }
    // Factura reimpresa conserva el tipo
    assert.match((await admin.get(`/api/facturas/${local.factura_id}/imprimir`)).data, /En el local/);
    // Cocina recibe el dato para mostrarlo
    const cola = (await admin.get('/api/cocina/cola')).data;
    assert.equal(cola.find((i) => i.pedido_id === local.pedido_id)?.servicio, 'local');
});
