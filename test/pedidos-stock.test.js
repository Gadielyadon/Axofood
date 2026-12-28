'use strict';
// Pedidos por teléfono / WhatsApp, stock con insumos y avisos de caja.
const test = require('node:test');
const assert = require('node:assert/strict');
const { arrancar, producto, vender } = require('../test-support/app');

let t, pancho, gaseosa, pan, salchicha;
const stockDe = (id) => t.db.get('SELECT stock FROM productos WHERE id = ?', id).stock;
const config = (campos) => t.admin.post('/configuracion', { _tab: 'modo', modo_trabajo: 'mostrador', caja_enviado: '1', ...campos }, { form: true });
const datosPedido = (extra) => ({ items: [{ producto_id: pancho, cantidad: 2, nota: 'Mostaza' }, { producto_id: gaseosa, cantidad: 1 }], entrega: 'envio', canal: 'whatsapp', contacto: 'Laura Gómez', contacto_tel: '11 5555-1234',
    direccion: 'Belgrano 123', referencia: 'portón verde', costo_envio: 1500, medio_previsto: 'efectivo', paga_con: 20000, ...extra });
const enTablero = async (id) => (await t.cajero.get('/pedidos/datos')).data.find((p) => p.id === id);
const cocinar = (id) => t.cocinero.put(`/api/cocina/pedido/${id}/mover`, { desde: ['enviado'], destino: 'listo' });

test.before(async () => {
    t = await arrancar();
    pancho = await producto(t.admin, 'P1', 'Pancho', 4000);
    gaseosa = await producto(t.admin, 'G1', 'Gaseosa', 2000);
    await config({});
});
test.after(() => t.cerrar());

test('stock: los insumos no se venden ni aparecen en los listados de productos', async () => {
    pan = (await t.admin.post('/stock/insumos', { nombre: 'Pan', stock: 10, stock_minimo: 4 })).data.id;
    salchicha = (await t.admin.post('/stock/insumos', { nombre: 'Salchicha', stock: 20 })).data.id;
    assert.equal((await t.admin.post('/stock/insumos', { nombre: 'pan' })).status, 409, 'repetido');
    assert.ok(!(await t.cajero.get('/caja')).data.includes('Salchicha'));
    assert.ok(!(await t.admin.get('/productos')).data.includes('Salchicha'));
    assert.equal((await t.admin.get('/api/productos/buscar?q=salch')).data.length, 0);
    assert.ok(!(await t.anonimo.get('/carta')).data.includes('Salchicha'));
    assert.equal((await vender(t.cajero, [{ producto_id: pan, cantidad: 1 }])).status, 404, 'no se puede cobrar un insumo');
    assert.equal((await t.cajero.get('/stock')).status, 403);
});

test('stock: la receta descuenta insumos, la unidad descuenta el producto y anular devuelve todo', async () => {
    assert.equal((await t.admin.put('/stock/receta', { productos: [pancho], lineas: [{ insumo_id: pan, cantidad: 1 }, { insumo_id: salchicha, cantidad: 2 }] })).status, 200);
    assert.equal((await t.admin.put('/stock/receta', { productos: [pancho], lineas: [{ insumo_id: gaseosa, cantidad: 1 }] })).status, 400, 'solo insumos');
    await t.admin.put(`/stock/${gaseosa}`, { controla_stock: 1, stock_minimo: 1 });
    await t.admin.post(`/stock/${gaseosa}/mover`, { tipo: 'ingreso', cantidad: 6 });
    const v = await vender(t.cajero, [{ producto_id: pancho, cantidad: 3 }, { producto_id: gaseosa, cantidad: 2 }]);
    assert.equal(v.status, 201);
    assert.deepEqual([stockDe(pan), stockDe(salchicha), stockDe(gaseosa)], [7, 14, 4]);
    const disp = (await t.cajero.get('/caja/disponibles')).data;
    assert.equal(disp[pancho].quedan, 7); assert.equal(disp[gaseosa].quedan, 4);
    await t.admin.post(`/ventas/${v.data.factura_id}/anular`, { motivo: 'prueba' });
    assert.deepEqual([stockDe(pan), stockDe(salchicha), stockDe(gaseosa)], [10, 20, 6]);
    assert.equal((await t.admin.del(`/stock/${pan}`)).status, 409, 'lo usa un producto');
});

