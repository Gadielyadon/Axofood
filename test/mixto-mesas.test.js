'use strict';
// Pago mixto en Caja, Pedidos y Mesa; crear varias mesas; nombre al sentarse.
const test = require('node:test');
const assert = require('node:assert/strict');
const { arrancar, producto, vender } = require('../test-support/app');

let t, pancho, gaseosa;
const pagosDe = (facturaId) => t.db.all('SELECT metodo, monto FROM factura_pagos WHERE factura_id = ? ORDER BY id', facturaId);

test.before(async () => {
    t = await arrancar();
    pancho = await producto(t.admin, 'P1', 'Pancho', 4000);
    gaseosa = await producto(t.admin, 'G1', 'Gaseosa', 2000);
    await t.admin.post('/configuracion', { _tab: 'modo', modo_trabajo: 'mostrador', mesas_en_mostrador: '1', tickets_enviado: '1', ticket_cliente: '1', ticket_cocina: '1' }, { form: true });
});
test.after(() => t.cerrar());

test('caja: pago mixto guarda cada medio y la venta queda como "mixto"', async () => {
    const r = await vender(t.cajero, [{ producto_id: pancho, cantidad: 2 }], { forma_pago: 'mixto', pagos: [{ metodo: 'efectivo', monto: 3000 }, { metodo: 'qr', monto: 5000 }] });
    assert.equal(r.status, 201);
    assert.equal(t.db.get('SELECT forma_pago FROM facturas WHERE id = ?', r.data.factura_id).forma_pago, 'mixto');
    assert.deepEqual(pagosDe(r.data.factura_id), [{ metodo: 'efectivo', monto: 3000 }, { metodo: 'qr', monto: 5000 }]);
    const falta = await vender(t.cajero, [{ producto_id: pancho, cantidad: 2 }], { forma_pago: 'mixto', pagos: [{ metodo: 'efectivo', monto: 3000 }, { metodo: 'qr', monto: 1000 }] });
    assert.equal(falta.status, 400, 'no alcanza para el total');
    const ticket = (await t.cajero.get(`/api/facturas/${r.data.factura_id}/imprimir?embed=1`)).data;
    assert.match(ticket, /QR/);
});

