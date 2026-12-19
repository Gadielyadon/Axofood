'use strict';
// Estructura y herramientas de mantenimiento: que no queden pantallas rotas ni restos, y que la limpieza de pruebas sea segura.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const raiz = path.join(__dirname, '..');
const leer = (...p) => fs.readFileSync(path.join(raiz, ...p), 'utf8');
const lista = (dir, ext) => fs.readdirSync(path.join(raiz, dir)).filter((f) => f.endsWith(ext));

test('cada script que carga una pantalla existe, y si usa escapeHtml también carga util.js antes', () => {
    for (const vista of lista('views', '.ejs')) {
        const html = leer('views', vista);
        const scripts = [...html.matchAll(/<script src="<%= v\('\/js\/([\w.-]+\.js)'\) %>"/g)].map((m) => m[1]);
        scripts.filter((js) => js !== 'tickets-locales.js').forEach((js) => assert.ok(fs.existsSync(path.join(raiz, 'public', 'js', js)), `${vista} carga /js/${js} y no existe`));
        scripts.forEach((js, i) => {
            if (js === 'util.js' || js === 'tickets-locales.js' || !/\bescapeHtml\(/.test(leer('public', 'js', js))) return;
            assert.ok(scripts.slice(0, i).includes('util.js'), `${vista}: ${js} usa escapeHtml pero util.js no se carga antes`);
        });
    }
});

test('no hay dos copias de escapeHtml ni de esFecha', () => {
    const copias = (texto, patron) => [...texto.matchAll(patron)].length;
    const js = lista('public/js', '.js').map((f) => [f, leer('public', 'js', f)]);
    assert.equal(js.filter(([, t]) => /function escapeHtml\(/.test(t)).map(([f]) => f).join(), 'util.js');
    let definiciones = 0;
    for (const dir of ['routes', 'lib', 'middleware']) for (const f of lista(dir, '.js')) definiciones += copias(leer(dir, f), /(const esFecha =|function esFecha\()/g);
    assert.equal(definiciones, 1, 'esFecha debe estar definida una sola vez (lib/http.js)');
});

test('toda vista y todo script de navegador tiene quién lo use', () => {
    const codigo = ['server.js', ...['routes', 'lib'].flatMap((d) => lista(d, '.js').map((f) => `${d}/${f}`))].map((f) => leer(f)).join('\n');
    const vistas = [...lista('views', '.ejs').map((f) => leer('views', f)), ...lista('views/partials', '.ejs').map((f) => leer('views', 'partials', f))].join('\n');
    for (const v of lista('views', '.ejs')) {
        const n = v.replace('.ejs', '');
        assert.ok(new RegExp(`render\\('${n}'|include\\('${n}'`).test(codigo + vistas), `views/${v} no se usa`);
    }
    for (const v of lista('views/partials', '.ejs')) assert.ok(vistas.includes(`partials/${v.replace('.ejs', '')}'`), `views/partials/${v} no se usa`);
    for (const j of lista('public/js', '.js')) assert.ok(vistas.includes(`/js/${j}`), `public/js/${j} no se usa`);
});

test('limpiar pruebas: primero muestra, con --si hace copia y borra solo ventas y pedidos', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'axofood-limpiar-'));
    const correr = (...args) => spawnSync(process.execPath, ['scripts/limpiar-pruebas.js', ...args], { cwd: raiz, env: { ...process.env, DATA_DIR: dir }, encoding: 'utf8' });

    // Datos de prueba: un producto, una venta y un pedido trabado en cocina
    const sembrar = spawnSync(process.execPath, ['-e', `
        const db = require('./db');
        db.run("INSERT INTO productos (codigo, nombre, precio_unidad) VALUES ('P1','Pizza',100)");
        db.run("INSERT INTO usuarios (usuario, password_hash, rol) VALUES ('admin','h','administrador')");
        const n = db.siguienteNumeroDia();
        const p = db.run("INSERT INTO pedidos (mesa_id, estado, total, numero_dia) VALUES (?, 'cerrado', 100, ?)", db.paraLlevarId, n).lastInsertRowid;
        db.run("INSERT INTO pedido_items (pedido_id, producto_id, cantidad, precio_unitario, subtotal, estado) VALUES (?, 1, 1, 100, 100, 'enviado')", p);
        const f = db.run("INSERT INTO facturas (cliente_id, pedido_id, total) VALUES (?, ?, 100)", db.consumidorFinalId, p).lastInsertRowid;
        db.run("INSERT INTO detalle_factura (factura_id, producto_id, cantidad, precio_unitario, subtotal) VALUES (?, 1, 1, 100, 100)", f);
        db.run("INSERT INTO factura_pagos (factura_id, metodo, monto) VALUES (?, 'efectivo', 100)", f);
        db.close();`], { cwd: raiz, env: { ...process.env, DATA_DIR: dir }, encoding: 'utf8' });
    assert.equal(sembrar.status, 0, sembrar.stderr);

    const contar = (sql) => {
        const r = spawnSync(process.execPath, ['-e', `const db=require('./db'); console.log(JSON.stringify(db.get(${JSON.stringify(sql)}))); db.close();`], { cwd: raiz, env: { ...process.env, DATA_DIR: dir }, encoding: 'utf8' });
        return JSON.parse(r.stdout.trim());
    };

    // Sin --si: no toca nada
    const simulacro = correr();
    assert.equal(simulacro.status, 0, simulacro.stderr);
    assert.match(simulacro.stdout, /No se borró nada/);
    assert.equal(contar('SELECT COUNT(*) AS n FROM facturas').n, 1);

    // Con --si: copia + borrado
    const real = correr('--si');
    assert.equal(real.status, 0, real.stderr);
    assert.match(real.stdout, /Copia de seguridad/);
    assert.ok(fs.readdirSync(path.join(dir, 'backups')).some((f) => f.startsWith('axofood-antes-de-limpiar-')), 'se hizo la copia previa');
    for (const t of ['facturas', 'factura_pagos', 'detalle_factura', 'pedidos', 'pedido_items']) assert.equal(contar(`SELECT COUNT(*) AS n FROM ${t}`).n, 0, t);

    // Lo demás sigue intacto y la numeración vuelve a empezar
    assert.equal(contar('SELECT COUNT(*) AS n FROM productos').n, 1);
    assert.equal(contar('SELECT COUNT(*) AS n FROM usuarios').n, 1);
    assert.equal(contar('SELECT COUNT(*) AS n FROM mesas').n, 1, 'la mesa "Para llevar" se conserva');
    assert.equal(contar('SELECT COUNT(*) AS n FROM medios_pago').n, 4);
    assert.equal(contar('SELECT COALESCE(MAX(seq),0) AS n FROM sqlite_sequence WHERE name = \'facturas\'').n, 0);
});
