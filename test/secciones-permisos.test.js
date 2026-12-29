'use strict';
// Forma de trabajo por secciones y permisos por usuario.
const test = require('node:test');
const assert = require('node:assert/strict');
const { arrancar, producto, vender } = require('../test-support/app');

let t, pancho;
const secciones = (campos) => t.admin.post('/configuracion', { _tab: 'modo', secciones_enviado: '1', cocina_enviado: '1', caja_enviado: '1', modo_trabajo: 'mostrador', ...campos }, { form: true });
const menu = (html) => [...html.matchAll(/class="axo-nav axo-lado"[\s\S]*?<\/nav>/g)].map((m) => [...m[0].matchAll(/data-nav="([a-z]+)"/g)].map((x) => x[1]))[0] || [];

test.before(async () => {
    t = await arrancar();
    pancho = await producto(t.admin, 'P1', 'Pancho', 4000);
});
test.after(() => t.cerrar());

test('plantilla "Mostrador con mesas" sin pantalla de cocina: todo queda terminado al vender', async () => {
    await secciones({ mod_mesas: '1', mod_pedidos: '', mod_avisos: '1', cocina_modo: 'comanda' });
    const c = t.db.get('SELECT mod_mesas, mod_pedidos, mod_avisos, cocina_modo FROM configuracion');
    assert.deepEqual({ ...c }, { mod_mesas: 1, mod_pedidos: 0, mod_avisos: 0, cocina_modo: 'comanda' }, 'sin cocina no hay llamador');
    const v = await vender(t.cajero, [{ producto_id: pancho, cantidad: 1 }]);
    assert.equal(t.db.get('SELECT estado FROM pedido_items WHERE pedido_id = ?', v.data.pedido_id).estado, 'servido', 'no queda nada colgado en cocina');
    assert.equal((await t.cajero.get('/api/cocina/cola')).data.length, 0);
    const ticket = (await t.cajero.get(`/mesas/pedidos/${v.data.pedido_id}/tickets?cliente=1&cocina=0`)).data;
    assert.ok(!/Retirá tu pedido/.test(ticket), 'sin llamador, el ticket no habla de la pantalla');

    const caja = (await t.cajero.get('/caja')).data;
    assert.deepEqual(menu(caja), ['caja', 'mesas', 'ventas', 'cierre', 'ayuda'], 'menú corto: sin Pedidos, Cocina ni Avisos');
    assert.ok(!caja.includes('data-servicio="pedido"'), 'la Caja no muestra "Pedido"');
    assert.equal((await t.cajero.get('/pedidos')).status, 403);
    assert.equal((await t.cajero.get('/cocina')).status, 403);
    assert.equal((await t.cajero.get('/api/mesas/listar')).status, 200, 'Mesas sí');
});

test('plantilla "Rotisería": sin Mesas nadie entra a Mesas, ni siquiera el administrador', async () => {
    await secciones({ mod_mesas: '', mod_pedidos: '1', mod_avisos: '1', cocina_modo: 'manual' });
    assert.equal((await t.admin.get('/mesas')).status, 403);
    assert.equal((await t.cajero.get('/api/mesas/listar')).status, 403);
    assert.equal((await vender(t.cajero, [{ producto_id: pancho, cantidad: 1 }])).status, 201, 'la venta de la Caja sigue');
    const caja = (await t.cajero.get('/caja')).data;
    assert.deepEqual(menu(caja), ['caja', 'pedidos', 'cocina', 'avisos', 'ventas', 'cierre', 'ayuda']);
    assert.match(caja, /data-servicio="pedido"/);
    // "Pedir desde la carta" necesita Mesas
    await t.admin.post('/carta-digital/guardar', { carta_activa: '1', carta_pedidos: '1', carta_estilo: 'clasico', carta_color_principal: '#F57C00' }, { form: true });
    assert.equal((await t.anonimo.post('/carta/pedido', { mesa: '1', nombre: 'X', items: [{ producto_id: pancho, cantidad: 1 }] })).status, 403);
});

