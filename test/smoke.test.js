'use strict';
// Prueba de punta a punta: levanta el sistema con una base temporal y recorre los flujos reales.
// Ejecutar con: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'axofood-test-'));
process.env.SESSION_SECRET = 'secreto-de-prueba';

const { iniciar } = require('../server');
const db = require('../db');

let server;
let base;

// Cliente HTTP mínimo con cookies (una "sesión de navegador" por instancia)
function cliente() {
    let cookie = '';
    async function pedir(metodo, url, cuerpo, extra = {}) {
        const headers = { ...(cookie ? { cookie } : {}), ...(extra.headers || {}) };
        let body;
        if (cuerpo instanceof FormData) body = cuerpo;
        else if (cuerpo && extra.form) { body = new URLSearchParams(cuerpo); }
        else if (cuerpo !== undefined) { body = JSON.stringify(cuerpo); headers['content-type'] = 'application/json'; }
        const r = await fetch(base + url, { method: metodo, headers, body, redirect: 'manual' });
        const sc = r.headers.getSetCookie?.() || [];
        if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
        const tipo = r.headers.get('content-type') || '';
        const data = tipo.includes('json') ? await r.json() : tipo.includes('text') || tipo.includes('html') ? await r.text() : Buffer.from(await r.arrayBuffer());
        return { status: r.status, data, headers: r.headers };
    }
    return {
        get: (u, e) => pedir('GET', u, undefined, e),
        post: (u, b, e) => pedir('POST', u, b, e),
        put: (u, b, e) => pedir('PUT', u, b, e),
        del: (u, b, e) => pedir('DELETE', u, b, e),
        login: (usuario, password) => pedir('POST', '/login', { usuario, password }, { form: true }),
    };
}

const admin = cliente();
const mesero = cliente();
const cocinero = cliente();
const anonimo = cliente();
const moverPedido = (cli, id, desde, destino) => cli.put(`/api/cocina/pedido/${id}/mover`, { desde, destino });

test.before(async () => {
    server = await iniciar(0);
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.close(); db.close(); });

test('primer uso: sin usuarios redirige a /setup y no hay admin por defecto', async () => {
    const r = await anonimo.get('/login');
    assert.equal(r.status, 302);
    assert.match(r.headers.get('location'), /setup/);
    assert.equal(db.get('SELECT COUNT(*) AS n FROM usuarios').n, 0);
    assert.equal((await anonimo.login('admin', 'admin123')).status, 401);
});

test('setup crea el administrador (contraseña mínima) y luego se bloquea', async () => {
    assert.equal((await anonimo.post('/setup', { usuario: 'dueño', nombre: 'Dueño', password: '123', password2: '123' }, { form: true })).status, 400);
    assert.equal((await anonimo.post('/setup', { usuario: 'dueño', nombre: 'Dueño', password: 'clave-segura', password2: 'clave-segura' }, { form: true })).status, 302);
    assert.equal((await anonimo.get('/setup')).status, 302);
    const r = await admin.login('dueño', 'clave-segura');
    assert.equal(r.status, 302);
    const inicio = await admin.get('/');
    assert.equal(inicio.status, 302);
    assert.equal(inicio.headers.get('location'), '/dashboard', 'el administrador entra al Dashboard');
    assert.equal((await admin.get('/dashboard')).status, 200);
});

test('el administrador crea usuarios; los roles se aplican', async () => {
    assert.equal((await admin.post('/api/usuarios', { usuario: 'ana', nombre: 'Ana', rol: 'mesero', password: 'ana-1234' })).status, 201);
    assert.equal((await admin.post('/api/usuarios', { usuario: 'ANA', nombre: 'x', rol: 'mesero', password: 'ana-1234' })).status, 409);
    assert.equal((await admin.post('/api/usuarios', { usuario: 'coco', nombre: 'Coco', rol: 'cocinero', password: 'coco-1234' })).status, 201);
    assert.equal((await mesero.login('ana', 'ana-1234')).status, 302);
    assert.equal((await cocinero.login('coco', 'coco-1234')).status, 302);
    assert.equal((await mesero.get('/api/usuarios/listar')).status, 403);
    assert.equal((await mesero.get('/ventas')).status, 403);
    assert.equal((await mesero.get('/caja')).status, 403, 'la caja es del administrador');
    assert.equal((await cocinero.get('/api/mesas/listar')).status, 403);
    assert.equal((await anonimo.get('/api/mesas/listar')).status, 401);
});

let pizza; let gaseosa;
test('productos: alta, duplicado, permisos del mesero y opciones (hijos-items)', async () => {
    let r = await admin.post('/api/productos', { codigo: 'P1', nombre: 'Pizza', precio_unidad: 5000 });
    assert.equal(r.status, 201); pizza = r.data.id;
    r = await admin.post('/api/productos', { codigo: 'P2', nombre: 'Gaseosa', precio_unidad: 1500 });
    gaseosa = r.data.id;
    assert.equal((await admin.post('/api/productos', { codigo: 'P1', nombre: 'Otra', precio_unidad: 1 })).status, 409);

    // El mesero puede consultar pero NO modificar
    assert.equal((await mesero.get('/api/productos/buscar?q=piz')).data[0].nombre, 'Pizza');
    assert.equal((await mesero.post('/api/productos', { codigo: 'X', nombre: 'X', precio_unidad: 1 })).status, 403);
    assert.equal((await mesero.put(`/api/productos/${pizza}`, { codigo: 'P1', nombre: 'Pizza', precio_unidad: 1 })).status, 403);
    assert.equal((await mesero.del(`/api/productos/${pizza}`)).status, 403);
    assert.equal((await mesero.post('/api/productos/importar', {})).status, 403);

    // Antes fallaba (INSERT IGNORE de MySQL): ahora funciona
    assert.equal((await admin.post(`/api/productos/${pizza}/hijos-items`, { nombre: 'Muzzarella' })).status, 201);
    assert.equal((await mesero.get(`/api/productos/${pizza}/hijos-items`)).data.length, 1);
});

test('imágenes: SVG rechazado, PNG aceptado y servido con cache', async () => {
    const fd = new FormData();
    fd.append('codigo', 'IMG'); fd.append('nombre', 'Con foto'); fd.append('precio_unidad', '100');
    fd.append('imagen', new Blob(['<svg onload="alert(1)"></svg>'], { type: 'image/svg+xml' }), 'x.svg');
    assert.equal((await admin.post('/api/productos', fd)).status, 400);

    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const fd2 = new FormData();
    fd2.append('codigo', 'IMG'); fd2.append('nombre', 'Con foto'); fd2.append('precio_unidad', '100');
    fd2.append('imagen', new Blob([png], { type: 'image/png' }), 'x.PNG');
    const c = await admin.post('/api/productos', fd2);
    assert.equal(c.status, 201);
    const img = await anonimo.get(`/carta/producto/${c.data.id}/imagen`);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/png');
    const etag = img.headers.get('etag');
    assert.equal((await anonimo.get(`/carta/producto/${c.data.id}/imagen`, { headers: { 'if-none-match': etag } })).status, 304);
});

let mesaId; let pedidoId; let itemId;
test('pedido de mesa: el precio sale de la base aunque el navegador mande otro', async () => {
    assert.equal((await admin.post('/api/mesas/crear', { numero: '1' })).status, 201);
    assert.equal((await mesero.post('/api/mesas/crear', { numero: '2' })).status, 403);
    mesaId = (await mesero.get('/api/mesas/listar')).data.find((m) => m.numero === '1').id;

    const ab = await mesero.post('/api/mesas/abrir', { mesa_id: mesaId });
    assert.equal(ab.status, 201);
    pedidoId = ab.data.pedido.id;
    assert.equal((await mesero.post('/api/mesas/abrir', { mesa_id: mesaId })).data.pedido.id, pedidoId, 'reutiliza el pedido abierto');

    const it = await mesero.post(`/api/mesas/pedidos/${pedidoId}/items`, { producto_id: pizza, cantidad: 2, precio: 1, precio_unitario: 1, nota: 'sin cebolla' });
    assert.equal(it.status, 201);
    itemId = it.data.id;
    const ped = (await mesero.get(`/api/mesas/pedidos/${pedidoId}`)).data;
    assert.equal(ped.items[0].precio_unitario, 5000);
    assert.equal(ped.items[0].subtotal, 10000);
    assert.equal((await mesero.post(`/api/mesas/pedidos/${pedidoId}/items`, { producto_id: pizza, cantidad: -1 })).status, 400);
    assert.equal((await mesero.post(`/api/mesas/pedidos/${pedidoId}/items`, { producto_id: 99999, cantidad: 1 })).status, 404);
});

