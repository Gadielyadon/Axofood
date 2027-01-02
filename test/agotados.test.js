'use strict';
// Agotados: a mano (hasta mañana o hasta volver a activarlo), y una sola forma de controlar el stock por producto.
const test = require('node:test');
const assert = require('node:assert/strict');
const { arrancar, producto, vender } = require('../test-support/app');

let t, burger, coca;
test.before(async () => {
    t = await arrancar();
    burger = await producto(t.admin, 'H1', 'Hamburguesa triple', 9000);
    coca = await producto(t.admin, 'C1', 'Coca 500', 2000);
    await t.admin.post('/configuracion', { _tab: 'modo', secciones_enviado: '1', mod_mesas: '1', mod_pedidos: '1', cocina_modo: 'comanda', modo_trabajo: 'mostrador' }, { form: true });
});
test.after(() => t.cerrar());

test('marcar agotado: solo cajero y administrador; se ve en el mapa y queda en el Registro', async () => {
    assert.equal((await t.mesero.post(`/api/agotados/${burger}`, { hasta: 'manana' })).status, 403, 'el mozo no');
    const r = await t.cajero.post(`/api/agotados/${burger}`, { hasta: 'manana' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.match(r.data.hasta, / 06:00:00$/, 'vuelve solo a las 6 de la mañana');
    const m = (await t.mesero.get('/api/agotados')).data;
    assert.equal(m[burger].agotado, 'manana', 'el mozo lo ve');
    assert.deepEqual((await t.cajero.get('/api/agotados/lista')).data.map((p) => p.nombre), ['Hamburguesa triple']);
    assert.match(t.db.get(`SELECT detalle FROM registro WHERE accion = 'producto_agotado' ORDER BY id DESC LIMIT 1`).detalle, /Hamburguesa triple: agotado hasta mañana/);
});

test('lo agotado no se puede cargar en la Caja, en una mesa ni en la carta (lo de sin internet entra igual)', async () => {
    const v = await vender(t.cajero, [{ producto_id: burger, cantidad: 1 }]);
    assert.equal(v.status, 409);
    assert.match(v.data.error || v.data.message, /Hamburguesa triple está agotado/);
    assert.equal((await vender(t.cajero, [{ producto_id: coca, cantidad: 1 }])).status, 201, 'lo demás se vende');
    const off = await t.cajero.post('/api/mesas/venta-rapida', { items: [{ producto_id: burger, cantidad: 1 }], forma_pago: 'efectivo', clave: 'agotado-offline-000001', sin_internet: { hace_ms: 60000, numero: 'A9', vendedor: 'Caja' } });
    assert.equal(off.status, 201, 'una venta ya cobrada sin internet no se rechaza');

    await t.admin.post('/api/mesas/crear', { numero: '31' });
    const mesa = (await t.cajero.get('/api/mesas/listar')).data.find((x) => x.numero === '31').id;
    await t.cajero.get(`/api/mesas/mesa/${mesa}`);
    const pedidoId = t.db.get(`SELECT id FROM pedidos WHERE mesa_id = ? AND estado = 'abierto'`, mesa).id;
    assert.equal((await t.mesero.post(`/api/mesas/pedidos/${pedidoId}/items`, { producto_id: burger, cantidad: 1 })).status, 409, 'en la mesa tampoco');
    assert.equal((await t.mesero.post(`/api/mesas/pedidos/${pedidoId}/items`, { producto_id: coca, cantidad: 1 })).status, 201);

    await t.admin.post('/carta-digital/guardar', { carta_activa: '1', carta_pedidos: '1', carta_estilo: 'clasico', carta_color_principal: '#F57C00' }, { form: true });
    const carta = (await t.anonimo.get('/carta')).data;
    assert.match(carta, /class="item agotado"[^>]*data-nombre="Hamburguesa triple"/, 'en la carta sale en gris');
    const otro = { headers: { 'X-Forwarded-For': '10.0.0.31' } };
    const cp = await t.anonimo.post('/carta/pedido', { mesa: '31', nombre: 'Gómez', items: [{ producto_id: burger, cantidad: 1 }] }, otro);
    assert.equal(cp.status, 409, 'desde la carta tampoco');

    await t.admin.post('/carta-digital/guardar', { carta_activa: '1', carta_pedidos: '1', carta_estilo: 'clasico', carta_color_principal: '#F57C00', carta_agotados: 'ocultar' }, { form: true });
    assert.doesNotMatch((await t.anonimo.get('/carta')).data, /Hamburguesa triple/, 'o no se muestra, si así se eligió');
    await t.admin.post('/carta-digital/guardar', { carta_activa: '1', carta_pedidos: '1', carta_estilo: 'clasico', carta_color_principal: '#F57C00', carta_agotados: 'gris' }, { form: true });
});

test('"hasta mañana" vuelve solo al día siguiente; "hasta que lo active" no', async () => {
    const real = t.db.ahoraLocal;
    try {
        const manana = t.db.get('SELECT agotado_hasta AS h FROM productos WHERE id = ?', burger).h;
        t.db.ahoraLocal = () => manana.replace('06:00:00', '05:59:00');
        assert.equal(require('../lib/agotados').esta(burger), true, 'a las 5:59 sigue agotado');
        t.db.ahoraLocal = () => manana.replace('06:00:00', '06:00:01');
        assert.equal(require('../lib/agotados').esta(burger), false, 'a las 6 vuelve');
    } finally { t.db.ahoraLocal = real; }
    await t.admin.post(`/api/agotados/${coca}`, { hasta: 'manual' });
    const real2 = t.db.ahoraLocal;
    try {
        t.db.ahoraLocal = () => '2099-01-01 12:00:00';
        assert.equal(require('../lib/agotados').esta(coca), true, 'sigue agotado hasta que alguien lo active');
    } finally { t.db.ahoraLocal = real2; }
    assert.equal((await t.cajero.del(`/api/agotados/${coca}`)).status, 200);
    assert.equal((await vender(t.cajero, [{ producto_id: coca, cantidad: 1 }])).status, 201, 'activado, se vende');
    assert.match(t.db.get(`SELECT detalle FROM registro WHERE accion = 'producto_activado' ORDER BY id DESC LIMIT 1`).detalle, /Coca 500: se volvió a activar/);
    await t.cajero.del(`/api/agotados/${burger}`);
});

test('stock: cada producto se controla de una sola forma (unidades o insumos, no las dos)', async () => {
    const pan = (await t.admin.post('/stock/insumos', { nombre: 'Pan de hamburguesa', stock: 10, stock_minimo: 2 })).data.id
        ?? t.db.get(`SELECT id FROM productos WHERE nombre = 'Pan de hamburguesa'`).id;
    await t.admin.put(`/stock/${burger}`, { controla_stock: 1 });
    assert.equal(t.db.get('SELECT controla_stock AS c FROM productos WHERE id = ?', burger).c, 1);
    await t.admin.put('/stock/receta', { productos: [burger], lineas: [{ insumo_id: pan, cantidad: 1 }] });
    assert.equal(t.db.get('SELECT controla_stock AS c FROM productos WHERE id = ?', burger).c, 0, 'con insumos deja de contar unidades');
    await t.admin.put(`/stock/${burger}`, { controla_stock: 1 });
    assert.equal(t.db.get('SELECT COUNT(*) AS n FROM producto_receta WHERE producto_id = ?', burger).n, 0, 'contando unidades, deja los insumos');
    await t.admin.put(`/stock/${burger}`, { controla_stock: 0 });
    // Sin stock del insumo: la hamburguesa queda agotada sola
    await t.admin.put('/stock/receta', { productos: [burger], lineas: [{ insumo_id: pan, cantidad: 1 }] });
    await t.admin.post(`/stock/${pan}/mover`, { tipo: 'ajuste', cantidad: 0, motivo: 'conteo' });
    assert.equal((await t.cajero.get('/api/agotados')).data[burger].agotado, 'stock');
});