test('pedidos: se puede cobrar mixto al entregar', async () => {
    const p = await t.cajero.post('/pedidos', { items: [{ producto_id: pancho, cantidad: 1 }, { producto_id: gaseosa, cantidad: 1 }], entrega: 'retiro', canal: 'telefono', contacto: 'Ana', medio_previsto: 'efectivo' });
    assert.equal(p.status, 201);
    await t.cocinero.put(`/api/cocina/pedido/${p.data.pedido_id}/mover`, { desde: ['enviado'], destino: 'listo' });
    const r = await t.cajero.post(`/pedidos/${p.data.pedido_id}/entregar`, { forma_pago: 'mixto', pagos: [{ metodo: 'transferencia', monto: 2500 }, { metodo: 'efectivo', monto: 3500 }] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(pagosDe(r.data.factura_id).map((x) => x.metodo).sort(), ['efectivo', 'transferencia']);
});

let mesa1;
test('mesas: crear varias del 1 al 10 sin repetir números', async () => {
    await t.admin.post('/api/mesas/crear', { numero: '3' });
    const r = await t.admin.post('/api/mesas/crear-varias', { desde: 1, hasta: 10, zona: 'Salón' });
    assert.equal(r.status, 201);
    assert.equal(r.data.creadas.length, 9);
    assert.deepEqual(r.data.salteadas, [3]);
    assert.equal((await t.admin.post('/api/mesas/crear-varias', { desde: 5, hasta: 2 })).status, 400);
    assert.equal((await t.mesero.post('/api/mesas/crear-varias', { desde: 20, hasta: 21 })).status, 403, 'el mozo no arma mesas');
    const lista = (await t.cajero.get('/api/mesas/listar')).data.filter((m) => !m.sistema);
    assert.deepEqual(lista.map((m) => m.numero).slice(0, 10), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'], 'en orden de número');
    mesa1 = lista.find((m) => m.numero === '1').id;
});

test('mesas: al sentarse queda "1 · Gómez" y al cobrar vuelve a ser solo "1"', async () => {
    const r = await t.cajero.get(`/mesas/mesa/${mesa1}?nombre=G%C3%B3mez`, { redirect: 'manual' });
    const pedidoId = Number(String(r.headers.get('location')).split('/').pop());
    let m = (await t.cajero.get('/api/mesas/listar')).data.find((x) => x.id === mesa1);
    assert.deepEqual([m.estado, m.nombre, m.total], ['ocupada', 'Gómez', 0], 'sentados sin pedir: ocupada');
    await t.cajero.post(`/api/mesas/pedidos/${pedidoId}/items`, { producto_id: pancho, cantidad: 2 });
    await t.cajero.post(`/api/mesas/pedidos/${pedidoId}/pedir`);
    // Mixto en la mesa: una parte y el resto
    await t.cajero.post(`/api/mesas/pedidos/${pedidoId}/pagos`, { metodo: 'efectivo', monto: 3000 });
    const fin = await t.cajero.post(`/api/mesas/pedidos/${pedidoId}/pagos`, { metodo: 'qr', monto: 5000, todo: true });
    assert.equal(fin.data.cerrada, true);
    assert.equal(t.db.get('SELECT forma_pago FROM facturas WHERE id = ?', fin.data.factura_id).forma_pago, 'mixto');
    m = (await t.cajero.get('/api/mesas/listar')).data.find((x) => x.id === mesa1);
    assert.deepEqual([m.estado, m.nombre], ['libre', null], 'libre y sin el apellido');
    const otra = await t.cajero.get(`/mesas/mesa/${mesa1}`, { redirect: 'manual' });
    const nuevo = Number(String(otra.headers.get('location')).split('/').pop());
    assert.notEqual(nuevo, pedidoId);
    assert.equal(t.db.get('SELECT nombre FROM pedidos WHERE id = ?', nuevo).nombre, null, 'la mesa nueva no hereda el nombre');
});

// ---------------------------------------------------------------- Pedidos desde Mesas (motito / bolsita)
test('mesas: pedido con envío se arma como una mesa, suma el envío y al cobrarlo desaparece', async () => {
    const r = await t.cajero.post('/api/mesas/llevar', { entrega: 'envio', nombre: 'Gómez', direccion: 'San Martín 450', costo_envio: 1000 });
    assert.equal(r.status, 201);
    const id = r.data.id;
    assert.equal((await t.cajero.get(`/mesas/cuenta/${id}`)).status, 200, 'pantalla igual a la de una mesa');
    let lista = (await t.cajero.get('/api/mesas/llevar')).data;
    assert.equal(lista.find((p) => p.id === id).contacto, 'Gómez');
    assert.ok(!(await t.cajero.get('/pedidos/datos')).data.some((p) => p.id === id), 'en Pedidos aparece recién cuando se pide');
    await t.cajero.post(`/api/mesas/pedidos/${id}/items`, { producto_id: pancho, cantidad: 2 });
    const pd = await t.cajero.post(`/api/mesas/pedidos/${id}/pedir`);
    const comanda = (await t.cajero.get(`/api/mesas/pedidos/${id}/comanda?item_ids=${pd.data.item_ids.join(',')}`)).data;
    assert.match(comanda, /Gómez/);
    assert.match(comanda, /Envío|ENVÍO/i);
    assert.ok((await t.cajero.get('/pedidos/datos')).data.some((p) => p.id === id), 'ya pedido: también en la pantalla Pedidos');
    lista = (await t.cajero.get('/api/mesas/llevar')).data;
    assert.equal(lista.find((p) => p.id === id).total, 9000, '2 panchos + envío');
    await t.cocinero.put(`/api/cocina/pedido/${id}/mover`, { desde: ['enviado'], destino: 'listo' });
    const c = await t.cajero.post(`/api/mesas/pedidos/${id}/pagos`, { metodo: 'efectivo', monto: 10000 });
    assert.equal(c.data.cerrada, true);
    assert.equal(c.data.vuelto, 1000);
    const f = t.db.get('SELECT total, envio FROM facturas WHERE id = ?', c.data.factura_id);
    assert.deepEqual([f.total, f.envio], [9000, 1000]);
    assert.ok(!(await t.cajero.get('/api/mesas/llevar')).data.some((p) => p.id === id), 'cobrado: ya no está en Mesas');
    assert.ok(t.db.get('SELECT entregado_at FROM pedidos WHERE id = ?', id).entregado_at, 'cobrado y listo = entregado');
});

test('mesas: pedido para retirar sin envío; se puede cancelar si no se hace', async () => {
    const r = await t.cajero.post('/api/mesas/llevar', { entrega: 'retiro', costo_envio: 500 });
    const id = r.data.id;
    const p = t.db.get('SELECT entrega, costo_envio, contacto FROM pedidos WHERE id = ?', id);
    assert.deepEqual([p.entrega, p.costo_envio, p.contacto], ['retiro', 0, 'Pedido'], 'retira: sin costo de envío');
    await t.cajero.put(`/api/mesas/llevar/${id}`, { entrega: 'retiro', nombre: 'Juan' });
    assert.equal(t.db.get('SELECT contacto FROM pedidos WHERE id = ?', id).contacto, 'Juan');
    await t.cajero.post(`/api/mesas/pedidos/${id}/items`, { producto_id: gaseosa, cantidad: 1 });
    assert.equal((await t.cajero.post(`/api/mesas/llevar/${id}/cancelar`)).status, 400, 'primero se cancelan los productos');
    const it = t.db.get('SELECT id FROM pedido_items WHERE pedido_id = ?', id).id;
    await t.cajero.del(`/api/mesas/items/${it}`);
    assert.equal((await t.cajero.post(`/api/mesas/llevar/${id}/cancelar`)).status, 200);
    assert.ok(!(await t.cajero.get('/api/mesas/llevar')).data.some((x) => x.id === id));
});

// ---------------------------------------------------------------- Pedidos desde la carta (QR) con clave de mesa
test('carta: sin activar no se puede pedir', async () => {
    const r = await t.anonimo.post('/carta/pedido', { mesa: '2', nombre: 'Gómez', items: [{ producto_id: pancho, cantidad: 1 }] });
    assert.equal(r.status, 403);
    assert.ok(!(await t.anonimo.get('/carta')).data.includes('Enviar pedido'));
});

test('carta: mesa libre → reservada con clave; ocupada → solo con la clave; el cajero acepta o rechaza', async () => {
    await t.admin.post('/carta-digital/guardar', { carta_activa: '1', carta_pedidos: '1', carta_estilo: 'clasico', carta_color_principal: '#F57C00' }, { form: true });
    assert.match((await t.anonimo.get('/carta')).data, /Enviar pedido/);
    const items = [{ producto_id: pancho, cantidad: 2, nota: 'sin mayonesa' }];
    assert.equal((await t.anonimo.post('/carta/pedido', { mesa: '99', nombre: 'Gómez', items })).status, 404, 'mesa que no existe');
    assert.equal((await t.anonimo.post('/carta/pedido', { mesa: '2', nombre: '', items })).status, 400, 'nombre obligatorio');
    assert.equal((await t.anonimo.post('/carta/pedido', { mesa: '', nombre: 'Gómez', items })).status, 400, 'mesa obligatoria');

    const r = await t.anonimo.post('/carta/pedido', { mesa: '2', nombre: 'Gómez', items });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.match(r.data.clave, /^\d{3}$/);
    const mesa2 = (await t.cajero.get('/api/mesas/listar')).data.find((m) => m.numero === '2');
    assert.deepEqual([mesa2.estado, mesa2.nombre, mesa2.clave, mesa2.carta_esperando], ['ocupada', 'Gómez', r.data.clave, 1], 'reservada mientras espera');

    // Otro que se equivoca de número: bloqueado
    const otro = await t.anonimo.post('/carta/pedido', { mesa: '2', nombre: 'Pérez', items });
    assert.equal(otro.status, 409);
    assert.equal(otro.data.necesita_clave, true);
    assert.match(otro.data.error, /ocupada/);
    const mal = await t.anonimo.post('/carta/pedido', { mesa: '2', nombre: 'Pérez', clave: r.data.clave === '000' ? '111' : '000', items });
    assert.equal(mal.status, 409, 'clave equivocada');
    // Otro de la misma mesa, con la clave: entra
    const ronda = await t.anonimo.post('/carta/pedido', { mesa: '2', nombre: 'Luz', clave: r.data.clave, items: [{ producto_id: gaseosa, cantidad: 1 }] });
    assert.equal(ronda.status, 201);

    // El cajero los ve y acepta el primero: va a la cocina
    const pend = (await t.cajero.get('/api/mesas/carta')).data;
    assert.equal(pend.length, 2);
    assert.equal(pend[0].items[0].nota, 'sin mayonesa');
    const ac = await t.cajero.post(`/api/mesas/carta/${r.data.id}/aceptar`);
    assert.equal(ac.status, 200);
    assert.equal(ac.data.item_ids.length, 1);
    assert.equal(t.db.get('SELECT estado FROM pedido_items WHERE id = ?', ac.data.item_ids[0]).estado, 'enviado');
    const comanda = (await t.cajero.get(`/mesas/pedidos/${ac.data.pedido_id}/comanda?item_ids=${ac.data.item_ids.join(',')}`)).data;
    assert.match(comanda, /Gómez/);
    assert.match(comanda, /sin mayonesa/);
    assert.equal((await t.anonimo.get(`/carta/pedido/${r.data.id}?clave=${r.data.clave}`)).data.estado, 'aceptado');
    assert.equal((await t.anonimo.get(`/carta/pedido/${r.data.id}?clave=999x`)).status, 404, 'sin la clave no se ve');
    assert.equal((await t.cajero.post(`/api/mesas/carta/${r.data.id}/aceptar`)).status, 409, 'no se acepta dos veces');

    // Rechaza la ronda: la mesa sigue ocupada (ya tiene productos)
    const re = await t.cajero.post(`/api/mesas/carta/${ronda.data.id}/rechazar`, { motivo: 'Se terminó la gaseosa' });
    assert.equal(re.data.libero, false);
    assert.equal((await t.anonimo.get(`/carta/pedido/${ronda.data.id}?clave=${r.data.clave}`)).data.motivo, 'Se terminó la gaseosa');
    assert.equal((await t.cajero.get('/api/mesas/listar')).data.find((m) => m.numero === '2').estado, 'ocupada');
});

test('carta: si se rechaza el único pedido de una mesa que estaba libre, la mesa vuelve a quedar libre', async () => {
    const r = await t.anonimo.post('/carta/pedido', { mesa: '4', nombre: 'Broma', items: [{ producto_id: pancho, cantidad: 1 }] });
    assert.equal(r.status, 201);
    assert.equal((await t.cajero.get('/api/mesas/listar')).data.find((m) => m.numero === '4').estado, 'ocupada');
    const re = await t.cajero.post(`/api/mesas/carta/${r.data.id}/rechazar`, {});
    assert.equal(re.data.libero, true);
    const m4 = (await t.cajero.get('/api/mesas/listar')).data.find((m) => m.numero === '4');
    assert.deepEqual([m4.estado, m4.nombre], ['libre', null]);
});

test('carta: la mesa que abrió el mozo también tiene clave, y al cobrarla la clave cambia', async () => {
    const id5 = (await t.cajero.get('/api/mesas/listar')).data.find((m) => m.numero === '5').id;
    const loc = (await t.cajero.get(`/mesas/mesa/${id5}?nombre=Gómez`)).headers.get('location');
    const pedidoId = Number(loc.split('/').pop());
    const clave = (await t.cajero.get('/api/mesas/listar')).data.find((m) => m.numero === '5').clave;
    assert.match(clave, /^\d{3}$/, 'el mozo la ve en la tarjeta');
    await t.cajero.post(`/api/mesas/pedidos/${pedidoId}/items`, { producto_id: gaseosa, cantidad: 1 });
    assert.match((await t.cajero.get(`/mesas/pedidos/${pedidoId}/tickets?cliente=1&cocina=0&precuenta=1`)).data, new RegExp(`clave de mesa <b[^>]*>${clave}`), 'y sale en la cuenta impresa');
    await t.cajero.del(`/api/mesas/items/${t.db.get('SELECT id FROM pedido_items WHERE pedido_id = ?', pedidoId).id}`);
    assert.equal((await t.anonimo.post('/carta/pedido', { mesa: '5', nombre: 'Gómez', items: [{ producto_id: pancho, cantidad: 1 }] })).status, 409);
    const ok = await t.anonimo.post('/carta/pedido', { mesa: '5', nombre: 'Gómez', clave, items: [{ producto_id: pancho, cantidad: 1 }] });
    assert.equal(ok.status, 201);
    await t.cajero.post(`/api/mesas/carta/${ok.data.id}/aceptar`);
    const fin = await t.cajero.post(`/api/mesas/pedidos/${pedidoId}/pagos`, { metodo: 'efectivo', monto: 4000 });
    assert.equal(fin.data.cerrada, true);
    const libre = await t.anonimo.post('/carta/pedido', { mesa: '5', nombre: 'Nuevos', items: [{ producto_id: gaseosa, cantidad: 1 }] });
    assert.equal(libre.status, 201, 'mesa cobrada = libre otra vez, sin clave vieja');
});

test('carta: "Mis pedidos" muestra lo de la mesa solo con la clave y se borra al cobrar', async () => {
    await t.admin.post('/carta-digital/guardar', { carta_activa: '1', carta_pedidos: '1', carta_estilo: 'clasico', carta_color_principal: '#F57C00' }, { form: true });
    const otroCelular = { headers: { 'X-Forwarded-For': '10.0.0.6' } };   // las pruebas de arriba ya usaron el límite de envíos de este equipo
    const r = await t.anonimo.post('/carta/pedido', { mesa: '6', nombre: 'Martina', items: [{ producto_id: pancho, cantidad: 2, nota: 'sin mayonesa' }] }, otroCelular);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const mal = await t.anonimo.get(`/carta/mi-mesa?mesa=6&clave=${r.data.clave === '000' ? '111' : '000'}`);
    assert.deepEqual(mal.data, { abierta: false }, 'con otra clave no se ve nada');
    let d = (await t.anonimo.get(`/carta/mi-mesa?mesa=6&clave=${r.data.clave}`)).data;
    assert.equal(d.abierta, true);
    assert.deepEqual([d.mesa, d.nombre, d.rondas.length, d.rondas[0].estado, d.total, d.esperando], ['6', 'Martina', 1, 'pendiente', 0, 8000]);
    assert.equal(d.rondas[0].items[0].nota, 'sin mayonesa');
    await t.cajero.post(`/api/mesas/carta/${r.data.id}/aceptar`);
    const pedidoId = t.db.get('SELECT pedido_id FROM carta_pedidos WHERE id = ?', r.data.id).pedido_id;
    await t.cajero.post(`/api/mesas/pedidos/${pedidoId}/items`, { items: [{ producto_id: gaseosa, cantidad: 1 }] });   // lo que carga el mozo también suma
    d = (await t.anonimo.get(`/carta/mi-mesa?mesa=6&clave=${r.data.clave}`)).data;
    assert.deepEqual([d.rondas[0].estado, d.esperando], ['aceptado', 0]);
    const total = d.total;
    assert.ok(total >= 8000, 'el total incluye lo confirmado');
    await t.cajero.post(`/api/mesas/pedidos/${pedidoId}/pagos`, { metodo: 'efectivo', monto: total });
    assert.deepEqual((await t.anonimo.get(`/carta/mi-mesa?mesa=6&clave=${r.data.clave}`)).data, { abierta: false }, 'cobrada: se borra');
});

test('carta: el aviso (ding y voz) se carga en las pantallas del personal, no en la cocina', async () => {
    await t.admin.post('/carta-digital/guardar', { carta_activa: '1', carta_pedidos: '1', carta_voz: '1', carta_estilo: 'clasico', carta_color_principal: '#F57C00' }, { form: true });
    const caja = (await t.cajero.get('/caja')).data;
    assert.match(caja, /aviso-carta\.js/);
    assert.match(caja, /"voz":true,"repetir":false/);
    assert.ok(!(await t.cocinero.get('/cocina')).data.includes('aviso-carta.js'), 'la cocina no');
    const a = await t.cajero.get('/api/mesas/carta');
    const b = await t.cajero.get('/api/mesas/carta', { headers: { 'If-None-Match': a.headers.get('etag') } });
    assert.equal(b.status, 304, 'consultar seguido no cuesta nada');
    await t.admin.post('/carta-digital/guardar', { carta_activa: '1', carta_pedidos: '', carta_estilo: 'clasico', carta_color_principal: '#F57C00' }, { form: true });
    assert.ok(!(await t.cajero.get('/caja')).data.includes('aviso-carta.js'), 'sin pedidos por carta, no hay aviso');
});

test('quitar lo ya pedido: una de tres gaseosas, con motivo, y queda anotado', async () => {
    await t.cajero.post('/api/mesas/crear', { numero: '77' });
    const mesa = (await t.cajero.get('/api/mesas/listar')).data.find((m) => m.numero === '77').id;
    const p = (await t.cajero.get(`/api/mesas/mesa/${mesa}?nombre=Gómez`)).data;
    const pedidoId = t.db.get(`SELECT id FROM pedidos WHERE mesa_id = ? AND estado = 'abierto'`, mesa).id;
    const it = (await t.cajero.post(`/api/mesas/pedidos/${pedidoId}/items`, { producto_id: gaseosa, cantidad: 3 })).data.id;
    await t.cajero.post(`/api/mesas/pedidos/${pedidoId}/pedir`);
    t.db.run(`UPDATE pedido_items SET estado = 'servido' WHERE id = ?`, it);   // sin cocina: ya entregado
    const url = `/api/mesas/items/${it}/quitar`;
    assert.equal((await t.cajero.put(url, { cantidad: 1, motivo: '' })).status, 400, 'sin motivo no se puede');
    assert.equal((await t.mesero.put(url, { cantidad: 1, motivo: 'Se cargó de más' })).status, 403, 'el mozo no tiene el permiso');
    assert.equal((await t.cajero.put(url, { cantidad: 4, motivo: 'Se cargó de más' })).status, 400, 'no más de los que hay');
    const r = await t.cajero.put(url, { cantidad: 1, motivo: 'El cliente lo cambió o no lo quiso' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.quedan, 2);
    const filas = t.db.all('SELECT cantidad, subtotal, estado, motivo FROM pedido_items WHERE pedido_id = ? ORDER BY id', pedidoId);
    assert.deepEqual(filas.map((f) => [f.cantidad, f.subtotal, f.estado]), [[2, 4000, 'servido'], [1, 2000, 'rechazado']]);
    assert.equal(filas[1].motivo, 'El cliente lo cambió o no lo quiso');
    const reg = t.db.get(`SELECT detalle FROM registro WHERE accion = 'producto_quitado' ORDER BY id DESC LIMIT 1`).detalle;
    assert.match(reg, /Mesa 77 \(Gómez\): quitó 1 × Gaseosa \(\$2\.000\)\. Motivo: El cliente lo cambió/);
    // las 2 que quedan, todas juntas
    assert.equal((await t.cajero.put(url, { motivo: 'Se cayó o se rompió' })).status, 200);
    assert.equal(t.db.get(`SELECT COUNT(*) AS n FROM pedido_items WHERE pedido_id = ? AND estado <> 'rechazado'`, pedidoId).n, 0);
    assert.equal((await t.cajero.put(url, { motivo: 'otra vez' })).status, 400, 'ya estaba quitado');
});

test('comanda de los mozos: va a la caja, se acepta o se rechaza, y el mozo se entera', async () => {
    const poner = async (m) => {
        const c = require('../lib/config').get();
        const r = await t.admin.post('/configuracion', { _tab: 'modo', secciones_enviado: '1', mod_mesas: '1', mod_pedidos: c.mod_pedidos ? '1' : '', cocina_modo: c.cocina_modo, mod_avisos: c.mod_avisos ? '1' : '', modo_trabajo: c.modo_trabajo, mozo_comanda: m }, { form: true });
        assert.ok(r.status < 400, `guardar ${r.status}`);
        assert.equal(require('../lib/config').get().mozo_comanda, m);
    };
    await t.admin.post('/api/mesas/crear', { numero: '88' });
    const mesa = (await t.cajero.get('/api/mesas/listar')).data.find((m) => m.numero === '88').id;
    await t.mesero.get(`/api/mesas/mesa/${mesa}?nombre=Rodríguez`);
    const pedidoId = t.db.get(`SELECT id FROM pedidos WHERE mesa_id = ? AND estado = 'abierto'`, mesa).id;
    const cargar = async (quien, cant) => { await quien.post(`/api/mesas/pedidos/${pedidoId}/items`, { producto_id: gaseosa, cantidad: cant }); return (await quien.post(`/api/mesas/pedidos/${pedidoId}/pedir`)).data; };

    // Como siempre: se imprime en el aparato del mozo
    await poner('aparato');
    let r = await cargar(t.mesero, 1);
    assert.equal(r.caja, undefined);
    assert.deepEqual((await t.cajero.get('/api/mesas/mozo')).data, []);

    // Llega a la caja para aceptar
    await poner('aceptar');
    r = await cargar(t.mesero, 2);
    assert.equal(r.caja, 'aceptar', 'el celular del mozo no imprime');
    let lista = (await t.cajero.get('/api/mesas/mozo')).data;
    assert.equal(lista.length, 1);
    assert.deepEqual([lista[0].mesa, lista[0].nombre, lista[0].items[0].cantidad, lista[0].total], ['88', 'Rodríguez', 2, 4000]);
    assert.equal((await t.cajero.get('/api/mesas/listar')).data.find((m) => m.id === mesa).mozo_esperando, 1, 'la mesa avisa que espera');
    assert.equal((await t.mesero.post(`/api/mesas/mozo/${lista[0].id}/aceptar`)).status, 403, 'el mozo no se lo acepta solo');
    const ok = (await t.cajero.post(`/api/mesas/mozo/${lista[0].id}/aceptar`)).data;
    assert.deepEqual([ok.pedido_id, ok.item_ids.length], [pedidoId, 1], 'devuelve qué imprimir');
    assert.equal((await t.cajero.post(`/api/mesas/mozo/${lista[0].id}/aceptar`)).status, 409, 'no se imprime dos veces');
    assert.deepEqual((await t.cajero.get('/api/mesas/mozo')).data, []);

    // Rechazo: sale de la cuenta, queda anotado y el mozo lo ve una vez
    r = await cargar(t.mesero, 3);
    lista = (await t.cajero.get('/api/mesas/mozo')).data;
    assert.equal((await t.cajero.post(`/api/mesas/mozo/${lista[0].id}/rechazar`, { motivo: '' })).status, 400, 'pide el motivo');
    assert.equal((await t.cajero.post(`/api/mesas/mozo/${lista[0].id}/rechazar`, { motivo: 'No hay más gaseosa' })).status, 200);
    assert.equal(t.db.get(`SELECT estado FROM pedido_items WHERE id = ?`, r.item_ids[0]).estado, 'rechazado');
    const vio = (await t.mesero.get('/api/mesas/mozo/rechazos')).data;
    assert.deepEqual([vio.length, vio[0].mesa, vio[0].motivo], [1, '88', 'No hay más gaseosa']);
    assert.deepEqual((await t.mesero.get('/api/mesas/mozo/rechazos')).data, [], 'ya lo vio');
    assert.match(t.db.get(`SELECT detalle FROM registro WHERE accion = 'mozo_pedido_rechazado' ORDER BY id DESC LIMIT 1`).detalle, /Mesa 88.*No hay más gaseosa/);

    // Lo que pide el cajero se imprime en su aparato como siempre
    r = await cargar(t.cajero, 1);
    assert.equal(r.caja, undefined);
    assert.deepEqual((await t.cajero.get('/api/mesas/mozo')).data, []);
    await poner('aparato');
});