test('mesas: el estado "ocupada" se calcula y la pantalla consulta con 304', async () => {
    let l = await mesero.get('/api/mesas/listar');
    assert.equal(l.data.find((m) => m.id === mesaId).estado, 'ocupada');
    const etag = l.headers.get('etag');
    assert.equal((await mesero.get('/api/mesas/listar', { headers: { 'if-none-match': etag } })).status, 304, 'sin cambios → 304');
    await mesero.post(`/api/mesas/pedidos/${pedidoId}/items`, { producto_id: gaseosa, cantidad: 1 });
    assert.equal((await mesero.get('/api/mesas/listar', { headers: { 'if-none-match': etag } })).status, 200, 'con cambios → datos nuevos');
});

test('cocina: flujo enviado → preparando → listo → entregado y permisos', async () => {
    assert.equal((await mesero.post(`/api/mesas/pedidos/${pedidoId}/pedir`)).data.item_ids.length, 2, 'Pedir manda todo lo nuevo junto');
    assert.equal((await mesero.put(`/api/mesas/items/${itemId}`, { cantidad: 3 })).status, 400, 'ya enviado: no se edita');
    const cola = await cocinero.get('/api/cocina/cola');
    assert.equal(cola.data.length, 2);
    assert.equal((await moverPedido(mesero, pedidoId, ['enviado'], 'preparando')).status, 403);
    assert.equal((await moverPedido(cocinero, pedidoId, ['enviado'], 'preparando')).status, 200);
    assert.equal((await moverPedido(cocinero, pedidoId, ['preparando'], 'listo')).status, 200);
    assert.deepEqual((await anonimo.get('/avisos/listos')).data, [pedidoId]);
    assert.equal((await mesero.put(`/api/mesas/items/${itemId}/estado`, { estado: 'preparando' })).status, 403);
    assert.equal((await mesero.put(`/api/mesas/items/${itemId}/estado`, { estado: 'servido' })).status, 200);
    assert.equal((await cocinero.get('/api/cocina/entregados')).data.length, 1);
});

test('XSS: una nota con </script> no rompe la pantalla de cocina', async () => {
    const it = await mesero.post(`/api/mesas/pedidos/${pedidoId}/items`, { producto_id: gaseosa, cantidad: 1, nota: '</script><script>alert(1)</script>' });
    await mesero.post(`/api/mesas/pedidos/${pedidoId}/pedir`);
    const html = (await cocinero.get('/cocina')).data;
    assert.ok(!html.includes('</script><script>alert(1)'), 'la nota no puede cerrar el script');
    assert.ok(html.includes('\\u003c/script'));
    await mesero.put(`/api/mesas/items/${it.data.id}/cancelar`);
});

let facturaId;
test('cobrar la mesa: total desde la base, vuelto descontado del efectivo y sin doble cobro', async () => {
    const url = `/api/mesas/pedidos/${pedidoId}/pagos`;
    assert.equal((await mesero.post(url, { metodo: 'tarjeta', monto: 5000, total: 1 })).data.falta, 6500, 'una parte con tarjeta; el total sale de la base');
    const r = await mesero.post(url, { metodo: 'efectivo', monto: 10000 });
    assert.equal(r.status, 201);
    assert.equal(r.data.vuelto, 3500);
    facturaId = r.data.factura_id;
    const f = db.get('SELECT total, forma_pago FROM facturas WHERE id = ?', facturaId);
    assert.equal(f.total, 11500, 'ignora el total que manda el navegador (10000 pizza + 1500 gaseosa)');
    assert.equal(f.forma_pago, 'mixto');
    assert.equal(db.get('SELECT SUM(monto) AS s FROM factura_pagos WHERE factura_id = ?', facturaId).s, 11500, 'el vuelto no infla los reportes');
    // doble clic / segundo mesero: no duplica
    assert.equal((await mesero.post(url, { metodo: 'efectivo', todo: true })).status, 409);
    assert.equal(db.get('SELECT COUNT(*) AS n FROM facturas').n, 1);
    assert.equal((await mesero.post(`/api/mesas/pedidos/${pedidoId}/items`, { producto_id: pizza, cantidad: 1 })).status, 409, 'pedido cerrado');
});

test('venta rápida: precios de la base, pagos validados', async () => {
    const r = await admin.post('/api/mesas/venta-rapida', { items: [{ producto_id: pizza, cantidad: 2, precio: 1 }], forma_pago: 'qr', total: 5 });
    assert.equal(r.status, 201);
    assert.equal(r.data.total, 10000);
    assert.equal(db.get('SELECT forma_pago FROM facturas WHERE id = ?', r.data.factura_id).forma_pago, 'qr');
    assert.equal((await admin.post('/api/mesas/venta-rapida', { items: [] })).status, 400);
    assert.equal((await admin.post('/api/mesas/venta-rapida', { items: [{ producto_id: pizza, cantidad: 1 }], pagos: [{ metodo: 'tarjeta', monto: 99999 }] })).status, 400, 'exceso fuera de efectivo');
    // quedó en la cola de cocina
    assert.equal((await cocinero.get('/api/cocina/cola')).data.filter((i) => i.mesa_numero === 'Para Llevar').length, 1, 'la venta rechazada se revirtió completa');
});

test('borrados protegidos: producto con ventas, cliente y mesa de sistema', async () => {
    assert.equal((await admin.del(`/api/productos/${pizza}`)).status, 409);
    const cf = db.consumidorFinalId;
    assert.equal((await admin.del(`/api/clientes/${cf}`)).status, 400);
    assert.equal((await admin.put(`/api/clientes/${cf}`, { nombre: 'otro' })).status, 400);
    assert.equal((await mesero.post('/api/clientes', { nombre: 'Juan' })).status, 403, 'el mesero no crea clientes');
    const c = await admin.post('/api/clientes', { nombre: 'Cliente Prueba', telefono: '123' });
    assert.equal(c.status, 201);
    assert.equal((await mesero.get('/api/clientes/buscar?q=prueba')).data.length, 1);
    assert.equal((await admin.del(`/api/mesas/${db.paraLlevarId}`)).status, 400);
    // Mesa con ventas viejas: no se borra, se archiva (deja de verse y libera el nombre)
    const vieja = (await admin.post('/api/mesas/crear', { numero: 'Vieja' })).data.id;
    db.run(`INSERT INTO pedidos (mesa_id, estado) VALUES (?, 'cerrado')`, vieja);
    const r = await admin.del(`/api/mesas/${vieja}`);
    assert.equal(r.status, 200);
    assert.equal(r.data.archivada, true);
    assert.equal(db.get('SELECT archivada FROM mesas WHERE id = ?', vieja).archivada, 1);
    const nueva = await admin.post('/api/mesas/crear', { numero: 'Vieja' });
    assert.equal(nueva.status, 201, 'el nombre queda libre');
    const sin = await admin.del(`/api/mesas/${nueva.data.id}`);
    assert.equal(sin.data.archivada, false, 'sin ventas se borra de verdad');
    assert.equal(db.get('SELECT 1 AS x FROM mesas WHERE id = ?', nueva.data.id), undefined);
});