test('stock: con "no vender" se frena por insumo; sin eso avisa y deja', async () => {
    await config({ stock_bloquear: '1' });
    const r = await vender(t.cajero, [{ producto_id: pancho, cantidad: 11 }]);
    assert.equal(r.status, 409); assert.match(r.data.error, /Pan \(quedan 10\), Salchicha/);
    assert.equal((await t.cajero.post('/pedidos', datosPedido({ items: [{ producto_id: pancho, cantidad: 11 }] }))).status, 409);
    assert.equal(stockDe(pan), 10);
    await config({});
    assert.equal((await vender(t.cajero, [{ producto_id: pancho, cantidad: 7 }])).status, 201);
    assert.equal(stockDe(pan), 3);
    assert.ok((await t.admin.get('/dashboard/datos')).data.stock_bajo.some((x) => x.nombre === 'Pan'), 'el Resumen avisa');
});

let envio;
test('pedido con envío: se carga sin cobrar, va a cocina y guarda al cliente', async () => {
    assert.equal((await t.cajero.post('/pedidos', datosPedido({ contacto: '' }))).status, 400);
    assert.equal((await t.cajero.post('/pedidos', datosPedido({ direccion: '' }))).status, 400);
    assert.equal((await t.cajero.post('/pedidos', datosPedido({ paga_con: 100 }))).status, 400);
    assert.equal((await t.mesero.get('/pedidos')).status, 403);
    const antes = t.db.get('SELECT COUNT(*) AS n FROM facturas').n;
    const r = await t.cajero.post('/pedidos', datosPedido());
    assert.equal(r.status, 201); assert.equal(r.data.total, 11500, '2 × 4000 + 2000 + envío 1500');
    envio = r.data.pedido_id;
    assert.equal(t.db.get('SELECT COUNT(*) AS n FROM facturas').n, antes, 'todavía no es una venta');
    const p = await enTablero(envio);
    assert.equal(p.etapa, 'cocina'); assert.equal(p.pagado, false); assert.equal(p.total, 11500);
    assert.ok((await t.cocinero.get('/api/cocina/cola')).data.some((i) => i.pedido_id === envio && i.contacto === 'Laura Gómez'));
    assert.equal((await t.cajero.get('/pedidos/clientes?q=55551234')).data[0].direccion, 'Belgrano 123');
    const ticket = (await t.cajero.get(`/mesas/pedidos/${envio}/tickets?cliente=1&cocina=1`)).data;
    assert.match(ticket, /Belgrano 123/); assert.match(ticket, /A COBRAR \$11\.500/); assert.match(ticket, /vuelto \$8\.500/);
});

test('pedido con envío: listo → sale → se cobra al entregar, y el envío entra en el total', async () => {
    assert.equal((await t.cajero.post(`/pedidos/${envio}/salio`)).status, 409, 'todavía en cocina');
    await cocinar(envio);
    assert.equal((await t.anonimo.get('/avisos/listos')).data.length, 0, 'un envío no se llama en la tele');
    assert.equal((await t.admin.put(`/api/cocina/pedido/${envio}/mover`, { desde: ['listo'], destino: 'servido' })).status, 409, 'desde Cocina no se entrega');
    assert.equal((await t.cajero.post(`/pedidos/${envio}/salio`)).status, 200);
    assert.equal((await enTablero(envio)).etapa, 'camino');
    assert.equal((await t.cajero.post(`/pedidos/${envio}/entregar`)).status, 400, 'falta decir con qué pagó');
    const r = await t.cajero.post(`/pedidos/${envio}/entregar`, { forma_pago: 'transferencia' });
    assert.equal(r.status, 200);
    const f = t.db.get('SELECT total, envio, forma_pago FROM facturas WHERE id = ?', r.data.factura_id);
    assert.deepEqual({ ...f }, { total: 11500, envio: 1500, forma_pago: 'transferencia' });
    assert.equal((await enTablero(envio)).etapa, 'entregado');
    assert.equal((await t.cajero.post(`/pedidos/${envio}/entregar`, { forma_pago: 'efectivo' })).status, 409, 'no se cobra dos veces');
    assert.match((await t.cajero.get(`/api/facturas/${r.data.factura_id}/imprimir`)).data, /PAGADO/);
});

