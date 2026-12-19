'use strict';
// Ayudante de pruebas: levanta el sistema con una base temporal y entrega clientes HTTP con sesión iniciada.
// Cada archivo de prueba corre en su propio proceso, así que la base es siempre nueva.
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'axofood-test-'));
process.env.SESSION_SECRET = 'secreto-de-prueba';

const { iniciar } = require('../server');
const db = require('../db');

function cliente(getBase) {
    let cookie = '';
    async function pedir(metodo, url, cuerpo, extra = {}) {
        const headers = { ...(cookie ? { cookie } : {}), ...(extra.headers || {}) };
        let body;
        if (cuerpo instanceof FormData) body = cuerpo;
        else if (cuerpo && extra.form) body = new URLSearchParams(cuerpo);
        else if (cuerpo !== undefined) { body = JSON.stringify(cuerpo); headers['content-type'] = 'application/json'; }
        const r = await fetch(getBase() + url, { method: metodo, headers, body, redirect: 'manual' });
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

// Devuelve el sistema ya iniciado, con un administrador, un mesero, un cajero y un cocinero con sesión.
async function arrancar() {
    const server = await iniciar(0);
    const base = `http://127.0.0.1:${server.address().port}`;
    const nuevo = () => cliente(() => base);
    const admin = nuevo();
    await admin.post('/setup', { usuario: 'dueno', nombre: 'Dueño', password: 'clave-1234', password2: 'clave-1234' }, { form: true });
    await admin.login('dueno', 'clave-1234');
    const conRol = async (usuario, rol, nombre) => {
        await admin.post('/api/usuarios', { usuario, nombre, rol, password: 'clave-1234' });
        const c = nuevo();
        await c.login(usuario, 'clave-1234');
        return c;
    };
    return {
        base, db, admin, nuevo, anonimo: nuevo(),
        mesero: await conRol('ana', 'mesero', 'Ana'),
        cajero: await conRol('caja1', 'cajero', 'Caja 1'),
        cocinero: await conRol('coco', 'cocinero', 'Coco'),
        cerrar: () => { server.close(); db.close(); },
    };
}

// Atajos para armar escenarios
const producto = async (admin, codigo, nombre, precio) => (await admin.post('/api/productos', { codigo, nombre, precio_unidad: precio })).data.id;
const vender = (cli, items, extra = {}) => cli.post('/mesas/venta-rapida', { items, forma_pago: 'efectivo', ...extra });

module.exports = { arrancar, producto, vender, db };