test('reportes: ventas, horas pico, Excel y auditoría', async () => {
    const hoy = db.ahoraLocal().slice(0, 10);
    // "Ventas" es ahora el historial de ventas (con detalle y anulación); el dashboard sigue teniendo su consulta por período
    const historial = await admin.get(`/ventas?desde=${hoy}&hasta=${hoy}`);
    assert.equal(historial.status, 200);
    assert.match(historial.data, /Historial de ventas/);

    const per = await admin.get(`/dashboard/periodo?desde=${hoy}&hasta=${hoy}`);
    assert.equal(per.status, 200);
    assert.equal(per.data.facturas, 2);
    assert.ok(per.data.lista.length === 2 && per.data.serie.length === 1);
    assert.ok(per.data.topProductos.length > 0);
    assert.equal((await admin.get('/dashboard/periodo?desde=2000-01-01&hasta=2000-01-02')).data.facturas, 0);
    assert.equal((await admin.get('/dashboard/periodo?desde=2026-02-31&hasta=basura')).status, 200, 'fechas inválidas no rompen');
    assert.equal((await admin.get(`/dashboard/periodo?desde=${hoy}&hasta=${hoy}&q=zzzzz-no-existe`)).data.facturas, 0, 'la búsqueda filtra');
    assert.equal((await mesero.get(`/dashboard/periodo?desde=${hoy}&hasta=${hoy}`)).status, 403);

    const x = await admin.get(`/ventas/export?desde=${hoy}&hasta=${hoy}`);
    assert.equal(x.status, 200);
    assert.match(x.headers.get('content-type'), /spreadsheetml/);
    assert.ok(x.data.length > 3000);
});

test('todas las pantallas cargan', async () => {
    for (const u of ['/dashboard', '/caja', '/mesas', '/cocina', '/productos', '/clientes', '/usuarios', '/configuracion', '/carta-digital', '/carta-digital/vista-previa', '/carta-digital/imprimir', '/mesas/qr']) {
        const r = await admin.get(u);
        assert.equal(r.status, 200, `${u} → ${r.status}`);
    }
    assert.equal((await mesero.get('/mesas')).status, 200);
    assert.equal((await mesero.get('/productos')).status, 403, 'panel de productos solo admin');
    for (const u of ['/carta', '/avisos', '/carta/qr.png']) assert.equal((await anonimo.get(u)).status, 200, u);
    const fac = await mesero.get(`/api/facturas/${facturaId}/imprimir?embed=1`);
    assert.equal(fac.status, 200);
    assert.equal((await mesero.get(`/api/facturas/${facturaId}/detalles`)).data.productos.length, 2);
    assert.equal((await mesero.get(`/api/mesas/pedidos/${pedidoId}/comanda?incluir_impresos=1`)).status, 200);
    assert.equal((await admin.get('/api/mesas/' + mesaId + '/qr.png')).status, 200);
    const html = (await mesero.get('/mesas')).data;
    assert.ok(!html.includes('btnNuevaMesa'), 'el mesero no ve "Nueva mesa"');
});

test('configuración: cada formulario guarda lo suyo y ya no hay impresoras ni red del servidor', async () => {
    const r = await admin.post('/configuracion', { _tab: 'negocio', nombre_negocio: 'Mi Resto', nit: '20-1-9' }, { form: true });
    assert.equal(r.status, 302);
    await admin.post('/configuracion', { _tab: 'tickets', tickets_enviado: '1', ticket_cliente: '1', ticket_cocina: '1', ancho_papel: '58', font_size: '2', pie_pagina: 'Chau' }, { form: true });
    const cfg = db.get('SELECT * FROM configuracion');
    assert.equal(cfg.nombre_negocio, 'Mi Resto'); assert.equal(cfg.nit, '20-1-9');
    assert.equal(cfg.ancho_papel, 58); assert.equal(cfg.pie_pagina, 'Chau');
    for (const u of ['/configuracion/impresoras', '/configuracion/diagnostico', '/configuracion/conexion-info']) assert.equal((await admin.get(u)).status, 404, u);
    const html = (await admin.get('/configuracion')).data;
    assert.ok(!/impresora de comandas|Red y Dispositivos|propina/i.test(html), 'sin opciones que ninguna pantalla usa');
});

test('foto del local: se carga en Configuración y se ve en el ingreso sin iniciar sesión', async () => {
    let login = (await anonimo.get('/login')).data;
    assert.match(login, /Bienvenidos a/); assert.match(login, /<h1>Mi Resto<\/h1>/); assert.match(login, /\/img\/local\.webp/);
    assert.ok(!/admin123/.test(login), 'el ingreso no muestra claves');
    const subir = (tipo) => { const f = new FormData(); f.append('_tab', 'negocio'); f.append('nombre_negocio', 'Mi Resto'); f.append('foto_local', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: tipo }), 'f'); return admin.post('/configuracion', f); };
    assert.equal((await subir('image/svg+xml')).status, 400, 'SVG no');
    assert.equal((await subir('image/png')).status, 302);
    login = (await anonimo.get('/login')).data;
    const url = login.match(/\/foto-local\?v=\d+/)[0];
    const img = await anonimo.get(url);
    assert.equal(img.status, 200); assert.match(img.headers.get('content-type'), /image\/png/);
    assert.equal((await mesero.post('/configuracion/quitar-imagen', { clave: 'foto_local' })).status, 403);
    assert.equal((await admin.post('/configuracion/quitar-imagen', { clave: 'otra' })).status, 400);
    assert.equal((await admin.post('/configuracion/quitar-imagen', { clave: 'foto_local' })).status, 200);
    assert.match((await anonimo.get('/login')).data, /\/img\/local\.webp/);
    assert.equal((await anonimo.get('/app.webmanifest')).data.name ?? JSON.parse(String((await anonimo.get('/app.webmanifest')).data)).name, 'Mi Resto');
});

test('menú: el administrador llega a todas las pantallas', async () => {
    const html = (await admin.get('/dashboard')).data;
    for (const k of ['ventas', 'cierre', 'registro', 'clientes', 'productos', 'usuarios', 'configuracion']) assert.ok(html.includes(`data-nav="${k}"`), k);
});

test('carta: se guarda desde su propia pantalla', async () => {
    // La carta digital se guarda desde su propia pantalla y no pisa los datos del negocio
    assert.equal((await admin.post('/carta-digital/guardar', { carta_color_principal: '#ff6600', carta_activa: '0' }, { form: true })).status, 200);
    assert.equal((await anonimo.get('/carta')).status, 404);
    assert.equal(db.get('SELECT nombre_negocio FROM configuracion').nombre_negocio, 'Mi Resto');
    await admin.post('/carta-digital/guardar', { carta_activa: '1' }, { form: true });
});

test('carta digital: categorías, orden, visibilidad, vista previa e impresión', async () => {
    const c1 = await admin.post('/api/productos', { codigo: 'C-ENT', nombre: 'Provoleta', precio_unidad: 5000, categoria: 'Entradas', descripcion: 'Con orégano <b>y</b> tomate' });
    const c2 = await admin.post('/api/productos', { codigo: 'C-BEB', nombre: 'Limonada', precio_unidad: 2500, categoria: 'Bebidas' });
    assert.equal(c1.status, 201); assert.equal(c2.status, 201);
    assert.equal((await admin.get(`/api/productos/${c1.data.id}`)).data.categoria, 'Entradas');

    let html = (await anonimo.get('/carta')).data;
    assert.ok(html.includes('Provoleta') && html.includes('Entradas') && html.includes('Bebidas'));
    assert.ok(!html.includes('<b>y</b>'), 'la descripción se escapa');
    assert.ok(html.indexOf('Bebidas') < html.indexOf('Entradas'), 'sin orden elegido: alfabético');

    // Orden elegido por el administrador
    assert.equal((await admin.post('/carta-digital/orden', { categorias: ['Entradas', 'Bebidas'] })).status, 200);
    html = (await anonimo.get('/carta')).data;
    assert.ok(html.indexOf('Entradas') < html.indexOf('Bebidas'), 'respeta el orden guardado');

    // Ocultar un producto
    assert.equal((await admin.post(`/carta-digital/producto/${c2.data.id}/visible`, { visible: 0 })).status, 200);
    assert.ok(!(await anonimo.get('/carta')).data.includes('Limonada'));
    assert.ok((await admin.get('/carta-digital')).data.includes('Limonada'), 'el panel lo sigue mostrando');

    // Vista previa con valores sin guardar + impresión
    const vp = (await admin.get('/carta-digital/vista-previa?color=%23123456&estilo=elegante&nombre=Prueba')).data;
    assert.ok(vp.includes('#123456') && vp.includes('estilo-elegante') && vp.includes('Prueba'));
    const im = await admin.get('/carta-digital/imprimir?papel=Letter&columnas=1');
    assert.equal(im.status, 200); assert.ok(im.data.includes('Provoleta'));

    // Solo el administrador gestiona la carta
    assert.equal((await mesero.get('/carta-digital')).status, 403);
    assert.equal((await anonimo.get('/carta-digital')).status === 200, false);
});