test('pedido para retirar ya pagado: se llama en Avisos y Cocina puede entregarlo', async () => {
    const r = await t.cajero.post('/pedidos', datosPedido({ entrega: 'retiro', direccion: '', pagado: true, medio_previsto: 'qr' }));
    assert.equal(r.data.total, 10000, 'sin envío'); assert.ok(r.data.factura_id);
    await cocinar(r.data.pedido_id);
    assert.ok((await t.anonimo.get('/avisos/listos')).data.includes(r.data.numero));
    assert.equal((await t.admin.put(`/api/cocina/pedido/${r.data.pedido_id}/mover`, { desde: ['listo'], destino: 'servido' })).status, 200);
    assert.equal((await enTablero(r.data.pedido_id)).etapa, 'entregado');
    assert.equal((await t.cajero.post(`/pedidos/${r.data.pedido_id}/cancelar`, { motivo: 'x' })).status, 409, 'cobrado: se anula desde Ventas');
});

test('cancelar un pedido sin cobrar lo saca de cocina y queda registrado', async () => {
    const id = (await t.cajero.post('/pedidos', datosPedido())).data.pedido_id;
    assert.equal((await t.cajero.post(`/pedidos/${id}/cancelar`, { motivo: '' })).status, 400);
    assert.equal((await t.cajero.post(`/pedidos/${id}/cancelar`, { motivo: 'No atiende' })).status, 200);
    assert.ok(!(await t.cocinero.get('/api/cocina/cola')).data.some((i) => i.pedido_id === id));
    assert.match(t.db.get(`SELECT detalle FROM registro WHERE accion = 'pedido_cancelado'`).detalle, /No atiende/);
});

test('un pedido sin cobrar no se mezcla con "Pedido para llevar" de Mesas', async () => {
    await config({ mesas_en_mostrador: '1' });   // Mesas prendida
    const id = (await t.cajero.post('/pedidos', datosPedido())).data.pedido_id;
    const abierto = (await t.mesero.post('/api/mesas/abrir', { mesa_id: t.db.paraLlevarId })).data.pedido;
    assert.notEqual(abierto.id, id);
    await config({});
});

test('caja: avisa si está cerrada, los pedidos por cobrar y sugiere el último fondo', async () => {
    let s = (await t.cajero.get('/cierre/estado')).data;
    assert.equal(s.abierta, false); assert.equal(s.pedidos_por_cobrar, 1);
    await t.cajero.post('/cierre/abrir', { fondo: 7000 });
    s = (await t.cajero.get('/cierre/estado')).data;
    assert.equal(s.abierta, true); assert.equal(s.de_otro_dia, false); assert.equal(s.fondo_sugerido, 7000);
    t.db.run(`UPDATE cajas SET abierta_at = '2020-01-01 10:00:00'`); require('../lib/cajas').olvidar();
    assert.equal((await t.cajero.get('/cierre/estado')).data.de_otro_dia, true);
});

test('opciones: se copian a toda la categoría y llegan a la Caja', async () => {
    const a = (await t.admin.post('/api/productos', { codigo: 'C1', nombre: 'Uno', precio_unidad: 1, categoria: 'Panchos' })).data.id;
    const b = (await t.admin.post('/api/productos', { codigo: 'C2', nombre: 'Dos', precio_unidad: 1, categoria: 'Panchos' })).data.id;
    await t.admin.post(`/api/productos/${a}/hijos-items`, { nombre: 'Mayonesa' });
    assert.equal((await t.admin.post(`/api/productos/${a}/hijos-items/copiar`)).data.productos, 1);
    assert.equal((await t.cajero.get(`/api/productos/${b}/hijos-items`)).data[0].nombre, 'Mayonesa');
    assert.match((await t.cajero.get('/caja')).data, /"Mayonesa"/);
});
