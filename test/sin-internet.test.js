'use strict';
// Ventas hechas sin internet (suben después) y archivos livianos con huella.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const vm = require('vm');
const { randomUUID } = require('crypto');
const { arrancar, producto } = require('../test-support/app');

let t, pancho;
const MIN = 60000;
const venta = (extra = {}) => ({ items: [{ producto_id: pancho, cantidad: 2, precio: 4000, nota: 'Mostaza' }], forma_pago: 'efectivo', servicio: 'llevar', clave: randomUUID(), ...extra });
const off = (hace, numero = 'A1', vendedor = 'Caja 1') => ({ sin_internet: { hace_ms: hace, numero, vendedor } });
const mandar = (b, quien = t.cajero) => quien.post('/mesas/venta-rapida', b);
const pedido = (id) => t.db.get('SELECT * FROM pedidos WHERE id = ?', id);
const cuantas = () => t.db.get('SELECT COUNT(*) AS n FROM ventas_validas').n;

test.before(async () => { t = await arrancar(); pancho = await producto(t.admin, 'P1', 'Pancho', 4000); });
test.after(() => t.cerrar());

test('la misma venta mandada dos veces se guarda una sola', async () => {
    const b = venta();
    const una = await mandar(b), dos = await mandar(b);
    assert.equal(una.status, 201);
    assert.equal(dos.data.factura_id, una.data.factura_id);
    assert.equal(cuantas(), 1);
    // Llegó, pero la respuesta se perdió: el equipo la sube como "sin internet" y vale el número impreso
    const tres = await mandar({ ...b, ...off(2 * MIN, 'A7') });
    assert.equal(tres.data.pedido_id, una.data.pedido_id);
    assert.equal(tres.data.numero_texto, 'A7');
    assert.equal(cuantas(), 1);
});

test('sin internet: conserva hora, número y precio cobrado, y queda en el Registro', async () => {
    t.db.run('UPDATE productos SET precio_unidad = 5000 WHERE id = ?', pancho);
    const r = await mandar({ ...venta(), ...off(3 * 60 * MIN, 'A2', 'Vero') });
    assert.equal(r.status, 201);
    assert.equal(r.data.total, 8000, 'lo que se cobró, no el precio nuevo');
    const p = pedido(r.data.pedido_id), f = t.db.get('SELECT fecha FROM facturas WHERE id = ?', r.data.factura_id);
    const hace = Date.now() - new Date(f.fecha.replace(' ', 'T')).getTime();
    assert.ok(Math.abs(hace - 3 * 60 * MIN) < 5000);
    assert.equal(p.created_at, f.fecha);
    assert.equal(p.mesero_nombre, 'Vero');
    assert.equal(t.db.get('SELECT estado FROM pedido_items WHERE pedido_id = ?', p.id).estado, 'servido', 'ya se entregó: no aparece en Cocina');
    assert.match(t.db.get(`SELECT detalle FROM registro WHERE accion = 'venta_sin_internet' ORDER BY id DESC LIMIT 1`).detalle, /A2.*Vero.*precio distinto.*\$10000/);
    const comun = await mandar(venta());
    assert.equal(comun.data.total, 10000, 'una venta común siempre usa el precio de la base');
    assert.ok((await t.admin.get(`/mesas/pedidos/${p.id}/tickets`)).data.includes('A2'));
    if (f.fecha.slice(0, 10) === t.db.ahoraLocal().slice(0, 10)) assert.ok((await t.cajero.get('/ventas/datos?q=A2')).data.filas.some((x) => x.referencia === 'A2'));
});

test('sin internet: un corte corto todavía va a Cocina', async () => {
    const r = await mandar({ ...venta(), ...off(2 * MIN, 'A3') });
    const it = (await t.cocinero.get('/cocina/cola')).data;
    assert.ok(JSON.stringify(it).includes('"numero_local":"A3"'));
    assert.equal(t.db.get('SELECT estado FROM pedido_items WHERE pedido_id = ?', r.data.pedido_id).estado, 'enviado');
});

test('sin internet: la venta de anoche no toca la numeración de hoy', async () => {
    const antes = t.db.siguienteNumeroDia();
    const r = await mandar({ ...venta(), ...off(26 * 60 * MIN, 'A9') });
    assert.equal(r.status, 201);
    assert.equal(t.db.siguienteNumeroDia(), antes);
});

test('sin internet: pedido con envío ya pagado', async () => {
    const r = await t.cajero.post('/pedidos', { ...venta({ entrega: 'envio', canal: 'telefono', contacto: 'Laura', direccion: 'Belgrano 1', costo_envio: 1000, medio_previsto: 'efectivo', pagado: true }), ...off(MIN, 'A4') });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.total, 9000);
    assert.equal(r.data.numero_texto, 'A4');
    assert.ok((await t.cajero.get('/pedidos/datos')).data.some((p) => p.numero === 'A4' && p.pagado));
});

test('sin internet: stock y medios desactivados no frenan algo que ya se cobró; la caja cerrada sí', async () => {
    await t.admin.post('/configuracion', { _tab: 'modo', modo_trabajo: 'mostrador', caja_enviado: '1', stock_bloquear: '1', caja_exigir_apertura: '1' }, { form: true });
    t.db.run('UPDATE productos SET controla_stock = 1, stock = 0 WHERE id = ?', pancho);
    const b = { ...venta(), ...off(MIN, 'A5') };
    assert.equal((await mandar(b)).status, 409, 'caja cerrada: espera en el equipo');
    await t.cajero.post('/cierre/abrir', { fondo: 1000 });
    assert.equal((await mandar(venta())).status, 409, 'una venta común respeta el stock');
    const r = await mandar(b);
    assert.equal(r.status, 201);
    assert.equal((await t.cajero.get('/cierre/estado')).data.resumen.ventas.cantidad, 1);
});