test('sesiones: al desactivar un usuario se cierra su sesión al instante', async () => {
    const m = cliente();
    await admin.post('/api/usuarios', { usuario: 'luis', nombre: 'Luis', rol: 'mesero', password: 'luis-1234' });
    assert.equal((await m.login('luis', 'luis-1234')).status, 302);
    assert.equal((await m.get('/api/mesas/listar')).status, 200);
    const id = db.get(`SELECT id FROM usuarios WHERE usuario = 'luis'`).id;
    await admin.put(`/api/usuarios/${id}`, { usuario: 'luis', nombre: 'Luis', rol: 'mesero', activo: 0 });
    assert.equal((await m.get('/api/mesas/listar')).status, 401);
    assert.equal((await cliente().login('luis', 'luis-1234')).status, 401, 'desactivado no entra');
});

test('último administrador protegido y no se puede borrar a sí mismo', async () => {
    const miId = db.get(`SELECT id FROM usuarios WHERE usuario = 'dueño'`).id;
    assert.equal((await admin.del(`/api/usuarios/${miId}`)).status, 400);
    assert.equal((await admin.put(`/api/usuarios/${miId}`, { usuario: 'dueño', rol: 'mesero', activo: 1 })).status, 400);
});

test('login: freno de fuerza bruta', async () => {
    const atacante = cliente();
    let ultimo;
    for (let i = 0; i < 8; i++) ultimo = await atacante.login('ana', 'mala-clave');
    assert.equal(ultimo.status, 429);
    assert.equal((await atacante.login('ana', 'ana-1234')).status, 429, 'ni con la clave correcta mientras está bloqueado');
});

test('errores: JSON inválido y rutas inexistentes', async () => {
    const r = await fetch(base + '/api/mesas/abrir', { method: 'POST', headers: { 'content-type': 'application/json', cookie: 'x' }, body: '{malo' });
    assert.ok([400, 401].includes(r.status));
    assert.equal((await admin.get('/api/nada')).status, 404);
    assert.equal((await admin.get('/nada')).status, 404);
});

test('backup: la copia es una base válida con los datos', async () => {
    const { hacerBackup } = require('../lib/backup');
    const r = hacerBackup({ forzar: true });
    assert.ok(fs.statSync(r.archivo).size > 10000);
    const Database = require('better-sqlite3');
    const copia = new Database(r.archivo);
    assert.equal(copia.prepare('SELECT COUNT(*) AS n FROM facturas').get().n, db.get('SELECT COUNT(*) AS n FROM facturas').n);
    copia.close();
    assert.equal(hacerBackup().creado, false, 'una sola copia por día');
});

test('dashboard: solo administrador, números correctos y sin recalcular si no hay cambios', async () => {
    assert.equal((await mesero.get('/dashboard')).status, 403);
    assert.equal((await mesero.get('/dashboard/datos')).status, 403);
    assert.equal((await admin.get('/dashboard')).status, 200);

    const r = await admin.get('/dashboard/datos');
    assert.equal(r.status, 200);
    const d = r.data;
    // Las 2 ventas de las pruebas anteriores: 11.500 (mesa) + 10.000 (venta rápida)
    assert.equal(d.hoy.facturas, 2);
    assert.equal(d.hoy.total, 21500);
    assert.equal(d.hoy.ticket, 10750);
    assert.equal(d.mes.total, 21500);
    assert.equal(d.ultimos7.length, 7);
    assert.equal(d.ultimos7[6].total, 21500);

    // Semanas: 8 en total, la última es la actual (lunes a domingo)
    assert.equal(d.semanas.length, 8);
    assert.equal(d.semanas[7].total, 21500);
    assert.equal(d.semanas[7].facturas, 2);
    assert.equal(d.semanas.slice(0, 7).reduce((a, x) => a + x.total, 0), 0);
    assert.equal(d.semanaActual.total, 21500);
    assert.equal(d.semanaActual.pasadaCompleta, 0);
    assert.equal(new Date(d.semanaActual.inicio + 'T12:00:00').getDay(), 1, 'la semana empieza el lunes');
    assert.equal(d.diaSemana.length, 7);
    assert.equal(d.diaSemana.reduce((a, x) => a + x.total, 0), 21500);

    // Meses, horas pico y meseros
    assert.equal(d.meses.length, 6);
    assert.equal(d.meses[5].total, 21500);
    assert.equal(d.horas.reduce((a, h) => a + h.facturas, 0), 2);
    const ana = d.meseros.find((m) => m.mesero === 'Ana');
    assert.equal(ana.mes_total, 11500);
    assert.equal(ana.hoy_total, 11500);
    assert.equal(d.meseros.reduce((a, m) => a + m.mes_total, 0), 21500);
    assert.equal(d.metodos.efectivo + d.metodos.tarjeta + d.metodos.qr + d.metodos.transferencia, 21500, 'cuadra con lo cobrado');
    assert.equal(d.topProductos[0].nombre, 'Pizza');
    assert.equal(d.vivo.mesas_total, 1);
    assert.ok(d.sistema.productos >= 3 && d.sistema.usuarios >= 3);

    const etag = r.headers.get('etag');
    assert.equal((await admin.get('/dashboard/datos', { headers: { 'if-none-match': etag } })).status, 304);
    await admin.post('/api/mesas/venta-rapida', { items: [{ producto_id: gaseosa, cantidad: 1 }], forma_pago: 'efectivo' });
    const nuevo = await admin.get('/dashboard/datos', { headers: { 'if-none-match': etag } });
    assert.equal(nuevo.status, 200, 'tras una venta se recalcula');
    assert.equal(nuevo.data.hoy.total, 23000);
});

// ======================================================================
// Modo mostrador: cajero, número de pedido del día y los 2 tickets
// ======================================================================
const cajero = cliente();

test('modo mostrador: se elige en Configuración y la navegación se adapta', async () => {
    assert.equal(db.get('SELECT modo_trabajo AS m FROM configuracion').m, 'salon', 'por defecto: salón');
    assert.match((await admin.get('/dashboard')).data, /data-nav="mesas"/);

    const r = await admin.post('/configuracion', { _tab: 'modo', tickets_enviado: '1', modo_trabajo: 'mostrador', ticket_cliente: '1', ticket_cocina: '1' }, { form: true });
    assert.equal(r.status, 302);
    assert.equal(db.get('SELECT modo_trabajo AS m FROM configuracion').m, 'mostrador');
    assert.equal(db.get('SELECT nombre_negocio AS n FROM configuracion').n, 'Mi Resto', 'guardar el modo no toca el resto de la configuración');

    const inicio = (await admin.get('/dashboard')).data;
    assert.ok(!inicio.includes('data-nav="mesas"'), 'en mostrador no hay Mesas');
    assert.match(inicio, /data-nav="caja"/);
    assert.equal((await admin.post('/configuracion', { _tab: 'modo', tickets_enviado: '1', modo_trabajo: 'inventado' }, { form: true })).status, 302);
    assert.equal(db.get('SELECT modo_trabajo AS m FROM configuracion').m, 'salon', 'un modo inválido vuelve a salón');
    await admin.post('/configuracion', { _tab: 'modo', tickets_enviado: '1', modo_trabajo: 'mostrador', ticket_cliente: '1', ticket_cocina: '1' }, { form: true });
});