test('usuarios: se tilda a qué secciones entra cada uno', async () => {
    await secciones({ mod_mesas: '1', mod_pedidos: '1', mod_avisos: '', cocina_modo: 'comanda' });
    const r = await t.admin.post('/api/usuarios', { usuario: 'lucia', nombre: 'Lucía', rol: 'cajero', password: 'clave-1234', permisos: ['caja', 'ventas_todas', 'productos'] });
    assert.equal(r.status, 201);
    const lucia = t.nuevo();
    assert.equal((await lucia.login('lucia', 'clave-1234')).status, 302);
    assert.equal((await lucia.get('/caja')).status, 200);
    assert.equal((await lucia.get('/productos')).status, 200, 'tildado: productos');
    assert.equal((await lucia.get('/ventas/export')).status, 200, 'tildado: todas las ventas');
    assert.equal((await lucia.get('/api/mesas/listar')).status, 403, 'no tildado: mesas');
    assert.equal((await lucia.get('/cierre')).status, 200, 'la Caja abre y cierra el turno');
    assert.equal((await lucia.get('/api/usuarios/listar')).status, 403, 'Usuarios es solo del administrador');
    assert.equal((await lucia.get('/configuracion')).status, 403);
    const lista = (await t.admin.get('/api/usuarios/listar')).data;
    assert.deepEqual(lista.find((u) => u.usuario === 'lucia').permisos, ['caja', 'ventas_todas', 'productos']);

    // Cambiarle las secciones la saca de la sesión: vuelve a entrar con lo nuevo
    const id = lista.find((u) => u.usuario === 'lucia').id;
    await t.admin.put(`/api/usuarios/${id}`, { usuario: 'lucia', nombre: 'Lucía', rol: 'cajero', activo: 1, permisos: ['mesas'] });
    assert.equal((await lucia.get('/caja')).status, 302, 'sesión cerrada');
    await lucia.login('lucia', 'clave-1234');
    assert.equal((await lucia.get('/')).headers.get('location'), '/mesas', 'entra a lo primero que puede usar');
    assert.equal((await lucia.get('/caja')).status, 403);

    // Un mozo con lo de siempre, y la pantalla de Usuarios ofrece los cuatro roles
    const html = (await t.admin.get('/usuarios')).data;
    for (const r2 of ['administrador', 'cajero', 'mesero', 'cocinero']) assert.match(html, new RegExp(`value="${r2}"`));
    assert.equal((await t.admin.post('/api/usuarios', { usuario: 'mozo2', rol: 'mesero', password: 'clave-1234' })).status, 201);
    assert.deepEqual((await t.admin.get('/api/usuarios/listar')).data.find((u) => u.usuario === 'mozo2').permisos, ['mesas', 'cocina'], 'sin tildar: las del rol');
});

test('armar las mesas: el cajero puede de entrada; sin la tilde, no', async () => {
    await secciones({ mod_mesas: '1', mod_pedidos: '1', cocina_modo: 'pantalla', mod_avisos: '1' });
    const r = await t.cajero.post('/api/mesas/crear-varias', { desde: 91, hasta: 92 });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal((await t.cajero.get('/mesas')).data.includes('id="btnVariasMesas"'), true, 've "Crear varias mesas"');
    const id = (await t.cajero.get('/api/mesas/listar')).data.find((m) => m.numero === '91').id;
    assert.equal((await t.cajero.put(`/api/mesas/${id}`, { numero: '91 Ventana' })).status, 200, 'le cambia el nombre');
    assert.equal((await t.cajero.del(`/api/mesas/${id}`)).status, 200, 'la borra');
    const u = await t.admin.post('/api/usuarios', { usuario: 'pablo', nombre: 'Pablo', rol: 'cajero', password: 'clave-1234', permisos: ['caja', 'mesas'] });
    assert.equal(u.status, 201);
    const pablo = t.nuevo();
    await pablo.login('pablo', 'clave-1234');
    assert.equal((await pablo.post('/api/mesas/crear', { numero: '95' })).status, 403, 'sin "Armar las mesas" no crea');
    const html = (await pablo.get('/mesas')).data;
    assert.equal(html.includes('id="btnNuevaMesa"'), false, 'y no ve el botón');
    assert.equal((await t.mesero.post('/api/mesas/crear', { numero: '96' })).status, 403, 'el mozo tampoco');
});