test('sin internet: datos raros se rechazan y hay permisos', async () => {
    assert.equal((await mandar(venta({ clave: 'x' }))).status, 400);
    assert.equal((await mandar(venta({ sin_internet: { hace_ms: 'ayer' } }))).status, 400);
    const r = await mandar({ ...venta(), ...off(-5 * 60 * MIN, '<b>') });
    assert.ok(t.db.get('SELECT fecha FROM facturas WHERE id = ?', r.data.factura_id).fecha <= t.db.ahoraLocal(), 'nunca en el futuro');
    assert.match(r.data.numero_texto, /^#\d+$/);
    assert.equal((await t.anonimo.get('/caja/ticket-base', { headers: { accept: 'application/json' } })).status, 401);
    assert.equal((await t.cocinero.post('/caja/equipo', {})).status, 403);
    const a = (await t.cajero.post('/caja/equipo', {})).data.letra, b = (await t.cajero.post('/caja/equipo', {})).data.letra;
    assert.notEqual(a, b, 'cada equipo tiene su letra');
});

const pedir = (url, headers = {}) => new Promise((ok, mal) => http.get(t.base + url, { headers }, (r) => { const p = []; r.on('data', (x) => p.push(x)); r.on('end', () => ok({ status: r.statusCode, headers: r.headers, cuerpo: Buffer.concat(p) })); }).on('error', mal));

test('liviano: con huella se guarda para siempre, y viaja comprimido', async () => {
    const html = (await pedir('/login')).cuerpo.toString();
    const urls = [...html.matchAll(/(?:href|src)="(\/[^"]+\?v=[^"]+)"/g)].map((m) => m[1]);
    assert.ok(urls.length >= 4);
    for (const u of urls) {
        const r = await pedir(u, { 'accept-encoding': 'br, gzip' });
        assert.equal(r.status, 200, u);
        assert.match(r.headers['cache-control'], /immutable/);
        if (u.includes('bootstrap.css')) { assert.equal(r.headers['content-encoding'], 'br'); assert.ok(r.cuerpo.length < 45000); assert.ok(zlib.brotliDecompressSync(r.cuerpo).includes('.btn')); }
    }
    const gz = await pedir('/login', { 'accept-encoding': 'gzip' });
    assert.equal(zlib.gunzipSync(gz.cuerpo).toString(), html);
    assert.match((await pedir('/css/axo-theme.css?v=vieja')).headers['cache-control'], /no-cache/);
    assert.equal((await pedir('/../server.js')).status, 404);
});

test('liviano: todo ícono que se usa está en el archivo de íconos', () => {
    const raiz = path.join(__dirname, '..');
    const css = fs.readFileSync(path.join(raiz, 'public/css/iconos.css'), 'utf8');
    const todos = fs.readFileSync(path.join(raiz, 'node_modules/bootstrap-icons/font/bootstrap-icons.css'), 'utf8');
    const leer = (d) => fs.readdirSync(path.join(raiz, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? leer(`${d}/${e.name}`) : [fs.readFileSync(path.join(raiz, d, e.name), 'utf8')]));
    const usados = new Set(['views', 'public/js', 'lib', 'routes'].flatMap(leer).join('\n').match(/\bbi-[a-z0-9-]+/g));
    for (const i of usados) if (todos.includes(`.${i}::before`)) assert.ok(css.includes(`.${i}::before`), `falta ${i}: correr scripts/iconos.py`);
});

test('detrás de Nginx con HTTPS la sesión viaja solo cifrada; en la red del local también se puede entrar', async () => {
    const entrar = (headers) => new Promise((ok) => {
        const r = http.request(`${t.base}/login`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers } }, (x) => { x.resume(); ok(String(x.headers['set-cookie'])); });
        r.end('usuario=caja1&password=clave-1234');
    });
    assert.match(await entrar({ 'x-forwarded-proto': 'https' }), /axofood\.sid=.*HttpOnly; Secure/);
    const local = await entrar({});
    assert.match(local, /axofood\.sid=/);
    assert.doesNotMatch(local, /Secure/);
});

test('copia local: guarda archivos que existen, y los tickets del navegador salen de las mismas plantillas', async () => {
    const sw = (await pedir('/sw.js')).cuerpo.toString();
    new vm.Script(sw);
    const lista = JSON.parse(sw.match(/const ARCHIVOS = (\[.*\]);/)[1]);
    for (const u of lista) assert.equal((await pedir(u)).status, 200, u);
    // Todo lo que carga la Caja está en la copia
    const caja = (await t.cajero.get('/caja')).data;
    for (const m of caja.matchAll(/(?:src|href)="(\/(?:js|css|vendor|fonts)\/[^"]+)"/g)) assert.ok(lista.includes(m[1]), `${m[1]} no está en lib/copia-local.js`);
    const w = {};
    vm.runInNewContext((await pedir('/js/tickets-locales.js')).cuerpo.toString(), { window: w, Number, String, Date });
    const html = w.TicketsLocales.cliente({ config: { nombre_negocio: '<b>Panchería</b>' }, entrega: null, numeroTexto: 'A1', tipoTexto: 'Para llevar', atendio: 'Vero', mostrador: true, pagos: [],
        detalles: [{ cantidad: 2, producto_nombre: 'Pancho', precio_unitario: 4000, subtotal: 8000 }], factura: { fecha: '2026-12-17 21:00:00', total: 8000, forma_pago: 'efectivo' } });
    assert.ok(html.includes('A1') && html.includes('$8.000') && html.includes('&lt;b&gt;'));
});