test('cajero: solo caja, tickets, entrega y consulta', async () => {
    assert.equal((await admin.post('/api/usuarios', { usuario: 'caja1', nombre: 'Caja 1', rol: 'cajero', password: 'caja-1234' })).status, 201);
    assert.match((await admin.get('/usuarios')).data, /value="cajero"/, 'el rol aparece al crear usuarios');
    assert.equal((await cajero.login('caja1', 'caja-1234')).status, 302);
    const inicioCajero = await cajero.get('/');
    assert.equal(inicioCajero.status, 302);
    assert.equal(inicioCajero.headers.get('location'), '/caja', 'su pantalla de inicio es la caja');
    assert.equal((await cajero.get('/caja')).status, 200);
    assert.ok(!(await cajero.get('/caja')).data.includes('data-nav="mesas"'), 'el cajero no ve Mesas');
    assert.equal((await cajero.get('/ayuda')).status, 200);
    assert.equal((await cajero.get('/cocina')).status, 200);
    assert.equal((await cajero.get('/api/cocina/cola')).status, 200);
    assert.equal((await cajero.get('/api/productos/buscar?q=piz')).status, 200);

    // Nada de salón, administración ni cocina
    for (const [metodo, url, cuerpo] of [['get', '/mesas'], ['get', '/api/mesas/listar'], ['post', '/api/mesas/abrir', { mesa_id: 1 }],
        ['post', '/api/mesas/crear', { numero: '9' }], ['post', '/api/productos', { codigo: 'Z', nombre: 'Z', precio_unidad: 1 }],
        ['get', '/dashboard'], ['get', '/dashboard/periodo'], ['get', '/ventas/export'], ['post', '/ventas/1/anular', { motivo: 'x' }], ['get', '/carta-digital'], ['get', '/productos'], ['get', '/configuracion'], ['get', '/api/usuarios/listar'], ['get', '/clientes']]) {
        assert.equal((await cajero[metodo](url, cuerpo)).status, 403, `${metodo} ${url}`);
    }
    assert.equal((await moverPedido(cajero, 1, ['enviado'], 'preparando')).status, 403, 'no cocina');
});

let ventaCaja;
test('venta en caja: número de turno del día y los 2 tickets', async () => {
    const antes = db.get('SELECT COALESCE(MAX(numero_dia), 0) AS n FROM pedidos').n;
    const r = await cajero.post('/mesas/venta-rapida', { items: [{ producto_id: pizza, cantidad: 2, nota: 'sin cebolla' }, { producto_id: gaseosa, cantidad: 1 }], forma_pago: 'efectivo' });
    assert.equal(r.status, 201);
    ventaCaja = r.data;
    assert.equal(r.data.numero, antes + 1, 'siguiente turno');
    assert.equal(r.data.numero_texto, `#${String(antes + 1).padStart(3, '0')}`);
    assert.equal(r.data.total, 11500);
    assert.deepEqual(r.data.tickets, { cliente: true, cocina: true });
    assert.equal(db.get('SELECT creado_por AS c FROM facturas WHERE pedido_id = ?', r.data.pedido_id).c, 'Caja 1');
});

test('turno: vuelve a 1 cada día (los de días anteriores no cuentan)', async () => {
    db.run(`INSERT INTO pedidos (mesa_id, estado, total, numero_dia, created_at) VALUES (?, 'cerrado', 0, 999, '2000-01-01 10:00:00')`, db.paraLlevarId);
    const hoy = db.ahoraLocal().slice(0, 10);
    const maxHoy = db.get('SELECT MAX(numero_dia) AS n FROM pedidos WHERE created_at >= ?', hoy).n;
    assert.equal(db.siguienteNumeroDia(), maxHoy + 1);
    assert.equal(db.get('SELECT COALESCE(MAX(numero_dia),0) AS n FROM pedidos WHERE created_at < ?', hoy).n, 999);
});

test('pantalla de tickets: cliente y cocina juntos, o solo uno', async () => {
    const base = `/mesas/pedidos/${ventaCaja.pedido_id}/tickets`;
    const dos = (await cajero.get(`${base}?cliente=1&cocina=1`)).data;
    assert.match(dos, /id="ticket-cliente"/);
    assert.match(dos, /id="ticket-cocina"/);
    assert.ok(dos.includes(ventaCaja.numero_texto), 'el mismo número en ambos');
    assert.match(dos, /Retirá tu pedido/, 'en mostrador el ticket del cliente indica cómo retirar');
    assert.match(dos, /SIN CEBOLLA|sin cebolla/i, 'las observaciones llegan a cocina');
    const cocinaSola = (await cajero.get(`${base}?cliente=0&cocina=1`)).data;
    assert.ok(!cocinaSola.includes('id="ticket-cliente"') && cocinaSola.includes('id="ticket-cocina"'));
    const ninguno = (await cajero.get(`${base}?cliente=0&cocina=0`)).data;
    assert.ok(!ninguno.includes('id="ticket-cliente"') && !ninguno.includes('id="ticket-cocina"'));
    assert.equal((await mesero.get(`${base}`)).status, 200, 'el mesero también puede reimprimir');
});

test('tickets opcionales: se pueden apagar uno por uno', async () => {
    const vender = () => cajero.post('/mesas/venta-rapida', { items: [{ producto_id: gaseosa, cantidad: 1 }], forma_pago: 'qr' });
    const ajustar = (campos) => admin.post('/configuracion', { _tab: 'tickets', tickets_enviado: '1', ...campos }, { form: true });
    await ajustar({ ticket_cliente: '1' });
    assert.deepEqual((await vender()).data.tickets, { cliente: true, cocina: false });
    assert.equal((await mesero.post('/api/mesas/abrir', { mesa_id: mesaId })).data.ticket_cocina, false, 'la pantalla de mesas se entera por /abrir');
    await ajustar({ ticket_cocina: '1' });
    assert.deepEqual((await vender()).data.tickets, { cliente: false, cocina: true });
    assert.equal((await mesero.get('/api/facturas/config/impresion')).data.ticket_cliente, false);
    await ajustar({});
    const r = await vender();
    assert.deepEqual(r.data.tickets, { cliente: false, cocina: false });
    assert.equal(r.status, 201, 'sin tickets la venta igual se registra');
    await ajustar({ ticket_cliente: '1', ticket_cocina: '1' });
});

test('retiro: la cocina termina, el número aparece en Avisos y el cajero entrega', async () => {
    const { pedido_id: id, numero } = ventaCaja;
    assert.ok(!(await anonimo.get('/avisos/listos')).data.includes(numero), 'todavía no está listo');
    assert.equal((await moverPedido(cocinero, id, ['enviado'], 'preparando')).status, 200);
    assert.equal((await moverPedido(cocinero, id, ['preparando'], 'listo')).status, 200);
    assert.ok((await anonimo.get('/avisos/listos')).data.includes(numero), 'Avisos muestra el número de turno, el mismo del ticket');

    const cola = (await cajero.get('/api/cocina/cola')).data.filter((i) => i.pedido_id === id);
    assert.equal(cola[0].numero_dia, numero);
    assert.equal((await cajero.put(`/api/mesas/items/${cola[0].id}/estado`, { estado: 'preparando' })).status, 403, 'el cajero solo entrega');
    assert.equal((await moverPedido(cajero, id, ['listo'], 'servido')).status, 200);
    assert.ok(!(await anonimo.get('/avisos/listos')).data.includes(numero), 'entregado: sale de la pantalla');
});

test('comprobante reimpreso desde Ventas conserva número, tipo y cajero', async () => {
    const html = (await admin.get(`/api/facturas/${ventaCaja.factura_id}/imprimir?embed=1`)).data;
    assert.ok(html.includes(ventaCaja.numero_texto));
    assert.match(html, /Para llevar/i);
    assert.match(html, /Caja 1/);
});

