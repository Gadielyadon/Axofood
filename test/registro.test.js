'use strict';
// Registro de acciones: queda anotado quién cambió qué, solo el administrador lo ve y no se puede alterar.
const test = require('node:test');
const assert = require('node:assert/strict');
const { arrancar, producto, vender } = require('../test-support/app');

let t;
test.before(async () => { t = await arrancar(); });
test.after(() => t.cerrar());

const ultimo = (accion) => t.db.get('SELECT usuario, detalle, entidad, entidad_id FROM registro WHERE accion = ? ORDER BY id DESC LIMIT 1', accion);

test('usuarios: alta, cambios, clave y baja', async () => {
    const r = await t.admin.post('/api/usuarios', { usuario: 'pedro', nombre: 'Pedro', rol: 'mesero', password: 'clave-1234' });
    assert.equal(ultimo('usuario_creado').detalle, 'pedro (mesero)');
    const id = r.data.id;
    await t.admin.put(`/api/usuarios/${id}`, { usuario: 'pedro', nombre: 'Pedro', rol: 'cajero', activo: 0 });
    assert.equal(ultimo('usuario_modificado').detalle, 'pedro: rol mesero → cajero, desactivado');
    await t.admin.put(`/api/usuarios/${id}/password`, { password: 'otra-clave-5' });
    assert.equal(ultimo('clave_cambiada').detalle, 'pedro');
    await t.admin.del(`/api/usuarios/${id}`);
    assert.equal(ultimo('usuario_eliminado').detalle, 'pedro');
    assert.equal(ultimo('usuario_eliminado').usuario, 'Dueño', 'queda quién lo hizo');
});

test('productos: se anota el cambio de precio y de costo con el valor anterior', async () => {
    const id = await producto(t.admin, 'P1', 'Pizza', 5000);
    assert.match(ultimo('producto_creado').detalle, /P1 · Pizza · precio \$5000/);
    await t.admin.put(`/api/productos/${id}`, { codigo: 'P1', nombre: 'Pizza', precio_unidad: 5500, costo: 2000 });
    assert.equal(ultimo('producto_modificado').detalle, 'P1 · Pizza: precio $5000 → $5500, costo $0 → $2000');
    await t.admin.put(`/api/productos/${id}`, { codigo: 'P1', nombre: 'Pizza grande', precio_unidad: 5500, costo: 2000 });
    assert.match(ultimo('producto_modificado').detalle, /nombre "Pizza" → "Pizza grande"/);
    const otro = await producto(t.admin, 'P9', 'Temporal', 100);
    await t.admin.del(`/api/productos/${otro}`);
    assert.equal(ultimo('producto_eliminado').detalle, 'P9 · Temporal');
});

test('ventas con descuento, mesas, configuración y medios de pago', async () => {
    const p = t.db.get("SELECT id FROM productos WHERE codigo = 'P1'").id;
    const v = (await vender(t.admin, [{ producto_id: p, cantidad: 1 }], { descuento: { pct: 10 } })).data;
    assert.match(ultimo('descuento').detalle, new RegExp(`Venta N° ${v.factura_id}: descuento 10 % \\(−\\$550\\) sobre \\$5500`));

    await t.admin.post('/api/mesas/crear', { numero: '9' });
    assert.equal(ultimo('mesa_creada').detalle, 'Mesa 9');
    const mesa = t.db.get("SELECT id FROM mesas WHERE numero = '9'").id;
    await t.admin.del(`/api/mesas/${mesa}`);
    assert.equal(ultimo('mesa_eliminada').detalle, 'Mesa 9');

    await t.admin.post('/configuracion', { _tab: 'modo', modo_trabajo: 'mostrador', ticket_cliente: '1' }, { form: true });
    assert.match(ultimo('configuracion_guardada').detalle, /Forma de trabajo \(modo mostrador\)/);
    await t.admin.post('/configuracion/medios-pago', { medios: t.db.all('SELECT * FROM medios_pago').map((m) => ({ id: m.id, nombre: m.nombre, activo: m.activo, icono: m.icono })) });
    assert.ok(ultimo('medios_pago_guardados'));
});

test('intentos de ingreso bloqueados', async () => {
    const atacante = t.nuevo();
    for (let i = 0; i < 8; i++) await atacante.login('ana', 'mala-clave');
    const e = ultimo('login_bloqueado');
    assert.match(e.detalle, /Demasiados intentos con el usuario "ana"/);
    assert.equal(e.usuario, 'sistema');
});

test('pantalla: solo el administrador, con filtros y paginación', async () => {
    for (const cli of [t.cajero, t.mesero, t.cocinero]) assert.equal((await cli.get('/registro')).status, 403);
    assert.equal((await t.cajero.get('/registro/datos')).status, 403);
    assert.match((await t.admin.get('/registro')).data, /Registro de acciones/);

    const todo = (await t.admin.get('/registro/datos')).data;
    assert.ok(todo.total >= 12);
    assert.ok(todo.usuarios.includes('Dueño') && todo.usuarios.includes('sistema'));
    assert.ok(todo.acciones.includes('producto_modificado'));
    assert.equal(todo.filas[0].id > todo.filas[1].id, true, 'lo más nuevo primero');

    assert.ok((await t.admin.get('/registro/datos?accion=usuario_eliminado')).data.filas.every((f) => f.accion === 'usuario_eliminado'));
    assert.equal((await t.admin.get('/registro/datos?usuario=sistema')).data.filas.every((f) => f.usuario === 'sistema'), true);
    assert.ok((await t.admin.get('/registro/datos?q=Pizza')).data.total >= 3);
    const hoy = t.db.ahoraLocal().slice(0, 10);
    assert.equal((await t.admin.get(`/registro/datos?desde=${hoy}&hasta=${hoy}`)).data.total, todo.total);
    assert.equal((await t.admin.get('/registro/datos?desde=2000-01-01&hasta=2000-01-02')).data.total, 0);
    assert.equal((await t.admin.get('/registro/datos?pagina=2')).data.pagina, 2);
});

test('el registro no se puede modificar ni borrar desde el sistema', async () => {
    for (const [m, u] of [['post', '/registro'], ['put', '/registro/1'], ['del', '/registro/1'], ['del', '/registro']]) {
        const r = await t.admin[m](u, {});
        assert.ok([404, 405].includes(r.status), `${m} ${u} → ${r.status}`);
    }
});