test('salón: se mantiene el comportamiento y los tickets también rigen', async () => {
    await admin.post('/configuracion', { _tab: 'modo', tickets_enviado: '1', modo_trabajo: 'salon', ticket_cliente: '1', ticket_cocina: '1' }, { form: true });
    assert.match((await admin.get('/dashboard')).data, /data-nav="mesas"/);
    assert.equal((await mesero.post('/api/mesas/abrir', { mesa_id: mesaId })).data.ticket_cocina, true, 'salón: la comanda se imprime al enviar a cocina');
    const html = (await mesero.get(`/api/mesas/pedidos/${pedidoId}/comanda?incluir_impresos=1`)).data;
    assert.match(html, /MESA 1|Mesa 1/i, 'en salón la comanda muestra la mesa');
    assert.match(html, /id="ticket-cocina"/);
});

test('dashboard en mostrador: sin mesas y hablando de cajeros', async () => {
    await admin.post('/configuracion', { _tab: 'modo', tickets_enviado: '1', modo_trabajo: 'mostrador', ticket_cliente: '1', ticket_cocina: '1' }, { form: true });
    const html = (await admin.get('/dashboard')).data;
    assert.ok(!html.includes('id="barraMesas"'), 'sin tarjeta de mesas');
    assert.match(html, /Ventas por cajero/);
    await admin.post('/configuracion', { _tab: 'modo', tickets_enviado: '1', modo_trabajo: 'salon', ticket_cliente: '1', ticket_cocina: '1' }, { form: true });
    const salon = (await admin.get('/dashboard')).data;
    assert.match(salon, /id="barraMesas"/);
    assert.match(salon, /Ventas por mesero/);
});

// ======================================================================
// Pantalla de cocina: mover pedidos entre etapas (arrastrando o con el botón)
// ======================================================================
const configurarCocina = (campos) => admin.post('/configuracion', { _tab: 'modo', tickets_enviado: '1', modo_trabajo: 'salon', ticket_cliente: '1', ticket_cocina: '1', cocina_enviado: '1', ...campos }, { form: true });
const nuevoPedidoCocina = async () => (await admin.post('/api/mesas/venta-rapida', { items: [{ producto_id: pizza, cantidad: 1, nota: 'bien cocida' }, { producto_id: gaseosa, cantidad: 2 }], forma_pago: 'efectivo' })).data.pedido_id;
const estadosDe = (id) => db.all('SELECT DISTINCT estado FROM pedido_items WHERE pedido_id = ?', id).map((r) => r.estado).sort().join();

test('cocina: la cola trae marcas de tiempo en milisegundos y los datos del pedido', async () => {
    const id = await nuevoPedidoCocina();
    const filas = (await cocinero.get('/api/cocina/cola')).data.filter((i) => i.pedido_id === id);
    assert.equal(filas.length, 2);
    for (const f of filas) {
        assert.equal(typeof f.enviado_ms, 'number');
        assert.ok(Math.abs(Date.now() - f.enviado_ms) < 120000, 'el tiempo transcurrido no depende de la zona horaria');
        assert.equal(f.mesa_numero, 'Para Llevar');
        assert.ok(f.numero_dia > 0);
    }
});

test('cocina: reglas para mover un pedido entre etapas', async () => {
    const id = await nuevoPedidoCocina();
    assert.equal((await moverPedido(cocinero, id, ['enviado'], 'inventada')).status, 400);
    assert.equal((await moverPedido(cocinero, id, [], 'preparando')).status, 400, 'falta la etapa de origen');
    assert.equal((await moverPedido(cocinero, id, ['enviado'], 'servido')).status, 400, 'no se entrega lo que no está listo');
    assert.equal((await moverPedido(cocinero, id, ['listo'], 'enviado')).status, 409, 'el pedido no estaba en esa etapa');

    assert.equal((await moverPedido(cocinero, id, ['enviado'], 'preparando')).data.actualizados, 2, 'se mueven todos los productos del pedido');
    assert.equal(estadosDe(id), 'preparando');
    assert.equal((await moverPedido(cocinero, id, ['enviado'], 'preparando')).status, 409, 'doble toque: el pedido ya cambió de etapa');
    assert.equal((await moverPedido(cocinero, id, ['preparando'], 'enviado')).status, 200, 'corregir hacia atrás');
    assert.equal(db.get('SELECT COUNT(*) AS n FROM pedido_items WHERE pedido_id = ? AND preparado_at IS NOT NULL', id).n, 0);
    assert.equal((await moverPedido(cocinero, id, ['enviado'], 'listo')).status, 200, 'saltear "Preparando"');
    assert.equal(db.get('SELECT COUNT(*) AS n FROM pedido_items WHERE pedido_id = ? AND listo_at IS NOT NULL AND preparado_at IS NOT NULL', id).n, 2);
    assert.equal((await moverPedido(cocinero, id, ['listo'], 'preparando')).status, 200, 'de listo otra vez a preparando');
    assert.equal((await moverPedido(cocinero, id, ['preparando'], 'listo')).status, 200);

    // Entregar: no lo hace la cocina; sí el mesero, el cajero y el administrador
    assert.equal((await moverPedido(cocinero, id, ['listo'], 'servido')).status, 403);
    assert.equal((await moverPedido(cajero, id, ['listo'], 'servido')).status, 200);
    assert.equal(estadosDe(id), 'servido');
    assert.ok(!(await cocinero.get('/api/cocina/cola')).data.some((i) => i.pedido_id === id), 'sale de la cola');
    assert.equal((await moverPedido(admin, id, ['servido'], 'listo')).status, 400, 'lo entregado no vuelve atrás');
    assert.ok((await cocinero.get('/api/cocina/entregados')).data.some((i) => i.pedido_id === id && typeof i.servido_ms === 'number'));
});

test('cocina: solo se mueve si hay permiso, y "la cocina no usa la pantalla" se lo da al cajero y al mesero', async () => {
    await configurarCocina({});                                     // opción apagada
    const id = await nuevoPedidoCocina();
    assert.equal((await moverPedido(cajero, id, ['enviado'], 'preparando')).status, 403);
    assert.equal((await moverPedido(mesero, id, ['enviado'], 'preparando')).status, 403);

    await configurarCocina({ cocina_sin_pantalla: '1', cocina_alerta_min: '3', cocina_critico_min: '2' });
    const cfg = db.get('SELECT cocina_sin_pantalla AS s, cocina_alerta_min AS a, cocina_critico_min AS c FROM configuracion');
    assert.deepEqual({ ...cfg }, { s: 1, a: 3, c: 4 }, 'el rojo siempre llega después del ámbar');
    assert.equal((await moverPedido(cajero, id, ['enviado'], 'preparando')).status, 200);
    assert.equal((await moverPedido(mesero, id, ['preparando'], 'listo')).status, 200);
    assert.equal((await moverPedido(cajero, id, ['listo'], 'servido')).status, 200);

    // Las otras pestañas de Configuración no pisan estas opciones
    await admin.post('/configuracion', { _tab: 'modo', tickets_enviado: '1', modo_trabajo: 'salon', ticket_cliente: '1', ticket_cocina: '1' }, { form: true });
    await admin.post('/configuracion', { nombre_negocio: 'Mi Resto' }, { form: true });
    assert.equal(db.get('SELECT cocina_sin_pantalla AS s FROM configuracion').s, 1);

    // La pantalla recibe las opciones
    const html = (await cocinero.get('/cocina')).data;
    const cfgPantalla = JSON.parse(html.match(/window\.__COCINA_CFG__ = (.*);/)[1]);
    assert.deepEqual(cfgPantalla, { sinPantalla: true, saltearPreparando: false, alertaMin: 3, criticoMin: 4 });
    await configurarCocina({});
    assert.equal((await moverPedido(cajero, await nuevoPedidoCocina(), ['enviado'], 'preparando')).status, 403, 'apagada otra vez');
});

test('cocina: rechazar un producto es de cocina; la pantalla se adapta al modo', async () => {
    const id = await nuevoPedidoCocina();
    const item = db.get('SELECT id FROM pedido_items WHERE pedido_id = ? ORDER BY id', id).id;
    assert.equal((await mesero.put(`/api/cocina/item/${item}/rechazar`)).status, 403);
    assert.equal((await cocinero.put(`/api/cocina/item/${item}/rechazar`)).status, 200);
    assert.equal(db.get('SELECT estado FROM pedido_items WHERE id = ?', item).estado, 'rechazado');

    let html = (await cocinero.get('/cocina')).data;
    assert.match(html, /Listos para llevar a la mesa/);
    assert.ok(html.indexOf('/js/util.js') < html.indexOf('/js/cocina.js'));
    await admin.post('/configuracion', { _tab: 'modo', tickets_enviado: '1', modo_trabajo: 'mostrador', ticket_cliente: '1', ticket_cocina: '1' }, { form: true });
    html = (await cocinero.get('/cocina')).data;
    assert.match(html, /Listos para retirar/);
    await admin.post('/configuracion', { _tab: 'modo', tickets_enviado: '1', modo_trabajo: 'salon', ticket_cliente: '1', ticket_cocina: '1' }, { form: true });
});

// ======================================================================
// Productos: costo, margen y precio de venta
// ======================================================================
test('productos: costo, margen y precio calculado; el costo es solo del administrador', async () => {
    // Con costo y margen y sin precio, el precio se calcula solo (1000 + 50 % = 1500)
    const a = await admin.post('/api/productos', { codigo: 'K-1', nombre: 'Calculado', costo: 1000, margen: 50 });
    assert.equal(a.status, 201);
    const leido = await admin.get(`/api/productos/${a.data.id}`);
    assert.equal(leido.data.costo, 1000); assert.equal(leido.data.precio_unidad, 1500);
    // Si viene el precio, manda el precio (el margen se deduce)
    const b = await admin.post('/api/productos', { codigo: 'K-2', nombre: 'Con precio', costo: 1000, precio_unidad: 1800, margen: 50 });
    assert.equal((await admin.get(`/api/productos/${b.data.id}`)).data.precio_unidad, 1800);
    // Validaciones
    assert.equal((await admin.post('/api/productos', { codigo: 'K-3', nombre: 'X', costo: -5 })).status, 400);
    assert.equal((await admin.post('/api/productos', { codigo: 'K-4', nombre: 'X', costo: 100, margen: 'abc' })).status, 400);
    // El mesero consulta el producto pero NO ve el costo
    const m = await mesero.get(`/api/productos/${a.data.id}`);
    assert.equal(m.status, 200); assert.equal(m.data.costo, undefined); assert.equal(m.data.precio_unidad, 1500);
    // La carta pública jamás muestra costos
    assert.ok(!/costo/i.test((await anonimo.get('/carta')).data), 'la carta pública no expone costos');
    // Edición: el costo se actualiza
    assert.equal((await admin.put(`/api/productos/${a.data.id}`, { codigo: 'K-1', nombre: 'Calculado', costo: 1200, precio_unidad: 1800 })).status, 200);
    assert.equal((await admin.get(`/api/productos/${a.data.id}`)).data.costo, 1200);
});

test('productos: Excel con costo y margen (precio calculado si falta) y plantilla', async () => {
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Productos');
    ws.addRow(['codigo', 'nombre', 'costo', 'margen', 'precio_unidad', 'categoria']);
    ws.addRow(['X-1', 'Sin precio', 3000, 160, null, 'Comidas']);      // 3000 + 160 % = 7800
    ws.addRow(['X-2', 'Con precio', 700, null, 1800, 'Bebidas']);       // el precio manda
    ws.addRow(['X-3', 'Sin costo', null, null, 500, null]);
    const subir = async (wbk) => { const fd = new FormData(); fd.append('archivo', new Blob([await wbk.xlsx.writeBuffer()]), 'p.xlsx'); return admin.post('/api/productos/importar', fd); };
    assert.equal((await subir(wb)).status, 200);
    const lista = db.all("SELECT codigo, costo, precio_unidad FROM productos WHERE codigo IN ('X-1','X-2','X-3') ORDER BY codigo");
    assert.deepEqual(lista.map((x) => [x.codigo, x.costo, x.precio_unidad]), [['X-1', 3000, 7800], ['X-2', 700, 1800], ['X-3', 0, 500]]);
    // Reimportar sin columna de costo no borra el costo ya cargado
    const wb2 = new ExcelJS.Workbook(); const ws2 = wb2.addWorksheet('Productos');
    ws2.addRow(['codigo', 'nombre', 'precio_unidad']); ws2.addRow(['X-1', 'Sin precio', 8000]);
    assert.equal((await subir(wb2)).status, 200);
    const x1 = db.get("SELECT costo, precio_unidad FROM productos WHERE codigo = 'X-1'");
    assert.equal(x1.costo, 3000); assert.equal(x1.precio_unidad, 8000);
    // Costo inválido en el Excel: error claro
    const wb3 = new ExcelJS.Workbook(); const ws3 = wb3.addWorksheet('Productos');
    ws3.addRow(['codigo', 'nombre', 'costo']); ws3.addRow(['X-9', 'Malo', -4]);
    assert.equal((await subir(wb3)).status, 400);
    assert.equal((await admin.get('/api/productos/plantilla')).status, 200);
});

// ======================================================================
// Producción
// ======================================================================
test('producción: /salud, archivos que se revalidan y vistas en caché', async () => {
    const salud = await anonimo.get('/salud');
    assert.equal(salud.status, 200);
    assert.deepEqual(salud.data, { ok: true });

    const js = await anonimo.get('/js/cocina.js');
    assert.equal(js.status, 200);
    assert.match(js.headers.get('cache-control'), /no-cache/, 'sin huella se revalida siempre: después de actualizar no quedan pantallas viejas');
    const etag = js.headers.get('etag');
    assert.ok(etag);
    // Un navegador que revalida manda solo If-None-Match (el fetch de Node agrega además "no-cache", que fuerza la respuesta completa)
    const estado = await new Promise((ok, fail) => require('http').get(`${base}/js/cocina.js`, { headers: { 'if-none-match': etag } }, (r) => { r.resume(); ok(r.statusCode); }).on('error', fail));
    assert.equal(estado, 304, 'sin cambios responde 304');

    assert.equal(require('../server').app.get('view cache'), true, 'las vistas se compilan una sola vez');
    assert.equal(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'nodemon.json'), 'utf8')).env.NODE_ENV, 'development', 'en desarrollo sí se recompilan');
});

test('tickets: se imprimen desde un marco (avisan al terminar) y solo imprimen solos si se pide', async () => {
    const id = await nuevoPedidoCocina();
    const base = `/mesas/pedidos/${id}/tickets?cliente=0&cocina=1`;
    const imprimeSolo = /addEventListener\('load', function \(\) \{ try \{ window\.print\(\)/;   // el botón manual también llama a print(): se mira el que imprime al abrir
    const solo = (await admin.get(base)).data;
    assert.match(solo, /axoImpreso/, 'avisa a la pantalla que lo abrió cuando termina');
    assert.match(solo, /window\.close\(\)/, 'si es una pestaña suelta, se cierra sola');
    assert.ok(!imprimeSolo.test(solo), 'sin auto_print no imprime solo');
    assert.match((await admin.get(`${base}&auto_print=1`)).data, imprimeSolo);

    const comanda = `/api/mesas/pedidos/${id}/comanda?incluir_impresos=1`;
    assert.ok(!imprimeSolo.test((await admin.get(comanda)).data));
    assert.match((await admin.get(`${comanda}&auto_print=1`)).data, imprimeSolo);

    const factura = (await admin.get(`/api/facturas/${db.get('SELECT id FROM facturas ORDER BY id DESC LIMIT 1').id}/imprimir?embed=1`)).data;
    assert.ok(!imprimeSolo.test(factura), 'el comprobante no imprime solo salvo que se pida');
    const facturaId = db.get('SELECT id FROM facturas ORDER BY id DESC LIMIT 1').id;
    assert.match((await admin.get(`/api/facturas/${facturaId}/imprimir?embed=1&auto_print=1`)).data, imprimeSolo);
});


// ======================================================================
// Mostrador + mesas: el cajero cobra lo que se lleva en Caja y atiende mesas abiertas toda la noche
// ======================================================================
test('mostrador + mesas: el cajero ve Mesas solo si está activado', async () => {
    const modo = (extra) => admin.post('/configuracion', { _tab: 'modo', tickets_enviado: '1', modo_trabajo: 'mostrador', ticket_cliente: '1', ticket_cocina: '1', ...extra }, { form: true });
    await modo({});
    assert.ok(!/data-nav="mesas"/.test((await cajero.get('/caja')).data), 'mostrador solo: sin Mesas');
    assert.equal((await cajero.get('/api/mesas/listar')).status, 403);
    await modo({ mesas_en_mostrador: '1' });
    assert.match((await cajero.get('/caja')).data, /data-nav="mesas"/);
    assert.equal((await cajero.get('/api/mesas/listar')).status, 200);
    assert.equal((await cajero.get('/mesas')).status, 200);
});

let cuentaBarra;
test('mesas: zonas escritas a mano y mesa de un solo campo', async () => {
    const z = await admin.post('/api/mesas/zonas', { nombre: 'Terraza' });
    assert.equal(z.status, 201);
    assert.equal((await admin.post('/api/mesas/zonas', { nombre: 'terraza' })).status, 409, 'sin zonas repetidas');
    const m = await admin.post('/api/mesas/crear', { numero: 'Barra', zona: 'Patio' });
    assert.equal(m.status, 201);
    const fila = (await cajero.get('/api/mesas/listar')).data.find((x) => x.id === m.data.id);
    assert.equal(fila.zona, 'Patio', 'la zona escrita se crea sola');
    assert.ok((await admin.get('/api/mesas/zonas')).data.some((x) => x.nombre === 'Patio'));
    assert.equal((await mesero.post('/api/mesas/zonas', { nombre: 'X' })).status, 403);

    const r = await cajero.post('/api/mesas/abrir', { mesa_id: m.data.id });
    cuentaBarra = r.data.pedido.id;
    assert.equal((await cajero.get(`/mesas/cuenta/${cuentaBarra}`)).status, 200, 'pantalla de la mesa');
});

test('mesas: Pedir manda todo junto, la comanda lleva el nombre y la mesa', async () => {
    await cajero.post(`/api/mesas/pedidos/${cuentaBarra}/items`, { producto_id: pizza, cantidad: 2 });
    await cajero.post(`/api/mesas/pedidos/${cuentaBarra}/items`, { producto_id: gaseosa, cantidad: 1, nota: 'sin hielo' });
    assert.equal((await cajero.put(`/api/mesas/pedidos/${cuentaBarra}/nombre`, { nombre: 'Familia Ibáñez' })).status, 200);
    const p = await cajero.post(`/api/mesas/pedidos/${cuentaBarra}/pedir`);
    assert.equal(p.data.item_ids.length, 2);
    assert.equal((await cajero.post(`/api/mesas/pedidos/${cuentaBarra}/pedir`)).data.item_ids.length, 0, 'lo ya pedido no se repite');
    const comanda = (await cajero.get(`/api/mesas/pedidos/${cuentaBarra}/comanda?items=${p.data.item_ids.join(',')}`)).data;
    assert.match(comanda, /Familia Ibáñez/);
    assert.match(comanda, /Barra/);
    assert.match(comanda, /sin hielo/);
    const cuenta = (await cajero.get(`/mesas/pedidos/${cuentaBarra}/tickets?cliente=1&cocina=0&precuenta=1`)).data;
    assert.match(cuenta, /CUENTA/);
    assert.match(cuenta, /no es comprobante/);
    assert.match(cuenta, /Familia Ibáñez/);
});

test('mesas: cobro por partes y cierre con todos los pagos', async () => {
    const url = `/api/mesas/pedidos/${cuentaBarra}/pagos`;   // 2 pizzas (10.000) + 1 gaseosa (1.500) = 11.500
    let r = await cajero.post(url, { metodo: 'efectivo', monto: 5000 });
    assert.equal(r.status, 201);
    assert.deepEqual([r.data.cerrada, r.data.falta], [false, 6500]);
    const estado = await admin.get('/cierre/estado');
    assert.equal(estado.data.efectivo_mesas_a_medias, 5000, 'al cerrar la caja avisa del efectivo de mesas a medias');
    assert.ok(estado.data.mesas_abiertas >= 1);
    assert.equal((await cajero.post(url, { metodo: 'tarjeta', monto: 9000 })).status, 400, 'con tarjeta no se paga de más');
    r = await cajero.post(url, { metodo: 'qr', monto: 1500 });
    const quitar = r.data && (await cajero.get(`/api/mesas/pedidos/${cuentaBarra}`)).data.pagos.at(-1).id;
    assert.equal((await cajero.del(`${url}/${quitar}`)).status, 200, 'una parte mal cobrada se puede quitar');
    r = await cajero.post(url, { metodo: 'efectivo', monto: 10000 });
    assert.equal(r.data.cerrada, true);
    assert.equal(r.data.vuelto, 3500);
    const pagos = db.all('SELECT metodo, monto FROM factura_pagos WHERE factura_id = ? ORDER BY id', r.data.factura_id);
    assert.equal(pagos.reduce((a, x) => a + x.monto, 0), 11500, 'la venta guarda lo cobrado, sin el vuelto');
    assert.ok(pagos.length >= 1 && pagos.every((x) => x.metodo === 'efectivo'), 'la parte quitada no quedó');
    assert.equal(db.get('SELECT total FROM facturas WHERE id = ?', r.data.factura_id).total, 11500);
    assert.equal(db.get('SELECT COUNT(*) AS n FROM pagos_mesa WHERE pedido_id = ?', cuentaBarra).n, 0);
    assert.equal(db.get('SELECT estado FROM pedidos WHERE id = ?', cuentaBarra).estado, 'cerrado');
    assert.equal((await cajero.post(url, { metodo: 'efectivo', monto: 1 })).status, 409, 'no se cobra dos veces');
    const ticket = (await admin.get(`/api/facturas/${r.data.factura_id}/imprimir?embed=1`)).data;
    assert.match(ticket, /Familia Ibáñez/);
});

test('caja: "A nombre de" queda en la venta rápida', async () => {
    const r = await cajero.post('/api/mesas/venta-rapida', { items: [{ producto_id: gaseosa, cantidad: 1 }], forma_pago: 'efectivo', nombre: 'Juan' });
    assert.equal(db.get('SELECT nombre FROM pedidos WHERE id = ?', r.data.pedido_id).nombre, 'Juan');
    await admin.post('/configuracion', { _tab: 'modo', tickets_enviado: '1', modo_trabajo: 'salon', ticket_cliente: '1', ticket_cocina: '1' }, { form: true });
});

test('tickets: opciones de qué mostrar y ticket de prueba', async () => {
    await admin.post('/configuracion', { _tab: 'tickets', ticket_ver_enviado: '1', ticket_ver_qr: '1' }, { form: true });
    const c = db.get('SELECT ticket_ver_logo AS l, ticket_ver_qr AS q, ticket_ver_atendio AS a FROM configuracion');
    assert.deepEqual([c.l, c.q, c.a], [0, 1, 0]);
    const prueba = await admin.get('/configuracion/ticket-prueba');
    assert.equal(prueba.status, 200);
    assert.match(prueba.data, /id="ticket-cocina"/);
    assert.equal((await cajero.get('/configuracion/ticket-prueba')).status, 403);
    await admin.post('/configuracion', { _tab: 'tickets', ticket_ver_enviado: '1', ticket_ver_logo: '1', ticket_ver_datos: '1', ticket_ver_qr: '1', ticket_ver_atendio: '1', ticket_ver_unitario: '1' }, { form: true });
});
